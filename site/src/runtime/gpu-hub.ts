import type {
  CapabilityTier,
  FramebufferDesc,
  FramebufferHandle,
  GpuHub,
  GpuState,
  GpuStats,
  GpuStrategy,
  GpuSurfaceOptions,
  LabId,
  LogFn,
  ProgramHandle,
  ProgramSource,
  RenderSurface,
  TextureDesc,
  TextureHandle,
  ThemeBlock,
} from '@ptp/lab-contract';
import themeUboGlsl from '../gl/theme-ubo.glsl?raw';
import inkGlsl from '../gl/ink.glsl?raw';
import { GLSL_ISO } from '../../../vendor/anatomy-kit/kit/gl.mjs';
import { getThemeBlock, packThemeBlockStd140 } from './theme-block';
import { logEvent } from './log';

type ShaderKernelCollection = typeof import('@ptp/shader-kernels').shaderKernels;
let cachedShaderKernels: ShaderKernelCollection | null = null;
let shaderKernelPromise: Promise<ShaderKernelCollection> | null = null;

/** Lazily loads @ptp/shader-kernels; clears failed cache so retries or subsequent labs can recover. */
export async function ensureShaderKernels(): Promise<void> {
  if (cachedShaderKernels) return;
  if (!shaderKernelPromise) {
    shaderKernelPromise = import('@ptp/shader-kernels')
      .then((m) => {
        cachedShaderKernels = m.shaderKernels;
        return m.shaderKernels;
      })
      .catch((err) => {
        shaderKernelPromise = null;
        throw err;
      });
  }
  await shaderKernelPromise;
}

/** Test hook to reset cached shader kernels loader state. */
export function resetShaderKernelsForTests(): void {
  cachedShaderKernels = null;
  shaderKernelPromise = null;
}

export class GpuError extends Error {
  readonly code: 'SHADER_COMPILE' | 'CONTEXT_UNAVAILABLE' | 'BUDGET_EXCEEDED';
  readonly labId?: LabId;
  readonly details?: Record<string, unknown>;

  constructor(
    code: 'SHADER_COMPILE' | 'CONTEXT_UNAVAILABLE' | 'BUDGET_EXCEEDED',
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GpuError';
    this.code = code;
    if (details) this.details = details;
  }
}

export type ContextLostReason = 'CONTEXT_LOST' | 'CONTEXT_LOST_REPEAT' | 'CONTEXT_LOST_TIMEOUT';

export type HubTextureFormat = TextureDesc['format'] | 'r32f' | 'rgba32f';

export interface HubTextureDesc {
  key: string;
  width: number;
  height: number;
  format: HubTextureFormat;
  recipe?: (gl: WebGL2RenderingContext, texture: TextureHandle, effectiveFormat: HubTextureFormat) => void;
}

export interface Texture3DDesc {
  key: string;
  width: number;
  height: number;
  depth: number;
  format: 'rgb32f' | 'rgba32f' | 'rgba16f' | 'rgba8';
  recipe?: (gl: WebGL2RenderingContext, texture: TextureHandle, effectiveFormat: Texture3DDesc['format']) => void;
}

export interface GpuHubOptions {
  tier?: CapabilityTier;
  strategy?: GpuStrategy;
  log?: LogFn;
  onEvictRequest?: (neededBytes: number) => LabId | null;
  onSurfaceEvicted?: (labId: LabId) => void;
  onContextLost?: (labIds: LabId[], repeated: boolean, reason?: ContextLostReason) => void;
  onContextRestored?: (labIds: LabId[]) => void;
  createHostCanvas?: () => HTMLCanvasElement;
  contextRestoreTimeoutMs?: number;
}

interface GlContextState {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  themeUbo: WebGLBuffer | null;
  quadVbo: WebGLBuffer | null;
  hasColorBufferFloat: boolean;
  programs: Map<string, { src: ProgramSource; handle: WebGLProgram }>;
  state: GpuState;
  restoreTimer: ReturnType<typeof setTimeout> | null;
  lostHandler: (event: Event) => void;
  restoredHandler: () => void;
}

interface TrackedTexture {
  key: string;
  kind: '2d' | '3d';
  desc2d?: HubTextureDesc;
  desc3d?: Texture3DDesc;
  handle: WebGLTexture;
  bytes: number;
  ctx: GlContextState;
}

interface TrackedFramebuffer {
  key: string;
  desc: FramebufferDesc;
  handle: WebGLFramebuffer;
  ctx: GlContextState;
}

interface SurfaceRecord {
  labId: LabId;
  canvas: HTMLCanvasElement;
  ctx2d: CanvasRenderingContext2D | null;
  ctxState: GlContextState;
  isDedicated: boolean;
  vao: WebGLVertexArrayObject | null;
  maxDpr: number;
  blend: 'screen' | 'normal';
  cssW: number;
  cssH: number;
  width: number;
  height: number;
  scale: number;
  lastUsed: number;
  inFrame: boolean;
  presentCount: number;
  surface: RenderSurface;
}

const BYTES_PER_PIXEL: Record<HubTextureFormat, number> = {
  r8: 1,
  r16f: 2,
  r32f: 4,
  rgba8: 4,
  rgba16f: 8,
  rgba32f: 16,
};

const BYTES_PER_VOXEL: Record<Texture3DDesc['format'], number> = {
  rgb32f: 12,
  rgba32f: 16,
  rgba16f: 8,
  rgba8: 4,
};

const FULL_BUDGET_BYTES = 192 << 20; // 192 MiB
const LITE_BUDGET_BYTES = 96 << 20;  // 96 MiB
const MAX_DEDICATED_CONTEXTS = 3;
const CONTEXT_LOSS_WINDOW_MS = 60_000;
const DEFAULT_CONTEXT_RESTORE_TIMEOUT_MS = 3_000;
const MAX_HOST_DIM = 4096;

