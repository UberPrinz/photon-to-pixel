import { describe, expect, it, vi } from 'vitest';
import type { LabId, LogEvent } from '@ptp/lab-contract';
import { GpuError, PtpGpuHub } from '../../site/src/runtime/gpu-hub.ts';
import { getThemeBlock } from '../../site/src/runtime/theme-block.ts';

function createMockGl(options: { hasFloatBuffers?: boolean; lostOnLose?: boolean } = {}) {
  const { hasFloatBuffers = false, lostOnLose = false } = options;
  const calls: string[] = [];
  let nextId = 1;
  const deletedTextures = new Set<object>();
  const deletedFbos = new Set<object>();
  const lostContexts = { count: 0 };
  let isLost = false;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    INVALID_INDEX: 0xffffffff,
    ARRAY_BUFFER: 0x8892,
    UNIFORM_BUFFER: 0x8a11,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_TEST: 0x0b71,
    STENCIL_TEST: 0x0b90,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    SCISSOR_TEST: 0x0c11,
    COLOR_BUFFER_BIT: 0x4000,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_3D: 0x806f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_WRAP_R: 0x8072,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    UNPACK_ALIGNMENT: 0x0cf5,
    PACK_ALIGNMENT: 0x0d05,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    RGB32F: 0x8815,
    RGBA32F: 0x8814,
    R8: 0x8229,
    R16F: 0x822d,
    R32F: 0x822e,
    RGB: 0x1907,
    RGBA: 0x1908,
    RED: 0x1903,
    UNSIGNED_BYTE: 0x1401,
    HALF_FLOAT: 0x140b,
    isContextLost: vi.fn(() => isLost),
    getExtension: vi.fn((name: string) => {
      if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
      if (name === 'EXT_color_buffer_float') return hasFloatBuffers ? {} : null;
      if (name === 'WEBGL_lose_context') {
        return {
          loseContext: () => {
            lostContexts.count += 1;
            if (lostOnLose) isLost = true;
          },
        };
      }
      return null;
    }),
    getParameter: vi.fn((p: number) => (p === 0x9246 ? 'ANGLE Metal Renderer: Apple M4' : 0)),
    createBuffer: vi.fn(() => ({ id: nextId++ })),
    deleteBuffer: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    bufferSubData: vi.fn((_t: number, _o: number, data: Float32Array) => {
      calls.push(`ubo:${data[0]}`);
    }),
    bindBufferBase: vi.fn((_t: number, idx: number, buf: object) => {
      calls.push(`uboBase:${idx}:${Boolean(buf)}`);
    }),
    createVertexArray: vi.fn(() => ({ vaoId: nextId++ })),
    bindVertexArray: vi.fn((vao: { vaoId?: number } | null) => {
      calls.push(`vao:${vao ? vao.vaoId : 'null'}`);
    }),
    deleteVertexArray: vi.fn(),
    enableVertexAttribArray: vi.fn((idx: number) => calls.push(`attrib:${idx}`)),
    vertexAttribPointer: vi.fn(),
    createShader: vi.fn(() => ({ sh: nextId++ })),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ''),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({ prog: nextId++ })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    useProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    deleteProgram: vi.fn(),
    getUniformBlockIndex: vi.fn(() => 0),
    uniformBlockBinding: vi.fn(),
    activeTexture: vi.fn(),
    pixelStorei: vi.fn((p: number, v: number) => {
      if (p === 0x0cf5) calls.push(`unpack:${v}`);
    }),
    createTexture: vi.fn(() => ({ tex: nextId++ })),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    texImage3D: vi.fn(),
    deleteTexture: vi.fn((t: object) => deletedTextures.add(t)),
    createFramebuffer: vi.fn(() => ({ fbo: nextId++ })),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    deleteFramebuffer: vi.fn((f: object) => deletedFbos.add(f)),
    disable: vi.fn(),
    enable: vi.fn(),
    colorMask: vi.fn(),
    viewport: vi.fn((x: number, y: number, w: number, h: number) => calls.push(`vp:${x},${y},${w},${h}`)),
    scissor: vi.fn((x: number, y: number, w: number, h: number) => calls.push(`sc:${x},${y},${w},${h}`)),
    clearColor: vi.fn(),
    clear: vi.fn(),
  } as unknown as WebGL2RenderingContext;

  return { gl, calls, deletedTextures, deletedFbos, lostContexts };
}

