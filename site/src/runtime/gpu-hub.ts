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

/** Lazily loads @ptp/shader-kernels so entry shell JS never bundles physics/GLSL tables upfront. */
export async function ensureShaderKernels(): Promise<void> {
  if (cachedShaderKernels) return;
  if (!shaderKernelPromise) {
    shaderKernelPromise = import('@ptp/shader-kernels').then((m) => {
      cachedShaderKernels = m.shaderKernels;
      return m.shaderKernels;
    });
  }
  await shaderKernelPromise;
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

export interface GpuHubOptions {
  tier?: CapabilityTier;
  strategy?: GpuStrategy;
  log?: LogFn;
  onEvictRequest?: (neededBytes: number) => LabId | null;
  onContextLost?: (labIds: LabId[], repeated: boolean) => void;
  onContextRestored?: (labIds: LabId[]) => void;
  createHostCanvas?: () => HTMLCanvasElement;
}

interface TrackedTexture {
  key: string;
  desc: TextureDesc;
  handle: WebGLTexture;
  bytes: number;
}

interface TrackedFramebuffer {
  key: string;
  desc: FramebufferDesc;
  handle: WebGLFramebuffer;
}

interface SurfaceRecord {
  labId: LabId;
  canvas: HTMLCanvasElement;
  ctx2d: CanvasRenderingContext2D | null;
  dedicatedGl: WebGL2RenderingContext | null;
  vao: WebGLVertexArrayObject | null;
  maxDpr: number;
  blend: 'screen' | 'normal';
  cssW: number;
  cssH: number;
  width: number;
  height: number;
  scale: number;
  lastUsed: number;
  surface: RenderSurface;
}

const BYTES_PER_PIXEL: Record<TextureDesc['format'], number> = {
  r8: 1,
  r16f: 2,
  rgba8: 4,
  rgba16f: 8,
};

const FULL_BUDGET_BYTES = 192 << 20; // 192 MB
const LITE_BUDGET_BYTES = 96 << 20;  // 96 MB
const MAX_DEDICATED_CONTEXTS = 3;
const CONTEXT_LOSS_WINDOW_MS = 60_000;
const MAX_HOST_DIM = 4096;

// Strip legacy WebGL1 precision header from vendor GLSL_ISO for GLSL ES 3.00 compatibility
const GLSL_ISO_ES3 = GLSL_ISO.replace(/^\s*precision\s+\w+\s+float\s*;\s*/m, '');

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

export class PtpGpuHub implements GpuHub {
  private _state: GpuState = 'ready';
  private _strategy: GpuStrategy;
  private readonly tier: CapabilityTier;
  private readonly budgetBytes: number;
  private readonly log: LogFn;
  private readonly onEvictRequest?: (neededBytes: number) => LabId | null;
  private readonly onContextLostCb?: (labIds: LabId[], repeated: boolean) => void;
  private readonly onContextRestoredCb?: (labIds: LabId[]) => void;
  private readonly createHostCanvas: () => HTMLCanvasElement;

  private hostCanvas: HTMLCanvasElement | null = null;
  private hostGl: WebGL2RenderingContext | null = null;
  private hostWidth = 1;
  private hostHeight = 1;
  private rendererName = 'none';
  private hasColorBufferFloat = false;
  private themeUbo: WebGLBuffer | null = null;
  private currentTheme: ThemeBlock = getThemeBlock('dark');
  private quadVbo: WebGLBuffer | null = null;

  private readonly surfaces = new Map<LabId, SurfaceRecord>();
  private readonly programs = new Map<string, { src: ProgramSource; handle: WebGLProgram }>();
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
    if (options.onContextLost) this.onContextLostCb = options.onContextLost;
    if (options.onContextRestored) this.onContextRestoredCb = options.onContextRestored;
    this.createHostCanvas = options.createHostCanvas ?? (() => document.createElement('canvas'));

    if (this.tier === 'static') {
      this._state = 'failed';
    }
  }

  get state(): GpuState {
    return this._state;
  }

  private ensureHostGl(): WebGL2RenderingContext | null {
    if (this.tier === 'static' || this._state === 'failed') return null;
    if (this.hostGl) return this.hostGl;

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

    this.hostCanvas = canvas;
    this.hostGl = gl;
    this.rendererName = detectRenderer(gl);
    this.hasColorBufferFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.initSharedBuffers(gl);
    this.bindContextLossEvents(canvas);
    return gl;
  }

  private initSharedBuffers(gl: WebGL2RenderingContext): void {
    this.themeUbo = gl.createBuffer();
    if (this.themeUbo) {
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.themeUbo);
      gl.bufferData(gl.UNIFORM_BUFFER, packThemeBlockStd140(this.currentTheme), gl.DYNAMIC_DRAW);
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.themeUbo);
      gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    }

    this.quadVbo = gl.createBuffer();
    if (this.quadVbo) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
      // Full-screen oversized triangle (-1,-1), (3,-1), (-1,3)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  private bindContextLossEvents(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.handleContextLost();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.handleContextRestored();
    });
  }

  /** Exposed for deterministic integration testing & real browser events */
  handleContextLost(now: number = Date.now()): void {
    this.lostCount += 1;
    this.lostTimestamps = this.lostTimestamps.filter((t) => now - t < CONTEXT_LOSS_WINDOW_MS);
    this.lostTimestamps.push(now);

    const repeated = this.lostTimestamps.length >= 2;
    this._state = repeated ? 'failed' : 'lost';

    const affected = Array.from(this.surfaces.keys());
    this.log({
      level: 'warn',
      code: repeated ? 'CONTEXT_LOST_REPEAT' : 'CONTEXT_LOST',
      context: {
        lostCount: this.lostCount,
        sinceLastLostMs: this.lostTimestamps.length >= 2
          ? now - this.lostTimestamps[this.lostTimestamps.length - 2]!
          : null,
        bytesAccounted: this.totalBytes,
        labIds: affected,
      },
    });

    if (repeated && typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem('ptp:caps:v1', JSON.stringify({ tier: 'static', reason: 'CONTEXT_LOST_REPEAT' }));
      } catch {
        // Ignore private browsing storage failures
      }
    }

    this.onContextLostCb?.(affected, repeated);
  }

  handleContextRestored(): void {
    if (this._state === 'failed') return;
    const gl = this.hostGl;
    if (!gl) return;

    this.initSharedBuffers(gl);

    // Recreate per-surface VAOs
    for (const rec of this.surfaces.values()) {
      rec.vao = this.createSurfaceVao(gl);
    }

    // Recompile cached programs
    for (const [key, entry] of this.programs.entries()) {
      try {
        entry.handle = this.compileProgram(gl, key, entry.src);
      } catch (err) {
        this.log({ level: 'error', code: 'SHADER_COMPILE', context: { programKey: key, error: String(err) } });
      }
    }

    // Rebuild textures that declared a recipe
    for (const map of this.texturesByLab.values()) {
      for (const tex of map.values()) {
        const handle = gl.createTexture();
        if (!handle) continue;
        tex.handle = handle;
        if (tex.desc.recipe) {
          tex.desc.recipe(gl, handle);
        }
      }
    }

    this._state = 'ready';
    this.onContextRestoredCb?.(Array.from(this.surfaces.keys()));
  }

  private createSurfaceVao(gl: WebGL2RenderingContext): WebGLVertexArrayObject | null {
    const vao = gl.createVertexArray();
    if (!vao) return null;
    gl.bindVertexArray(vao);
    if (this.quadVbo) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return vao;
  }

  acquireSurface(o: GpuSurfaceOptions): RenderSurface | null {
    if (this.tier === 'static' || this._state === 'failed') return null;

    const existing = this.surfaces.get(o.labId);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing.surface;
    }

    const dprCap = o.maxDpr ?? (this.tier === 'lite' ? 1.25 : 1.5);

    if (this._strategy === 'shared-2d') {
      const gl = this.ensureHostGl();
      if (!gl) return null;

      const ctx2d = o.canvas.getContext('2d', { alpha: true });
      if (!ctx2d) {
        // Automatic fallback to Strategy C (dedicated-gl)
        this._strategy = 'dedicated-gl';
        this.log({ level: 'warn', code: 'STRATEGY_FALLBACK', labId: o.labId, context: { to: 'dedicated-gl' } });
      } else {
        const vao = this.createSurfaceVao(gl);
        const rec: SurfaceRecord = {
          labId: o.labId,
          canvas: o.canvas,
          ctx2d,
          dedicatedGl: null,
          vao,
          maxDpr: dprCap,
          blend: o.blend,
          cssW: Math.max(1, o.canvas.clientWidth || 300),
          cssH: Math.max(1, o.canvas.clientHeight || 150),
          width: Math.max(1, o.canvas.width || 300),
          height: Math.max(1, o.canvas.height || 150),
          scale: this.tier === 'lite' ? 0.75 : 1.0,
          lastUsed: Date.now(),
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
            if (this._state !== 'ready' || !this.hostGl || !this.hostCanvas) return false;
            rec.lastUsed = Date.now();
            this.ensureHostSize(rec.width, rec.height);

            // Strict per-surface GL state isolation
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.bindVertexArray(rec.vao);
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
            if (!this.hostCanvas || !rec.ctx2d) return;
            gl.bindVertexArray(null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.disable(gl.SCISSOR_TEST);
            const srcY = this.hostHeight - rec.height;
            rec.ctx2d.clearRect(0, 0, rec.width, rec.height);
            rec.ctx2d.drawImage(
              this.hostCanvas,
              0, srcY, rec.width, rec.height,
              0, 0, rec.width, rec.height,
            );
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
        return rec.surface;
      }
    }

    // Strategy C: dedicated-gl (LRU cap = 3)
    if (this.surfaces.size >= MAX_DEDICATED_CONTEXTS) {
      let oldest: SurfaceRecord | null = null;
      for (const s of this.surfaces.values()) {
        if (!oldest || s.lastUsed < oldest.lastUsed) oldest = s;
      }
      if (oldest) {
        this.release(oldest.labId);
      }
    }

    const dedicatedGl = o.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: false,
    });
    if (!dedicatedGl) return null;

    if (this.rendererName === 'none') {
      this.rendererName = detectRenderer(dedicatedGl);
    }
    this.hasColorBufferFloat = Boolean(dedicatedGl.getExtension('EXT_color_buffer_float'));
    this.bindContextLossEvents(o.canvas);
    const vao = dedicatedGl.createVertexArray();

    const rec: SurfaceRecord = {
      labId: o.labId,
      canvas: o.canvas,
      ctx2d: null,
      dedicatedGl,
      vao,
      maxDpr: dprCap,
      blend: o.blend,
      cssW: Math.max(1, o.canvas.clientWidth || 300),
      cssH: Math.max(1, o.canvas.clientHeight || 150),
      width: Math.max(1, o.canvas.width || 300),
      height: Math.max(1, o.canvas.height || 150),
      scale: this.tier === 'lite' ? 0.75 : 1.0,
      lastUsed: Date.now(),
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
        if (this._state !== 'ready') return false;
        rec.lastUsed = Date.now();
        dedicatedGl.bindFramebuffer(dedicatedGl.FRAMEBUFFER, null);
        dedicatedGl.bindVertexArray(rec.vao);
        dedicatedGl.disable(dedicatedGl.DEPTH_TEST);
        dedicatedGl.disable(dedicatedGl.CULL_FACE);
        dedicatedGl.disable(dedicatedGl.BLEND);
        dedicatedGl.viewport(0, 0, rec.width, rec.height);
        dedicatedGl.clearColor(0, 0, 0, 0);
        dedicatedGl.clear(dedicatedGl.COLOR_BUFFER_BIT);
        return true;
      },
      end: () => {
        dedicatedGl.bindVertexArray(null);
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
    return rec.surface;
  }

  private ensureHostSize(w: number, h: number): void {
    if (!this.hostCanvas) return;
    const nextW = Math.max(this.hostWidth, Math.min(MAX_HOST_DIM, w));
    const nextH = Math.max(this.hostHeight, Math.min(MAX_HOST_DIM, h));
    if (nextW !== this.hostWidth || nextH !== this.hostHeight) {
      this.hostWidth = nextW;
      this.hostHeight = nextH;
      this.hostCanvas.width = nextW;
      this.hostCanvas.height = nextH;
    }
  }

  private getActiveGl(): WebGL2RenderingContext {
    if (this._strategy === 'shared-2d') {
      const gl = this.ensureHostGl();
      if (!gl) throw new GpuError('CONTEXT_UNAVAILABLE', 'WebGL2 host context unavailable');
      return gl;
    }
    const first = this.surfaces.values().next().value;
    if (!first?.dedicatedGl) {
      throw new GpuError('CONTEXT_UNAVAILABLE', 'No active dedicated WebGL2 surface');
    }
    return first.dedicatedGl;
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

  program(key: string, src: ProgramSource): ProgramHandle {
    const cached = this.programs.get(key);
    if (cached) return cached.handle;
    const gl = this.getActiveGl();
    const handle = this.compileProgram(gl, key, src);
    this.programs.set(key, { src, handle });
    return handle;
  }

  texture(labId: LabId, desc: TextureDesc): TextureHandle {
    const gl = this.getActiveGl();
    let labMap = this.texturesByLab.get(labId);
    if (!labMap) {
      labMap = new Map();
      this.texturesByLab.set(labId, labMap);
    }

    const existing = labMap.get(desc.key);
    if (existing) {
      gl.deleteTexture(existing.handle);
      this.adjustBytes(labId, -existing.bytes);
      labMap.delete(desc.key);
    }

    let effectiveFormat = desc.format;
    if ((desc.format === 'rgba16f' || desc.format === 'r16f') && !this.hasColorBufferFloat) {
      effectiveFormat = desc.format === 'rgba16f' ? 'rgba8' : 'r8';
      this.log({
        level: 'warn',
        code: 'FLOAT_BUFFER_FALLBACK',
        labId,
        context: { requested: desc.format, fallback: effectiveFormat, key: desc.key },
      });
    }

    const bytes = Math.max(1, desc.width) * Math.max(1, desc.height) * BYTES_PER_PIXEL[effectiveFormat];
    this.ensureBudget(bytes);

    const handle = gl.createTexture();
    if (!handle) {
      throw new GpuError('CONTEXT_UNAVAILABLE', `Failed to allocate texture ${desc.key}`);
    }

    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const internalFormat =
      effectiveFormat === 'rgba16f' ? gl.RGBA16F
        : effectiveFormat === 'r16f' ? gl.R16F
          : effectiveFormat === 'r8' ? gl.R8
            : gl.RGBA8;
    const format = effectiveFormat === 'r8' || effectiveFormat === 'r16f' ? gl.RED : gl.RGBA;
    const type = effectiveFormat === 'rgba16f' || effectiveFormat === 'r16f' ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, desc.width, desc.height, 0, format, type, null);

    if (desc.recipe) {
      desc.recipe(gl, handle);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);

    labMap.set(desc.key, { key: desc.key, desc: { ...desc, format: effectiveFormat }, handle, bytes });
    this.adjustBytes(labId, bytes);
    return handle;
  }

  framebuffer(labId: LabId, desc: FramebufferDesc): FramebufferHandle {
    const gl = this.getActiveGl();
    let labMap = this.fbosByLab.get(labId);
    if (!labMap) {
      labMap = new Map();
      this.fbosByLab.set(labId, labMap);
    }
    const existing = labMap.get(desc.key);
    if (existing) {
      gl.deleteFramebuffer(existing.handle);
      labMap.delete(desc.key);
    }
    const handle = gl.createFramebuffer();
    if (!handle) {
      throw new GpuError('CONTEXT_UNAVAILABLE', `Failed to allocate framebuffer ${desc.key}`);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, handle);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, desc.color, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    labMap.set(desc.key, { key: desc.key, desc, handle });
    return handle;
  }

  private ensureBudget(neededBytes: number): void {
    let guard = 0;
    while (this.totalBytes + neededBytes > this.budgetBytes && this.onEvictRequest && guard < 16) {
      const victim = this.onEvictRequest(neededBytes);
      if (!victim) break;
      this.release(victim);
      guard += 1;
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
    const gl = this.surfaces.get(labId)?.dedicatedGl ?? this.hostGl;
    const before = this.bytesByLab.get(labId) ?? 0;

    const fbos = this.fbosByLab.get(labId);
    if (fbos) {
      if (gl) {
        for (const f of fbos.values()) gl.deleteFramebuffer(f.handle);
      }
      this.fbosByLab.delete(labId);
    }

    const textures = this.texturesByLab.get(labId);
    if (textures) {
      for (const tex of textures.values()) {
        if (gl) gl.deleteTexture(tex.handle);
        this.adjustBytes(labId, -tex.bytes);
      }
      this.texturesByLab.delete(labId);
    }

    const rec = this.surfaces.get(labId);
    if (rec) {
      if (gl && rec.vao) gl.deleteVertexArray(rec.vao);
      this.surfaces.delete(labId);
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
    if (this.hostGl && this.themeUbo && this._state === 'ready') {
      this.hostGl.bindBuffer(this.hostGl.UNIFORM_BUFFER, this.themeUbo);
      this.hostGl.bufferSubData(this.hostGl.UNIFORM_BUFFER, 0, packThemeBlockStd140(block));
      this.hostGl.bindBuffer(this.hostGl.UNIFORM_BUFFER, null);
    }
  }

  stats(): GpuStats {
    const byLab: Partial<Record<LabId, number>> = {};
    for (const [k, v] of this.bytesByLab.entries()) {
      byLab[k] = v;
    }
    const contexts = this._strategy === 'shared-2d'
      ? (this.hostGl ? 1 : 0)
      : this.surfaces.size;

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
  singletonHub = null;
}