// Strip legacy WebGL1 precision header from vendor GLSL_ISO for GLSL ES 3.00 compatibility
const GLSL_ISO_ES3 = GLSL_ISO.replace(/^\s*precision\s+\w+\s+float\s*;\s*/m, '');

function safeSessionSet(key: string, value: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore private browsing or denied storage getter
  }
}

function resolveKernelLib(id: string): string {
  const kernels = cachedShaderKernels;
  if (!kernels) return '';
  if (id === 'optics' || id === 'camera' || id === 'isp' || id === 'display') {
    const group = kernels[id];
    return Object.values(group)
      .map((spec) => spec?.glsl ?? '')
      .filter(Boolean)
      .join('\n');
  }
  const flat: Record<string, { glsl?: string } | undefined> = {
    ...kernels.optics,
    ...kernels.camera,
    ...kernels.isp,
    ...kernels.display,
  };
  const spec = flat[id];
  return spec?.glsl ?? '';
}

function buildShaderSource(
  stage: 'vs' | 'fs',
  src: ProgramSource,
): string {
  const header: string[] = ['#version 300 es', 'precision highp float;'];
  if (src.defines) {
    for (const [k, v] of Object.entries(src.defines)) {
      header.push(`#define ${k} ${v}`);
    }
  }
  if (stage === 'vs') {
    const body = src.vs.replace(/^\s*#version\s+300\s+es\s*/m, '');
    return `${header.join('\n')}\n${body}`;
  }

  const libs: string[] = [themeUboGlsl];
  for (const lib of src.libs) {
    if (lib === 'ink') {
      libs.push(inkGlsl);
    } else if (lib === 'iso') {
      libs.push(GLSL_ISO_ES3);
    } else {
      const kernelSrc = resolveKernelLib(lib);
      if (kernelSrc) libs.push(kernelSrc);
    }
  }
  const body = src.fs.replace(/^\s*#version\s+300\s+es\s*/m, '');
  return `${header.join('\n')}\n${libs.join('\n')}\n${body}`;
}

function detectRenderer(gl: WebGL2RenderingContext): string {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (typeof renderer === 'string' && renderer.length > 0) return renderer;
    }
  } catch {
    // Ignore masked extension errors
  }
  return 'masked';
}

function resetPixelStore(gl: WebGL2RenderingContext): void {
  if (typeof gl.pixelStorei !== 'function') return;
  if (typeof gl.UNPACK_ALIGNMENT === 'number') gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  if (typeof gl.PACK_ALIGNMENT === 'number') gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
  if (typeof gl.UNPACK_FLIP_Y_WEBGL === 'number') gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  if (typeof gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL === 'number') gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
}

function resetTextureUnits(gl: WebGL2RenderingContext): void {
  if (typeof gl.activeTexture !== 'function' || typeof gl.TEXTURE0 !== 'number') return;
  for (let i = 3; i >= 0; i -= 1) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (typeof gl.TEXTURE_3D === 'number') {
      gl.bindTexture(gl.TEXTURE_3D, null);
    }
  }
}

export class PtpGpuHub implements GpuHub {
  private _state: GpuState = 'ready';
  private _strategy: GpuStrategy;
  private readonly tier: CapabilityTier;
  private readonly budgetBytes: number;
  private readonly log: LogFn;
  private readonly onEvictRequest?: (neededBytes: number) => LabId | null;
  private readonly onSurfaceEvicted?: (labId: LabId) => void;
  private readonly onContextLostCb?: (labIds: LabId[], repeated: boolean, reason?: ContextLostReason) => void;
  private readonly onContextRestoredCb?: (labIds: LabId[]) => void;
  private readonly createHostCanvas: () => HTMLCanvasElement;
  private readonly contextRestoreTimeoutMs: number;

  private hostCtx: GlContextState | null = null;
  private hostWidth = 1;
  private hostHeight = 1;
  private rendererName = 'none';
  private currentTheme: ThemeBlock = getThemeBlock('dark');
  private activeContextLabId: LabId | null = null;
  private lastAcquiredLabId: LabId | null = null;

  private readonly surfaces = new Map<LabId, SurfaceRecord>();
  private readonly texturesByLab = new Map<LabId, Map<string, TrackedTexture>>();
  private readonly fbosByLab = new Map<LabId, Map<string, TrackedFramebuffer>>();
  private readonly bytesByLab = new Map<LabId, number>();
  private totalBytes = 0;

  private lostTimestamps: number[] = [];
  private lostCount = 0;

  constructor(options: GpuHubOptions = {}) {
    this.tier = options.tier ?? 'full';
    this._strategy = options.strategy ?? 'shared-2d';
    this.budgetBytes = this.tier === 'lite' ? LITE_BUDGET_BYTES : FULL_BUDGET_BYTES;
    this.log = options.log ?? logEvent;
    if (options.onEvictRequest) this.onEvictRequest = options.onEvictRequest;
    if (options.onSurfaceEvicted) this.onSurfaceEvicted = options.onSurfaceEvicted;
    if (options.onContextLost) this.onContextLostCb = options.onContextLost;
    if (options.onContextRestored) this.onContextRestoredCb = options.onContextRestored;
    this.createHostCanvas = options.createHostCanvas ?? (() => document.createElement('canvas'));
    this.contextRestoreTimeoutMs = options.contextRestoreTimeoutMs ?? DEFAULT_CONTEXT_RESTORE_TIMEOUT_MS;

    if (this.tier === 'static') {
      this._state = 'failed';
    }
  }

  get state(): GpuState {
    return this._state;
  }

  /** Allows lab-runtime to scope `program()` calls to the exact lab currently mounting/restoring/rendering. */
  setContextLab(labId: LabId | null): void {
    this.activeContextLabId = labId;
  }

