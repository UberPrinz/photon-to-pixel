import { describe, expect, it, vi } from 'vitest';
import type { LabId, LogEvent } from '@ptp/lab-contract';
import { PtpGpuHub } from '../../site/src/runtime/gpu-hub.ts';
import { getThemeBlock } from '../../site/src/runtime/theme-block.ts';

function createMockGl() {
  const calls: string[] = [];
  let nextId = 1;
  const deletedTextures = new Set<object>();
  const deletedFbos = new Set<object>();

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
    TEXTURE_2D: 0x0de1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    R8: 0x8229,
    R16F: 0x822d,
    RGBA: 0x1908,
    RED: 0x1903,
    UNSIGNED_BYTE: 0x1401,
    HALF_FLOAT: 0x140b,
    getExtension: vi.fn((name: string) => {
      if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
      if (name === 'EXT_color_buffer_float') return null; // Exercise float fallback!
      return null;
    }),
    getParameter: vi.fn((p: number) => (p === 0x9246 ? 'ANGLE Metal Renderer: Apple M4' : 0)),
    createBuffer: vi.fn(() => ({ id: nextId++ })),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    bufferSubData: vi.fn((_t: number, _o: number, data: Float32Array) => {
      calls.push(`ubo:${data[0]}`);
    }),
    bindBufferBase: vi.fn(),
    createVertexArray: vi.fn(() => ({ vaoId: nextId++ })),
    bindVertexArray: vi.fn((vao: { vaoId?: number } | null) => {
      calls.push(`vao:${vao ? vao.vaoId : 'null'}`);
    }),
    deleteVertexArray: vi.fn(),
    enableVertexAttribArray: vi.fn(),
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
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    deleteProgram: vi.fn(),
    getUniformBlockIndex: vi.fn(() => 0),
    uniformBlockBinding: vi.fn(),
    createTexture: vi.fn(() => ({ tex: nextId++ })),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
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

  return { gl, calls, deletedTextures, deletedFbos };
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
    getContext: vi.fn((type: string) => {
      if (type === '2d') return ctx2d;
      if (type === 'webgl2') return gl ?? null;
      return null;
    }),
  } as unknown as HTMLCanvasElement;

  return { canvas, ctx2d };
}

describe('GpuHub Strategy B (shared-2d), GL isolation, accounting, and context recovery', () => {
  it('shares 1 WebGL2 context across multiple surfaces with per-surface VAO isolation and bottom-left scissor blit', () => {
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

    // Host grew to 600x300; s1 (400x200) drawn at (0,0,400,200) and copied from srcY = hostH - h
    expect(calls).toContain('vp:0,0,400,200');
    expect(calls).toContain('sc:0,0,400,200');
    expect(calls).toContain('vp:0,0,600,300');
    expect(t1.ctx2d!.clearRect).toHaveBeenCalledWith(0, 0, 400, 200);
    expect(t1.ctx2d!.drawImage).toHaveBeenCalledWith(hostCanvas, 0, 0, 400, 200, 0, 0, 400, 200);
    expect(t2.ctx2d!.drawImage).toHaveBeenCalledWith(hostCanvas, 0, 0, 600, 300, 0, 0, 600, 300);
    // VAO unbound after end()
    expect(calls[calls.length - 1]).toBe('vao:null');
  });

  it('tracks GPU texture bytes, degrades rgba16f when EXT_color_buffer_float is absent, evicts LRU, and verifies 0 leak on release', () => {
    const { gl } = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', gl);
    const logs: Omit<LogEvent, 'ts'>[] = [];
    const evicted: LabId[] = [];

    const hub = new PtpGpuHub({
      tier: 'lite', // 96 MB budget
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
    hub.acquireSurface({ labId: 'ch2.seidel-workshop', canvas: t1.canvas, blend: 'normal' });

    // Allocate 64 MB RGBA8 (4096 x 4096 x 4)
    hub.texture('ch2.seidel-workshop', { key: 'psf', width: 4096, height: 4096, format: 'rgba16f' });
    // Because EXT_color_buffer_float is null, rgba16f fell back to rgba8 (64 MB) and logged warn
    expect(logs.some((e) => e.code === 'FLOAT_BUFFER_FALLBACK')).toBe(true);
    expect(hub.stats().bytes).toBe(4096 * 4096 * 4);

    // Next 48 MB allocation exceeds 96 MB -> triggers LRU eviction of ch2.seidel-workshop
    hub.texture('ch7.lut-isp-pipeline', { key: 'stage', width: 4096, height: 3072, format: 'rgba8' });
    expect(evicted).toContain('ch2.seidel-workshop');
    expect(hub.stats().byLab['ch2.seidel-workshop']).toBeUndefined();

    const rel = hub.release('ch7.lut-isp-pipeline');
    expect(rel.leaked).toBe(0);
    expect(hub.stats().bytes).toBe(0);
  });

  it('updates ThemeBlock UBO without recompiling, recovers from first context loss, and permanently degrades on 2nd loss within 60s', () => {
    const { gl, calls } = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', gl);
    const logs: Omit<LogEvent, 'ts'>[] = [];
    const recipe = vi.fn();

    const hub = new PtpGpuHub({
      tier: 'full',
      log: (e) => logs.push(e),
      createHostCanvas: () => hostCanvas,
    });

    const t1 = createMockCanvas('target-2d');
    hub.acquireSurface({ labId: 'ch2.airy-mtf', canvas: t1.canvas, blend: 'normal' });
    hub.texture('ch2.airy-mtf', { key: 'lut', width: 64, height: 64, format: 'rgba8', recipe });
    expect(recipe).toHaveBeenCalledTimes(1);

    // Same-frame theme update writes to UBO binding 0
    hub.setTheme(getThemeBlock('light'));
    expect(calls).toContain('ubo:1');

    // First context loss -> lost -> restored rebuilds recipe
    hub.handleContextLost(10_000);
    expect(hub.state).toBe('lost');
    hub.handleContextRestored();
    expect(hub.state).toBe('ready');
    expect(recipe).toHaveBeenCalledTimes(2);

    // Second loss within 60s -> permanently failed + CONTEXT_LOST_REPEAT
    hub.handleContextLost(25_000);
    expect(hub.state).toBe('failed');
    expect(logs.some((e) => e.code === 'CONTEXT_LOST_REPEAT')).toBe(true);
    expect(hub.acquireSurface({ labId: 'ch3.iris-bokeh', canvas: t1.canvas, blend: 'normal' })).toBeNull();
  });

  it('falls back cleanly to Strategy C (dedicated-gl, LRU cap 3) when 2D context is unavailable', () => {
    const { gl } = createMockGl();
    const { canvas: hostCanvas } = createMockCanvas('host', gl);
    const hub = new PtpGpuHub({
      tier: 'full',
      createHostCanvas: () => hostCanvas,
    });

    const ids: LabId[] = ['ch1.cones-metamerism', 'ch2.airy-mtf', 'ch3.iris-bokeh', 'ch4.rolling-global'];
    for (const id of ids) {
      const c = createMockCanvas('target-dedicated', gl);
      expect(hub.acquireSurface({ labId: id, canvas: c.canvas, blend: 'normal' })).not.toBeNull();
    }

    expect(hub.stats().strategy).toBe('dedicated-gl');
    expect(hub.stats().contexts).toBeLessThanOrEqual(3);
    expect(hub.stats().surfaces).toBeLessThanOrEqual(3);
  });
});