function createMockCanvas(kind: 'host' | 'target-2d' | 'target-dedicated', gl?: WebGL2RenderingContext) {
  const ctx2d = kind === 'target-2d'
    ? {
        clearRect: vi.fn(),
        drawImage: vi.fn(),
      }
    : null;

  const canvas = {
    width: 300,
    height: 150,
    clientWidth: 300,
    clientHeight: 150,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getContext: vi.fn((type: string) => {
      if (type === '2d') return ctx2d;
      if (type === 'webgl2') return gl ?? null;
      return null;
    }),
  } as unknown as HTMLCanvasElement;

  return { canvas, ctx2d };
}

describe('GpuHub Strategy B/C isolation, atomic budget, 3D LUT accounting & 3s context-loss timeout', () => {
  it('shares 1 WebGL2 context with per-surface VAO, pixelStore & UBO reset, and bottom-left scissor blit', () => {
    const { gl, calls } = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', gl);
    const hub = new PtpGpuHub({
      tier: 'full',
      createHostCanvas: () => hostCanvas,
    });

    const t1 = createMockCanvas('target-2d');
    const t2 = createMockCanvas('target-2d');
    const s1 = hub.acquireSurface({ labId: 'ch1.cones-metamerism', canvas: t1.canvas, blend: 'normal' });
    const s2 = hub.acquireSurface({ labId: 'ch2.airy-mtf', canvas: t2.canvas, blend: 'normal' });
    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();

    s1!.resize(400, 200);
    s2!.resize(600, 300);

    expect(hub.stats().strategy).toBe('shared-2d');
    expect(hub.stats().contexts).toBe(1);
    expect(hub.stats().surfaces).toBe(2);

    expect(s1!.begin()).toBe(true);
    s1!.end();
    expect(s2!.begin()).toBe(true);
    s2!.end();

    expect(calls).toContain('vp:0,0,400,200');
    expect(calls).toContain('sc:0,0,400,200');
    expect(calls).toContain('vp:0,0,600,300');
    expect(calls).toContain('unpack:4');
    expect(calls).toContain('uboBase:0:true');
    expect(t1.ctx2d!.clearRect).toHaveBeenCalledWith(0, 0, 400, 200);
    expect(t1.ctx2d!.drawImage).toHaveBeenCalledWith(hostCanvas, 0, 0, 400, 200, 0, 0, 400, 200);
    expect(t2.ctx2d!.drawImage).toHaveBeenCalledWith(hostCanvas, 0, 0, 600, 300, 0, 0, 600, 300);
  });

  it('atomically rejects allocations exceeding 96 MiB lite budget when no LRU victim exists and tracks 33^3 3D LUT with 0 leak (P2-7)', () => {
    const { gl } = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', gl);
    const logs: Omit<LogEvent, 'ts'>[] = [];
    const evicted: LabId[] = [];

    const hub = new PtpGpuHub({
      tier: 'lite', // 96 MiB budget
      log: (e) => logs.push(e),
      createHostCanvas: () => hostCanvas,
      onEvictRequest: () => {
        if (!evicted.includes('ch2.seidel-workshop')) {
          evicted.push('ch2.seidel-workshop');
          return 'ch2.seidel-workshop';
        }
        return null;
      },
    });

    const t1 = createMockCanvas('target-2d');
    const t2 = createMockCanvas('target-2d');
    hub.acquireSurface({ labId: 'ch2.seidel-workshop', canvas: t1.canvas, blend: 'normal' });
    hub.acquireSurface({ labId: 'ch7.lut-isp-pipeline', canvas: t2.canvas, blend: 'normal' });

    // Allocate 64 MiB RGBA8 (rgba16f degrades to rgba8 when EXT_color_buffer_float is absent)
    hub.texture('ch2.seidel-workshop', { key: 'psf', width: 4096, height: 4096, format: 'rgba16f' });
    expect(logs.some((e) => e.code === 'FLOAT_BUFFER_FALLBACK')).toBe(true);
    expect(hub.stats().bytes).toBe(64 << 20);

    // Next 48 MiB exceeds 96 MiB -> evicts ch2.seidel-workshop and succeeds
    hub.texture('ch7.lut-isp-pipeline', { key: 'stage', width: 4096, height: 3072, format: 'rgba8' });
    expect(evicted).toContain('ch2.seidel-workshop');
    expect(hub.stats().bytes).toBe(48 << 20);

    // 33^3 RGB32F 3D LUT accounted accurately (33*33*33*12 = 431,244 bytes)
    hub.texture3d('ch7.lut-isp-pipeline', { key: 'lut3d', width: 33, height: 33, depth: 33, format: 'rgb32f' });
    const expectedWithLut = (48 << 20) + 33 * 33 * 33 * 12;
    expect(hub.stats().bytes).toBe(expectedWithLut);

    // Now try to allocate another 64 MiB with NO eviction candidate left -> MUST atomically throw BUDGET_EXCEEDED
    expect(() =>
      hub.texture('ch7.lut-isp-pipeline', { key: 'oversized', width: 4096, height: 4096, format: 'rgba8' }),
    ).toThrow(GpuError);
    // Existing accounting MUST remain completely intact & within 96 MiB
    expect(hub.stats().bytes).toBe(expectedWithLut);
    expect(hub.stats().bytes).toBeLessThanOrEqual(96 << 20);
    expect(logs.some((e) => e.code === 'GPU_BUDGET_EXCEEDED')).toBe(true);

    const rel = hub.release('ch7.lut-isp-pipeline');
    expect(rel.leaked).toBe(0);
    expect(hub.stats().bytes).toBe(0);
  });

  it('escalates single context loss to permanent static after 3s timeout, and recovers cleanly before timeout (P2-8)', async () => {
    vi.useFakeTimers();
    try {
      const { gl, calls } = createMockGl();
      const { canvas: hostCanvas } = createMockCanvas('host', gl);
      const logs: Omit<LogEvent, 'ts'>[] = [];
      const lostEvents: Array<{ repeated: boolean; reason?: string }> = [];
      const recipe = vi.fn();

      const hub = new PtpGpuHub({
        tier: 'full',
        log: (e) => logs.push(e),
        createHostCanvas: () => hostCanvas,
        contextRestoreTimeoutMs: 3000,
        onContextLost: (_ids, repeated, reason) => lostEvents.push({ repeated, reason }),
      });

      const t1 = createMockCanvas('target-2d');
      hub.acquireSurface({ labId: 'ch2.airy-mtf', canvas: t1.canvas, blend: 'normal' });
      hub.texture('ch2.airy-mtf', { key: 'lut', width: 64, height: 64, format: 'rgba8', recipe });
      expect(recipe).toHaveBeenCalledTimes(1);

      hub.setTheme(getThemeBlock('light'));
      expect(calls).toContain('ubo:1');

      // 1st loss restored within 3s -> timer cancelled, recipe rebuilt
      hub.handleContextLost(10_000);
      expect(hub.state).toBe('lost');
      vi.advanceTimersByTime(1500);
      hub.handleContextRestored();
      expect(hub.state).toBe('ready');
      expect(recipe).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(3500);
      expect(hub.state).toBe('ready'); // Timer was cleared on restore

      // New loss outside 60s window that NEVER restores -> times out at 3000ms -> permanent failed!
      hub.handleContextLost(80_000);
      expect(hub.state).toBe('lost');
      vi.advanceTimersByTime(3000);
      expect(hub.state).toBe('failed');
      expect(logs.some((e) => e.code === 'CONTEXT_LOST_TIMEOUT')).toBe(true);
      expect(lostEvents[lostEvents.length - 1]).toEqual({ repeated: true, reason: 'CONTEXT_LOST_TIMEOUT' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives each Strategy C (dedicated-gl) context its own VBO/VAO/ThemeUBO/programs and notifies runtime on LRU cap 3 eviction (P1-1)', () => {
    const hostMock = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', hostMock.gl);
    const evictedByLru: LabId[] = [];
    const hub = new PtpGpuHub({
      tier: 'full',
      createHostCanvas: () => hostCanvas,
      onSurfaceEvicted: (labId) => {
        evictedByLru.push(labId);
        hub.release(labId);
      },
    });

    const mocks = [createMockGl(), createMockGl(), createMockGl(), createMockGl()];
    const ids: LabId[] = ['ch1.cones-metamerism', 'ch2.airy-mtf', 'ch3.iris-bokeh', 'ch4.rolling-global'];
    const surfaces = ids.map((id, i) => {
      const c = createMockCanvas('target-dedicated', mocks[i]!.gl);
      const s = hub.acquireSurface({ labId: id, canvas: c.canvas, blend: 'normal' });
      expect(s).not.toBeNull();
      // Compile a program scoped to THIS lab's dedicated context
      hub.setContextLab(id);
      hub.program(`prog-${id}`, { vs: 'void main(){}', fs: 'void main(){}', libs: [] });
      hub.setContextLab(null);
      // Allocate a texture scoped to THIS lab's dedicated context
      hub.texture(id, { key: 't', width: 16, height: 16, format: 'rgba8' });
      return s!;
    });

    expect(hub.stats().strategy).toBe('dedicated-gl');
    expect(hub.stats().contexts).toBeLessThanOrEqual(3);
    expect(hub.stats().surfaces).toBeLessThanOrEqual(3);
    // 1st lab was evicted via LRU notification and its dedicated context was explicitly lost
    expect(evictedByLru).toEqual(['ch1.cones-metamerism']);
    expect(mocks[0]!.lostContexts.count).toBe(1);

    // Each remaining dedicated context received its own quad VBO attrib 0, program compile, and theme UBO update!
    hub.setTheme(getThemeBlock('light'));
    for (let i = 1; i < 4; i += 1) {
      expect(mocks[i]!.calls).toContain('attrib:0');
      expect(mocks[i]!.calls).toContain('ubo:1');
      expect(mocks[i]!.gl.createProgram).toHaveBeenCalledTimes(1);
      expect(surfaces[i]!.begin()).toBe(true);
      surfaces[i]!.end();
    }
  });

  it('accounts exact R32F (4 B/px), RGBA32F (16 B/px), RGBA16F (8 B/px) bytes and degrades to R8/RGBA8 without EXT_color_buffer_float (P2-01)', () => {
    // 1. Float-buffer-capable GPU (e.g., Apple M4 Metal): R32F=4 B/px, RGBA32F=16 B/px, RGBA16F=8 B/px
    const floatGl = createMockGl({ hasFloatBuffers: true });
    const { canvas: floatHost } = createMockCanvas('host', floatGl.gl);
    const floatHub = new PtpGpuHub({ tier: 'full', createHostCanvas: () => floatHost });
    const tFloat = createMockCanvas('target-2d');
    floatHub.acquireSurface({ labId: 'ch7.lut-isp-pipeline', canvas: tFloat.canvas, blend: 'normal' });

    const seenFormats: string[] = [];
    // Exact L7.4 resource footprint at 1024x768:
    // raw-src (R32F: 4 B/px = 3,145,728) + lsc-mesh (17x13 RGBA32F: 16 B/px = 3,536)
    // + fbo-ping/pong (2 x 1024x768 RGBA16F: 8 B/px = 12,582,912) + lut-3d (33^3 RGB32F: 12 B/vox = 431,244)
    floatHub.texture('ch7.lut-isp-pipeline', {
      key: 'raw-src',
      width: 1024,
      height: 768,
      format: 'r32f',
      recipe: (_gl, _tex, eff) => seenFormats.push(`raw:${eff}`),
    });
    expect(floatHub.stats().bytes).toBe(1024 * 768 * 4);

    floatHub.texture('ch7.lut-isp-pipeline', {
      key: 'lsc-mesh',
      width: 17,
      height: 13,
      format: 'rgba32f',
      recipe: (_gl, _tex, eff) => seenFormats.push(`lsc:${eff}`),
    });
    expect(floatHub.stats().bytes).toBe(1024 * 768 * 4 + 17 * 13 * 16);

    floatHub.texture('ch7.lut-isp-pipeline', { key: 'fbo-ping', width: 1024, height: 768, format: 'rgba16f' });
    floatHub.texture('ch7.lut-isp-pipeline', { key: 'fbo-pong', width: 1024, height: 768, format: 'rgba16f' });
    floatHub.texture3d('ch7.lut-isp-pipeline', { key: 'lut-3d', width: 33, height: 33, depth: 33, format: 'rgb32f' });

    const expectedFloatBytes = 1024 * 768 * 4 + 17 * 13 * 16 + 2 * (1024 * 768 * 8) + 33 * 33 * 33 * 12;
    expect(floatHub.stats().bytes).toBe(expectedFloatBytes);
    expect(seenFormats).toEqual(['raw:r32f', 'lsc:rgba32f']);
    expect(floatHub.release('ch7.lut-isp-pipeline').leaked).toBe(0);

    // 2. Non-float-buffer GPU: r32f -> r8 (1 B/px) and rgba32f -> rgba8 (4 B/px), recipe receives exact effectiveFormat!
    const noFloatGl = createMockGl({ hasFloatBuffers: false });
    const { canvas: noFloatHost } = createMockCanvas('host', noFloatGl.gl);
    const noFloatHub = new PtpGpuHub({ tier: 'lite', createHostCanvas: () => noFloatHost });
    const tNoFloat = createMockCanvas('target-2d');
    noFloatHub.acquireSurface({ labId: 'ch7.lut-isp-pipeline', canvas: tNoFloat.canvas, blend: 'normal' });

    const fallbackFormats: string[] = [];
    noFloatHub.texture('ch7.lut-isp-pipeline', {
      key: 'raw-src',
      width: 1024,
      height: 768,
      format: 'r32f',
      recipe: (_gl, _tex, eff) => fallbackFormats.push(`raw:${eff}`),
    });
    noFloatHub.texture('ch7.lut-isp-pipeline', {
      key: 'lsc-mesh',
      width: 17,
      height: 13,
      format: 'rgba32f',
      recipe: (_gl, _tex, eff) => fallbackFormats.push(`lsc:${eff}`),
    });
    expect(fallbackFormats).toEqual(['raw:r8', 'lsc:rgba8']);
    expect(noFloatHub.stats().bytes).toBe(1024 * 768 * 1 + 17 * 13 * 4);
    // Verify default texImage2D allocation used R8/UNSIGNED_BYTE and RGBA8/UNSIGNED_BYTE (never FLOAT!)
    const texCalls = (noFloatGl.gl.texImage2D as ReturnType<typeof vi.fn>).mock.calls;
    expect(texCalls[0]![2]).toBe(noFloatGl.gl.R8);
    expect(texCalls[0]![7]).toBe(noFloatGl.gl.UNSIGNED_BYTE);
    expect(texCalls[1]![2]).toBe(noFloatGl.gl.RGBA8);
    expect(texCalls[1]![7]).toBe(noFloatGl.gl.UNSIGNED_BYTE);
    expect(noFloatHub.release('ch7.lut-isp-pipeline').leaked).toBe(0);
  });

  it('replaces evicted Strategy C DOM canvas with a clean clone so revisiting acquires a live context (P1-2)', () => {
    const hostMock = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', hostMock.gl);
    const hub = new PtpGpuHub({
      tier: 'full',
      createHostCanvas: () => hostCanvas,
      onSurfaceEvicted: (labId) => {
        hub.release(labId);
      },
    });

    const freshGl = createMockGl({ lostOnLose: true });
    let activeCanvas: HTMLCanvasElement;
    const parent = {
      replaceChild: vi.fn((next: HTMLCanvasElement) => {
        activeCanvas = next;
        return next;
      }),
    };
    const firstGl = createMockGl({ lostOnLose: true });
    const c0 = createMockCanvas('target-dedicated', firstGl.gl).canvas as unknown as Record<string, unknown>;
    c0.parentNode = parent;
    c0.cloneNode = vi.fn(() => createMockCanvas('target-dedicated', freshGl.gl).canvas);
    activeCanvas = c0 as unknown as HTMLCanvasElement;

    hub.acquireSurface({ labId: 'ch1.cones-metamerism', canvas: activeCanvas, blend: 'normal' });
    for (const id of ['ch2.airy-mtf', 'ch3.iris-bokeh', 'ch4.rolling-global'] as LabId[]) {
      const m = createMockGl({ lostOnLose: true });
      hub.acquireSurface({ labId: id, canvas: createMockCanvas('target-dedicated', m.gl).canvas, blend: 'normal' });
    }

    // Lab 1 was evicted, its old context lost, and its DOM canvas swapped for a fresh clone!
    expect(firstGl.gl.isContextLost()).toBe(true);
    expect(parent.replaceChild).toHaveBeenCalledTimes(1);

    // Revisiting Lab 1 using the swapped DOM canvas acquires a live non-lost WebGL2 context!
    const revisited = hub.acquireSurface({ labId: 'ch1.cones-metamerism', canvas: activeCanvas, blend: 'normal' });
    expect(revisited).not.toBeNull();
    expect(revisited!.gl.isContextLost()).toBe(false);
    expect(revisited!.begin()).toBe(true);
    revisited!.end();
    expect(hub.getPresentCount('ch1.cones-metamerism')).toBe(1);
    expect(hub.stats().contexts).toBeLessThanOrEqual(3);
  });
});