  hasFloatBuffers(labId?: LabId): boolean {
    const ctx = labId ? this.surfaces.get(labId)?.ctxState : this.hostCtx;
    return ctx?.hasColorBufferFloat ?? this.hostCtx?.hasColorBufferFloat ?? false;
  }

  /** Monotonic count of completed surface presentations (`begin()` -> `end()` with blit/commit) for a lab. */
  getPresentCount(labId: LabId): number {
    return this.surfaces.get(labId)?.presentCount ?? 0;
  }

  private initContextBuffers(ctx: GlContextState): void {
    const { gl } = ctx;
    ctx.themeUbo = gl.createBuffer();
    if (ctx.themeUbo) {
      gl.bindBuffer(gl.UNIFORM_BUFFER, ctx.themeUbo);
      gl.bufferData(gl.UNIFORM_BUFFER, packThemeBlockStd140(this.currentTheme), gl.DYNAMIC_DRAW);
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ctx.themeUbo);
      gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    }

    ctx.quadVbo = gl.createBuffer();
    if (ctx.quadVbo) {
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.quadVbo);
      // Full-screen oversized triangle (-1,-1), (3,-1), (-1,3)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  private createContextState(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, dedicatedLabId?: LabId): GlContextState {
    if (this.rendererName === 'none') {
      this.rendererName = detectRenderer(gl);
    }
    const lostHandler = (event: Event) => {
      event.preventDefault();
      this.handleContextLost(Date.now(), dedicatedLabId);
    };
    const restoredHandler = () => {
      this.handleContextRestored(dedicatedLabId);
    };
    const ctx: GlContextState = {
      gl,
      canvas,
      themeUbo: null,
      quadVbo: null,
      hasColorBufferFloat: Boolean(gl.getExtension('EXT_color_buffer_float')),
      programs: new Map(),
      state: 'ready',
      restoreTimer: null,
      lostHandler,
      restoredHandler,
    };
    this.initContextBuffers(ctx);
    canvas.addEventListener('webglcontextlost', lostHandler);
    canvas.addEventListener('webglcontextrestored', restoredHandler);
    return ctx;
  }

  private destroyContextState(ctx: GlContextState, loseContext = false): void {
    if (ctx.restoreTimer) {
      clearTimeout(ctx.restoreTimer);
      ctx.restoreTimer = null;
    }
    ctx.canvas.removeEventListener?.('webglcontextlost', ctx.lostHandler);
    ctx.canvas.removeEventListener?.('webglcontextrestored', ctx.restoredHandler);
    const { gl } = ctx;
    for (const entry of ctx.programs.values()) {
      gl.deleteProgram?.(entry.handle);
    }
    ctx.programs.clear();
    if (ctx.themeUbo) {
      gl.deleteBuffer?.(ctx.themeUbo);
      ctx.themeUbo = null;
    }
    if (ctx.quadVbo) {
      gl.deleteBuffer?.(ctx.quadVbo);
      ctx.quadVbo = null;
    }
    if (loseContext) {
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore if extension unavailable
      }
    }
  }

  private ensureHostCtx(): GlContextState | null {
    if (this.tier === 'static' || this._state === 'failed') return null;
    if (this.hostCtx) return this.hostCtx;

    const canvas = this.createHostCanvas();
    canvas.width = this.hostWidth;
    canvas.height = this.hostHeight;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      this._state = 'failed';
      this.log({ level: 'warn', code: 'NO_WEBGL2', context: { strategy: this._strategy } });
      return null;
    }

    this.hostCtx = this.createContextState(canvas, gl);
    return this.hostCtx;
  }

  private createSurfaceVao(ctx: GlContextState): WebGLVertexArrayObject | null {
    const { gl } = ctx;
    const vao = gl.createVertexArray();
    if (!vao) return null;
    gl.bindVertexArray(vao);
    if (ctx.quadVbo) {
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.quadVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return vao;
  }

  private getTargetContextState(labId?: LabId): GlContextState {
    if (labId) {
      const rec = this.surfaces.get(labId);
      if (rec) return rec.ctxState;
    }
    if (this.activeContextLabId) {
      const rec = this.surfaces.get(this.activeContextLabId);
      if (rec) return rec.ctxState;
    }
    if (this.lastAcquiredLabId) {
      const rec = this.surfaces.get(this.lastAcquiredLabId);
      if (rec) return rec.ctxState;
    }
    if (this.hostCtx) return this.hostCtx;
    if (this._strategy === 'shared-2d') {
      const host = this.ensureHostCtx();
      if (host) return host;
    }
    throw new GpuError('CONTEXT_UNAVAILABLE', `No WebGL2 context available for ${labId ?? 'hub'}`);
  }

  private affectedLabsForContext(dedicatedLabId?: LabId): LabId[] {
    if (dedicatedLabId) {
      return this.surfaces.has(dedicatedLabId) ? [dedicatedLabId] : [];
    }
    const ids: LabId[] = [];
    for (const [id, rec] of this.surfaces.entries()) {
      if (!rec.isDedicated) ids.push(id);
    }
    return ids.length > 0 ? ids : Array.from(this.surfaces.keys());
  }

  /** Exposed for deterministic integration testing & real browser events */
  handleContextLost(now: number = Date.now(), dedicatedLabId?: LabId): void {
    this.lostCount += 1;
    this.lostTimestamps = this.lostTimestamps.filter((t) => now - t < CONTEXT_LOSS_WINDOW_MS);
    this.lostTimestamps.push(now);

    const repeated = this.lostTimestamps.length >= 2;
    const targetCtx = dedicatedLabId ? this.surfaces.get(dedicatedLabId)?.ctxState : this.hostCtx;

    if (targetCtx?.restoreTimer) {
      clearTimeout(targetCtx.restoreTimer);
      targetCtx.restoreTimer = null;
    }

    if (repeated) {
      this._state = 'failed';
      if (targetCtx) targetCtx.state = 'failed';
    } else {
      if (!dedicatedLabId) this._state = 'lost';
      if (targetCtx) targetCtx.state = 'lost';
    }

    const affected = this.affectedLabsForContext(dedicatedLabId);
    const reason: ContextLostReason = repeated ? 'CONTEXT_LOST_REPEAT' : 'CONTEXT_LOST';

    this.log({
      level: 'warn',
      code: reason,
      context: {
        lostCount: this.lostCount,
        sinceLastLostMs: this.lostTimestamps.length >= 2
          ? now - this.lostTimestamps[this.lostTimestamps.length - 2]!
          : null,
        bytesAccounted: this.totalBytes,
        labIds: affected,
      },
    });

    if (repeated) {
      safeSessionSet('ptp:caps:v1', JSON.stringify({ tier: 'static', reason: 'CONTEXT_LOST_REPEAT' }));
    } else if (targetCtx && this.contextRestoreTimeoutMs > 0) {
      // Escalate to permanent session static if context does not restore within 3s
      targetCtx.restoreTimer = setTimeout(() => {
        targetCtx.restoreTimer = null;
        if (targetCtx.state !== 'lost') return;
        targetCtx.state = 'failed';
        if (!dedicatedLabId) this._state = 'failed';
        const timedOutLabs = this.affectedLabsForContext(dedicatedLabId);
        this.log({
          level: 'warn',
          code: 'CONTEXT_LOST_TIMEOUT',
          context: {
            timeoutMs: this.contextRestoreTimeoutMs,
            bytesAccounted: this.totalBytes,
            labIds: timedOutLabs,
          },
        });
        safeSessionSet('ptp:caps:v1', JSON.stringify({ tier: 'static', reason: 'CONTEXT_LOST_TIMEOUT' }));
        this.onContextLostCb?.(timedOutLabs, true, 'CONTEXT_LOST_TIMEOUT');
      }, this.contextRestoreTimeoutMs);
    }

    this.onContextLostCb?.(affected, repeated, reason);
  }

  handleContextRestored(dedicatedLabId?: LabId): void {
    const targetCtx = dedicatedLabId ? this.surfaces.get(dedicatedLabId)?.ctxState : this.hostCtx;
    if (!targetCtx) return;
    if (this._state === 'failed' || targetCtx.state === 'failed') return;

    if (targetCtx.restoreTimer) {
      clearTimeout(targetCtx.restoreTimer);
      targetCtx.restoreTimer = null;
    }

    const { gl } = targetCtx;
    this.initContextBuffers(targetCtx);

    const affected = this.affectedLabsForContext(dedicatedLabId);

    // Recreate per-surface VAOs belonging to this context
    for (const id of affected) {
      const rec = this.surfaces.get(id);
      if (rec && rec.ctxState === targetCtx) {
        rec.vao = this.createSurfaceVao(targetCtx);
      }
    }

    // Recompile cached programs on this context
    for (const [key, entry] of targetCtx.programs.entries()) {
      try {
        entry.handle = this.compileProgram(gl, key, entry.src);
      } catch (err) {
        this.log({ level: 'error', code: 'SHADER_COMPILE', context: { programKey: key, error: String(err) } });
      }
    }

    // Rebuild 2D & 3D textures belonging to this context that declared a recipe
    for (const id of affected) {
      const map = this.texturesByLab.get(id);
      if (!map) continue;
      for (const tex of map.values()) {
        if (tex.ctx !== targetCtx) continue;
        const handle = gl.createTexture();
        if (!handle) continue;
        tex.handle = handle;
        resetPixelStore(gl);
        if (tex.kind === '2d' && tex.desc2d?.recipe) {
          tex.desc2d.recipe(gl, handle, tex.desc2d.format);
        } else if (tex.kind === '3d' && tex.desc3d?.recipe) {
          tex.desc3d.recipe(gl, handle, tex.desc3d.format);
        }
        resetPixelStore(gl);
      }
    }

    targetCtx.state = 'ready';
    if (!dedicatedLabId) this._state = 'ready';
    this.onContextRestoredCb?.(affected);
  }

  private countDedicatedSurfaces(): number {
    let count = 0;
    for (const rec of this.surfaces.values()) {
      if (rec.isDedicated) count += 1;
    }
    return count;
  }

  acquireSurface(o: GpuSurfaceOptions): RenderSurface | null {
    if (this.tier === 'static' || this._state === 'failed') return null;

    const existing = this.surfaces.get(o.labId);
    if (existing) {
      existing.lastUsed = Date.now();
      this.lastAcquiredLabId = o.labId;
      return existing.surface;
    }

    const dprCap = o.maxDpr ?? (this.tier === 'lite' ? 1.25 : 1.5);

    if (this._strategy === 'shared-2d') {
      const hostCtx = this.ensureHostCtx();
      if (!hostCtx) return null;

      const ctx2d = o.canvas.getContext('2d', { alpha: true });
      if (!ctx2d) {
        // Automatic fallback to Strategy C (dedicated-gl)
        this._strategy = 'dedicated-gl';
        this.log({ level: 'warn', code: 'STRATEGY_FALLBACK', labId: o.labId, context: { to: 'dedicated-gl' } });
        // If no shared-2d surfaces exist, release unused host GL context so active contexts stay <= 3
        let hasShared = false;
        for (const s of this.surfaces.values()) {
          if (!s.isDedicated) {
            hasShared = true;
            break;
          }
        }
        if (!hasShared && this.hostCtx) {
          this.destroyContextState(this.hostCtx, true);
          this.hostCtx = null;
        }
      } else {
        const gl = hostCtx.gl;
        const vao = this.createSurfaceVao(hostCtx);
        const rec: SurfaceRecord = {
          labId: o.labId,
          canvas: o.canvas,
          ctx2d,
          ctxState: hostCtx,
          isDedicated: false,
          vao,
          maxDpr: dprCap,
          blend: o.blend,
          cssW: Math.max(1, o.canvas.clientWidth || 300),
          cssH: Math.max(1, o.canvas.clientHeight || 150),
          width: Math.max(1, o.canvas.width || 300),
          height: Math.max(1, o.canvas.height || 150),
          scale: this.tier === 'lite' ? 0.75 : 1.0,
          lastUsed: Date.now(),
          inFrame: false,
          presentCount: 0,
          surface: null as unknown as RenderSurface,
        };

        rec.surface = {
          labId: o.labId,
          get gl() { return gl; },
          get width() { return rec.width; },
          get height() { return rec.height; },
          get scale() { return rec.scale; },
          set scale(v: number) {
            const clamped = Math.min(1.0, Math.max(0.5, v));
            if (clamped !== rec.scale) {
              rec.scale = clamped;
              rec.surface.resize(rec.cssW, rec.cssH);
            }
          },
          begin: () => {
            if (this._state !== 'ready' || hostCtx.state !== 'ready' || !this.hostCtx) return false;
            rec.lastUsed = Date.now();
            rec.inFrame = true;
            this.activeContextLabId = o.labId;
            this.ensureHostSize(rec.width, rec.height);

            // Strict per-surface GL state isolation (Strategy B)
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.bindVertexArray(rec.vao);
            gl.useProgram?.(null);
            resetTextureUnits(gl);
            resetPixelStore(gl);
            if (hostCtx.themeUbo) {
              gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, hostCtx.themeUbo);
            }
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.STENCIL_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.BLEND);
            gl.colorMask(true, true, true, true);
            gl.enable(gl.SCISSOR_TEST);
            // Draw into bottom-left (0, 0, w, h) so gl_FragCoord.xy === [0..w, 0..h]
            gl.viewport(0, 0, rec.width, rec.height);
            gl.scissor(0, 0, rec.width, rec.height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            return true;
          },
          end: () => {
            if (!this.hostCtx || !rec.ctx2d) return;
            gl.bindVertexArray(null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.disable(gl.SCISSOR_TEST);
            resetPixelStore(gl);
            resetTextureUnits(gl);
            const srcY = this.hostHeight - rec.height;
            rec.ctx2d.clearRect(0, 0, rec.width, rec.height);
            rec.ctx2d.drawImage(
              this.hostCtx.canvas,
              0, srcY, rec.width, rec.height,
              0, 0, rec.width, rec.height,
            );
            if (rec.inFrame) {
              rec.inFrame = false;
              rec.presentCount += 1;
            }
            if (this.activeContextLabId === o.labId) {
              this.activeContextLabId = null;
            }
          },
          resize: (cssW: number, cssH: number) => {
            rec.cssW = Math.max(1, cssW);
            rec.cssH = Math.max(1, cssH);
            const dpr = Math.min(rec.maxDpr, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
            const w = Math.max(1, Math.min(MAX_HOST_DIM, Math.round(rec.cssW * dpr * rec.scale)));
            const h = Math.max(1, Math.min(MAX_HOST_DIM, Math.round(rec.cssH * dpr * rec.scale)));
            rec.width = w;
            rec.height = h;
            if (rec.canvas.width !== w) rec.canvas.width = w;
            if (rec.canvas.height !== h) rec.canvas.height = h;
          },
        };

        rec.surface.resize(rec.cssW, rec.cssH);
        this.surfaces.set(o.labId, rec);
        this.lastAcquiredLabId = o.labId;
        return rec.surface;
      }
    }

    // Strategy C: dedicated-gl (LRU cap = 3, per-context VBO/VAO/ThemeUBO/programs/recovery)
    const maxDedicated = this.hostCtx ? MAX_DEDICATED_CONTEXTS - 1 : MAX_DEDICATED_CONTEXTS;
    while (this.countDedicatedSurfaces() >= maxDedicated) {
      let oldest: SurfaceRecord | null = null;
      for (const s of this.surfaces.values()) {
        if (!s.isDedicated) continue;
        if (!oldest || s.lastUsed < oldest.lastUsed) oldest = s;
      }
      if (!oldest) break;
      const victimId = oldest.labId;
      // Notify runtime first so view/scheduler detach cleanly before context teardown
      this.onSurfaceEvicted?.(victimId);
      if (this.surfaces.has(victimId)) {
        this.release(victimId);
      }
    }

    let targetCanvas = o.canvas;
    const glOpts: WebGLContextAttributes = {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    };
    let dedicatedGl = targetCanvas.getContext('webgl2', glOpts);
    // Defensive guard: if targetCanvas still holds a previously lost context, swap with a fresh DOM clone
    if (dedicatedGl && typeof dedicatedGl.isContextLost === 'function' && dedicatedGl.isContextLost()) {
      if (typeof targetCanvas.cloneNode === 'function' && targetCanvas.parentNode) {
        const fresh = targetCanvas.cloneNode(false) as HTMLCanvasElement;
        targetCanvas.parentNode.replaceChild(fresh, targetCanvas);
        targetCanvas = fresh;
        dedicatedGl = targetCanvas.getContext('webgl2', glOpts);
      } else {
        return null;
      }
    }
    if (!dedicatedGl) return null;

    const ctxState = this.createContextState(targetCanvas, dedicatedGl, o.labId);
    const vao = this.createSurfaceVao(ctxState);

    const rec: SurfaceRecord = {
      labId: o.labId,
      canvas: targetCanvas,
      ctx2d: null,
      ctxState,
      isDedicated: true,
      vao,
      maxDpr: dprCap,
      blend: o.blend,
      cssW: Math.max(1, targetCanvas.clientWidth || 300),
      cssH: Math.max(1, targetCanvas.clientHeight || 150),
      width: Math.max(1, targetCanvas.width || 300),
      height: Math.max(1, targetCanvas.height || 150),
      scale: this.tier === 'lite' ? 0.75 : 1.0,
      lastUsed: Date.now(),
      inFrame: false,
      presentCount: 0,
      surface: null as unknown as RenderSurface,
    };

    rec.surface = {
      labId: o.labId,
      get gl() { return dedicatedGl; },
      get width() { return rec.width; },
      get height() { return rec.height; },
      get scale() { return rec.scale; },
      set scale(v: number) {
        const clamped = Math.min(1.0, Math.max(0.5, v));
        if (clamped !== rec.scale) {
          rec.scale = clamped;
          rec.surface.resize(rec.cssW, rec.cssH);
        }
      },
      begin: () => {
        if (this._state !== 'ready' || ctxState.state !== 'ready') return false;
        rec.lastUsed = Date.now();
        rec.inFrame = true;
        this.activeContextLabId = o.labId;
        dedicatedGl.bindFramebuffer(dedicatedGl.FRAMEBUFFER, null);
        dedicatedGl.bindVertexArray(rec.vao);
        dedicatedGl.useProgram?.(null);
        resetTextureUnits(dedicatedGl);
        resetPixelStore(dedicatedGl);
        if (ctxState.themeUbo) {
          dedicatedGl.bindBufferBase(dedicatedGl.UNIFORM_BUFFER, 0, ctxState.themeUbo);
        }
        dedicatedGl.disable(dedicatedGl.DEPTH_TEST);
        dedicatedGl.disable(dedicatedGl.STENCIL_TEST);
        dedicatedGl.disable(dedicatedGl.CULL_FACE);
        dedicatedGl.disable(dedicatedGl.BLEND);
        dedicatedGl.colorMask(true, true, true, true);
        dedicatedGl.disable(dedicatedGl.SCISSOR_TEST);
        dedicatedGl.viewport(0, 0, rec.width, rec.height);
        dedicatedGl.clearColor(0, 0, 0, 0);
        dedicatedGl.clear(dedicatedGl.COLOR_BUFFER_BIT);
        return true;
      },
      end: () => {
        dedicatedGl.bindVertexArray(null);
        dedicatedGl.bindFramebuffer(dedicatedGl.FRAMEBUFFER, null);
        resetPixelStore(dedicatedGl);
        resetTextureUnits(dedicatedGl);
        if (rec.inFrame) {
          rec.inFrame = false;
          rec.presentCount += 1;
        }
        if (this.activeContextLabId === o.labId) {
          this.activeContextLabId = null;
        }
      },
      resize: (cssW: number, cssH: number) => {
        rec.cssW = Math.max(1, cssW);
        rec.cssH = Math.max(1, cssH);
        const dpr = Math.min(rec.maxDpr, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
        const w = Math.max(1, Math.min(MAX_HOST_DIM, Math.round(rec.cssW * dpr * rec.scale)));
        const h = Math.max(1, Math.min(MAX_HOST_DIM, Math.round(rec.cssH * dpr * rec.scale)));
        rec.width = w;
        rec.height = h;
        if (rec.canvas.width !== w) rec.canvas.width = w;
        if (rec.canvas.height !== h) rec.canvas.height = h;
      },
    };

    rec.surface.resize(rec.cssW, rec.cssH);
    this.surfaces.set(o.labId, rec);
    this.lastAcquiredLabId = o.labId;
    return rec.surface;
  }

  private ensureHostSize(w: number, h: number): void {
    if (!this.hostCtx) return;
    const nextW = Math.max(this.hostWidth, Math.min(MAX_HOST_DIM, w));
    const nextH = Math.max(this.hostHeight, Math.min(MAX_HOST_DIM, h));
    if (nextW !== this.hostWidth || nextH !== this.hostHeight) {
      this.hostWidth = nextW;
      this.hostHeight = nextH;
      this.hostCtx.canvas.width = nextW;
      this.hostCtx.canvas.height = nextH;
    }
  }

  private compileProgram(gl: WebGL2RenderingContext, key: string, src: ProgramSource): WebGLProgram {
    const compile = (type: number, source: string, stageName: 'vs' | 'fs'): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) {
        throw new GpuError('SHADER_COMPILE', `Unable to create ${stageName} shader for ${key}`);
      }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const infoLog = (gl.getShaderInfoLog(shader) ?? 'unknown').slice(0, 500);
        gl.deleteShader(shader);
        this.log({
          level: 'error',
          code: 'SHADER_COMPILE',
          context: { programKey: key, stage: stageName, infoLog, renderer: this.rendererName },
        });
        throw new GpuError('SHADER_COMPILE', `${key} (${stageName}): ${infoLog}`, { key, stageName, infoLog });
      }
      return shader;
    };

    const vs = compile(gl.VERTEX_SHADER, buildShaderSource('vs', src), 'vs');
    const fs = compile(gl.FRAGMENT_SHADER, buildShaderSource('fs', src), 'fs');
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new GpuError('SHADER_COMPILE', `Unable to create WebGLProgram for ${key}`);
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const infoLog = (gl.getProgramInfoLog(program) ?? 'unknown').slice(0, 500);
      gl.deleteProgram(program);
      this.log({
        level: 'error',
        code: 'SHADER_COMPILE',
        context: { programKey: key, stage: 'link', infoLog, renderer: this.rendererName },
      });
      throw new GpuError('SHADER_COMPILE', `${key} (link): ${infoLog}`, { key, infoLog });
    }

    const blockIdx = gl.getUniformBlockIndex(program, 'ThemeBlock');
    if (blockIdx !== gl.INVALID_INDEX) {
      gl.uniformBlockBinding(program, blockIdx, 0);
    }
    return program;
  }

  program(key: string, src: ProgramSource, labId?: LabId): ProgramHandle {
    const ctxState = this.getTargetContextState(labId);
    const cached = ctxState.programs.get(key);
    if (cached) return cached.handle;
    const handle = this.compileProgram(ctxState.gl, key, src);
    ctxState.programs.set(key, { src, handle });
    return handle;
  }

  texture(labId: LabId, desc: HubTextureDesc): TextureHandle {
    const ctxState = this.getTargetContextState(labId);
    const { gl } = ctxState;
    let labMap = this.texturesByLab.get(labId);
    if (!labMap) {
      labMap = new Map();
      this.texturesByLab.set(labId, labMap);
    }

    let effectiveFormat: HubTextureFormat = desc.format;
    const isFloatFmt = desc.format === 'rgba16f' || desc.format === 'r16f' || desc.format === 'rgba32f' || desc.format === 'r32f';
    if (isFloatFmt && !ctxState.hasColorBufferFloat) {
      effectiveFormat = (desc.format === 'rgba16f' || desc.format === 'rgba32f') ? 'rgba8' : 'r8';
      this.log({
        level: 'warn',
        code: 'FLOAT_BUFFER_FALLBACK',
        labId,
        context: { requested: desc.format, fallback: effectiveFormat, key: desc.key },
      });
    }

    const existing = labMap.get(desc.key);
    const existingBytes = existing?.bytes ?? 0;
    const bytes = Math.max(1, desc.width) * Math.max(1, desc.height) * BYTES_PER_PIXEL[effectiveFormat];
    const netDelta = Math.max(0, bytes - existingBytes);

    // Atomic budget check BEFORE mutating or deleting existing texture
    this.ensureBudget(netDelta, labId, desc.key);

    if (existing) {
      existing.ctx.gl.deleteTexture(existing.handle);
      this.adjustBytes(labId, -existing.bytes);
      labMap.delete(desc.key);
    }

    const handle = gl.createTexture();
    if (!handle) {
      throw new GpuError('CONTEXT_UNAVAILABLE', `Failed to allocate texture ${desc.key}`);
    }

    gl.activeTexture?.(gl.TEXTURE0);
    resetPixelStore(gl);
    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const internalFormat =
      effectiveFormat === 'rgba32f' ? gl.RGBA32F
        : effectiveFormat === 'r32f' ? gl.R32F
          : effectiveFormat === 'rgba16f' ? gl.RGBA16F
            : effectiveFormat === 'r16f' ? gl.R16F
              : effectiveFormat === 'r8' ? gl.R8
                : gl.RGBA8;
    const format = effectiveFormat === 'r8' || effectiveFormat === 'r16f' || effectiveFormat === 'r32f' ? gl.RED : gl.RGBA;
    const type =
      effectiveFormat === 'rgba32f' || effectiveFormat === 'r32f' ? gl.FLOAT
        : effectiveFormat === 'rgba16f' || effectiveFormat === 'r16f' ? gl.HALF_FLOAT
          : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, desc.width, desc.height, 0, format, type, null);

    if (desc.recipe) {
      desc.recipe(gl, handle, effectiveFormat);
    }
    resetPixelStore(gl);
    gl.bindTexture(gl.TEXTURE_2D, null);

    labMap.set(desc.key, {
      key: desc.key,
      kind: '2d',
      desc2d: { ...desc, format: effectiveFormat },
      handle,
      bytes,
      ctx: ctxState,
    });
    this.adjustBytes(labId, bytes);
    return handle;
  }

  /** Allocate and budget-track a WebGL2 TEXTURE_3D (e.g. L7.4 33^3 3D LUT). */
  texture3d(labId: LabId, desc: Texture3DDesc): TextureHandle {
    const ctxState = this.getTargetContextState(labId);
    const { gl } = ctxState;
    let labMap = this.texturesByLab.get(labId);
    if (!labMap) {
      labMap = new Map();
      this.texturesByLab.set(labId, labMap);
    }

    const existing = labMap.get(desc.key);
    const existingBytes = existing?.bytes ?? 0;
    const bytes = Math.max(1, desc.width) * Math.max(1, desc.height) * Math.max(1, desc.depth) * BYTES_PER_VOXEL[desc.format];
    const netDelta = Math.max(0, bytes - existingBytes);

    this.ensureBudget(netDelta, labId, desc.key);

    if (existing) {
      existing.ctx.gl.deleteTexture(existing.handle);
      this.adjustBytes(labId, -existing.bytes);
      labMap.delete(desc.key);
    }

    const handle = gl.createTexture();
    if (!handle) {
      throw new GpuError('CONTEXT_UNAVAILABLE', `Failed to allocate 3D texture ${desc.key}`);
    }

    gl.activeTexture?.(gl.TEXTURE0);
    resetPixelStore(gl);
    gl.bindTexture(gl.TEXTURE_3D, handle);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

    if (desc.recipe) {
      desc.recipe(gl, handle, desc.format);
    } else {
      const internalFormat =
        desc.format === 'rgb32f' ? gl.RGB32F
          : desc.format === 'rgba32f' ? gl.RGBA32F
            : desc.format === 'rgba16f' ? gl.RGBA16F
              : gl.RGBA8;
      const format = desc.format === 'rgb32f' ? gl.RGB : gl.RGBA;
      const type = desc.format === 'rgba8' ? gl.UNSIGNED_BYTE : desc.format === 'rgba16f' ? gl.HALF_FLOAT : gl.FLOAT;
      gl.texImage3D(gl.TEXTURE_3D, 0, internalFormat, desc.width, desc.height, desc.depth, 0, format, type, null);
    }
    resetPixelStore(gl);
    gl.bindTexture(gl.TEXTURE_3D, null);

    labMap.set(desc.key, {
      key: desc.key,
      kind: '3d',
      desc3d: { ...desc },
      handle,
      bytes,
      ctx: ctxState,
    });
    this.adjustBytes(labId, bytes);
    return handle;
  }

  framebuffer(labId: LabId, desc: FramebufferDesc): FramebufferHandle {
    const ctxState = this.getTargetContextState(labId);
    const { gl } = ctxState;
    let labMap = this.fbosByLab.get(labId);
    if (!labMap) {
      labMap = new Map();
      this.fbosByLab.set(labId, labMap);
    }
    const existing = labMap.get(desc.key);
    if (existing) {
      existing.ctx.gl.deleteFramebuffer(existing.handle);
      labMap.delete(desc.key);
    }
    const handle = gl.createFramebuffer();
    if (!handle) {
      throw new GpuError('CONTEXT_UNAVAILABLE', `Failed to allocate framebuffer ${desc.key}`);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, handle);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, desc.color, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    labMap.set(desc.key, { key: desc.key, desc, handle, ctx: ctxState });
    return handle;
  }

  private ensureBudget(neededBytes: number, labId: LabId, resourceKey: string): void {
    let guard = 0;
    while (this.totalBytes + neededBytes > this.budgetBytes && this.onEvictRequest && guard < 16) {
      const victim = this.onEvictRequest(neededBytes);
      if (!victim) break;
      this.release(victim);
      guard += 1;
    }
    if (this.totalBytes + neededBytes > this.budgetBytes) {
      this.log({
        level: 'warn',
        code: 'GPU_BUDGET_EXCEEDED',
        labId,
        context: {
          resourceKey,
          neededBytes,
          totalBytes: this.totalBytes,
          budgetBytes: this.budgetBytes,
        },
      });
      throw new GpuError(
        'BUDGET_EXCEEDED',
        `GPU budget exceeded (${this.totalBytes + neededBytes} > ${this.budgetBytes}) for ${labId}/${resourceKey}`,
        { labId, resourceKey, neededBytes, totalBytes: this.totalBytes, budgetBytes: this.budgetBytes },
      );
    }
  }

  private adjustBytes(labId: LabId, delta: number): void {
    const nextLab = (this.bytesByLab.get(labId) ?? 0) + delta;
    if (nextLab <= 0) {
      this.bytesByLab.delete(labId);
    } else {
      this.bytesByLab.set(labId, nextLab);
    }
    this.totalBytes = Math.max(0, this.totalBytes + delta);
  }

  release(labId: LabId): { bytesFreed: number; leaked: number } {
    const before = this.bytesByLab.get(labId) ?? 0;

    const fbos = this.fbosByLab.get(labId);
    if (fbos) {
      for (const f of fbos.values()) {
        f.ctx.gl.deleteFramebuffer(f.handle);
      }
      this.fbosByLab.delete(labId);
    }

    const textures = this.texturesByLab.get(labId);
    if (textures) {
      for (const tex of textures.values()) {
        tex.ctx.gl.deleteTexture(tex.handle);
        this.adjustBytes(labId, -tex.bytes);
      }
      this.texturesByLab.delete(labId);
    }

    const rec = this.surfaces.get(labId);
    if (rec) {
      if (rec.vao) rec.ctxState.gl.deleteVertexArray(rec.vao);
      if (rec.isDedicated) {
        this.destroyContextState(rec.ctxState, true);
        // Replace the canvas in DOM with a clean clone so revisiting this lab after Strategy C LRU eviction
        // gets a fresh WebGL2 context instead of the permanently lost context bound to the old element.
        if (typeof rec.canvas.cloneNode === 'function' && rec.canvas.parentNode) {
          const freshCanvas = rec.canvas.cloneNode(false) as HTMLCanvasElement;
          rec.canvas.parentNode.replaceChild(freshCanvas, rec.canvas);
        }
      }
      this.surfaces.delete(labId);
      if (this.lastAcquiredLabId === labId) this.lastAcquiredLabId = null;
      if (this.activeContextLabId === labId) this.activeContextLabId = null;
    }

    const leaked = this.bytesByLab.get(labId) ?? 0;
    if (leaked > 0) {
      this.log({
        level: 'error',
        code: 'GPU_LEAK',
        labId,
        context: { leakedBytes: leaked },
      });
    }

    return { bytesFreed: before - leaked, leaked };
  }

  setTheme(block: ThemeBlock): void {
    this.currentTheme = block;
    const packed = packThemeBlockStd140(block);
    const updated = new Set<GlContextState>();

    const upload = (ctx: GlContextState) => {
      if (updated.has(ctx) || ctx.state !== 'ready' || !ctx.themeUbo) return;
      updated.add(ctx);
      ctx.gl.bindBuffer(ctx.gl.UNIFORM_BUFFER, ctx.themeUbo);
      ctx.gl.bufferSubData(ctx.gl.UNIFORM_BUFFER, 0, packed);
      ctx.gl.bindBuffer(ctx.gl.UNIFORM_BUFFER, null);
    };

    if (this.hostCtx && this._state === 'ready') {
      upload(this.hostCtx);
    }
    for (const rec of this.surfaces.values()) {
      if (rec.isDedicated) {
        upload(rec.ctxState);
      }
    }
  }

  stats(): GpuStats {
    const byLab: Partial<Record<LabId, number>> = {};
    for (const [k, v] of this.bytesByLab.entries()) {
      byLab[k] = v;
    }
    const dedicatedCount = this.countDedicatedSurfaces();
    const contexts = (this.hostCtx ? 1 : 0) + dedicatedCount;

    return {
      strategy: this._strategy,
      state: this._state,
      contexts,
      surfaces: this.surfaces.size,
      bytes: this.totalBytes,
      byLab,
      lostCount: this.lostCount,
      renderer: this.rendererName,
    };
  }
}

let singletonHub: PtpGpuHub | null = null;

export function getGpuHub(options?: GpuHubOptions): PtpGpuHub {
  if (!singletonHub) {
    singletonHub = new PtpGpuHub(options);
  }
  return singletonHub;
}

export function resetGpuHubForTests(): void {
  if (singletonHub) {
    for (const labId of Object.keys(singletonHub.stats().byLab) as LabId[]) {
      singletonHub.release(labId);
    }
  }
  singletonHub = null;
}
