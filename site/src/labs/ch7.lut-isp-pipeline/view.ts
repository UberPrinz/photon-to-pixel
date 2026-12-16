import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import { getGpuHub, type HubTextureFormat } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import {
  evaluateProbeAt,
  getSyntheticIspRaw,
  getTeachingLutCached,
  ISP_BLACK_DN,
  ISP_CCM,
  ISP_LUT_SIZE,
  ISP_PIPE_H,
  ISP_PIPE_W,
  ISP_WB,
  ISP_WHITE_DN,
  manifest as ispManifest,
  resetActiveIspPipeDims,
  setActiveIspPipeDims,
  type LutIspParams,
  type LutIspReadouts,
  type TeachingLook,
} from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Unified 8-Pass GPU ISP shader delegating 100% of math to @ptp/shader-kernels `ptp_isp_stage`
// so GPU Passes 1..8 match CPU Float64 `isp.evaluateIspProbe` on the exact same R32F RAW & 33^3 LUT!
const FS_PASS = `
in vec2 vUv;
out vec4 fragColor;

uniform int uPass;
uniform highp sampler2D uPrevTex;
uniform highp sampler2D uMeshTex;
uniform highp sampler3D uLutTex;
uniform vec4 uBlackDn;
uniform float uWhiteDn;
uniform vec2 uDpcThresh;
uniform vec3 uWb;
uniform mat3 uCcm;
uniform int uInterp;

void main() {
  ivec2 sz = textureSize(uPrevTex, 0);
  ivec2 px = clamp(ivec2(floor(vUv * vec2(sz))), ivec2(0), sz - 1);
  fragColor = ptp_isp_stage(
    uPass,
    px,
    uPrevTex,
    uMeshTex,
    uLutTex,
    uBlackDn,
    uWhiteDn,
    uDpcThresh,
    true,
    uWb,
    uCcm,
    uInterp == 1,
    true
  );
}
`;

// Presentation pass blitting the active ISP stage output to screen with exact top-left UV alignment
// (matching `ispProbePixel(u, v, w, h)` identically) and crosshair probe reticle.
const FS_PRESENT = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform highp sampler2D uStageTex;
uniform int uStage;
uniform vec2 uProbe;

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  ivec2 sz = textureSize(uStageTex, 0);
  ivec2 px = clamp(ivec2(floor(uv * vec2(sz))), ivec2(0), sz - 1);
  vec4 smp = texelFetch(uStageTex, px, 0);

  vec3 col;
  if (uStage <= 4) {
    // Single-channel RAW mosaic visualization (gamma preview so raw values are legible)
    int phase = ptp_isp_phase(px);
    float v = ptp_srgb_oetf(clamp(smp.r, 0.0, 1.0));
    col = phase == 0 ? vec3(v, v * 0.12, v * 0.12) : (phase == 3 ? vec3(v * 0.12, v * 0.16, v) : vec3(v * 0.12, v, v * 0.14));
  } else if (uStage < 8) {
    col = ptp_srgb_oetf(clamp(smp.rgb, vec3(0.0), vec3(1.0)));
  } else {
    col = clamp(smp.rgb, vec3(0.0), vec3(1.0));
  }

  // Probe reticle marker
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 d = (uv - uProbe) * aspect;
  float r = length(d);
  float ring = 1.0 - smoothstep(0.004, 0.010, abs(r - 0.042));
  float cross = (1.0 - smoothstep(0.002, 0.005, min(abs(d.x), abs(d.y)))) * step(0.015, r) * step(r, 0.068);
  col = mix(col, vec3(1.0, 0.78, 0.22), clamp(ring + cross, 0.0, 1.0));

  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<LutIspParams, LutIspReadouts, I18nKey> {
  let ctx: LabContext<LutIspParams, LutIspReadouts, I18nKey> | null = null;
  let passProg: WebGLProgram | null = null;
  let presentProg: WebGLProgram | null = null;
  let rawTex: WebGLTexture | null = null;
  let meshTex: WebGLTexture | null = null;
  let pingTex: WebGLTexture | null = null;
  let pongTex: WebGLTexture | null = null;
  let pingFbo: WebGLFramebuffer | null = null;
  let pongFbo: WebGLFramebuffer | null = null;
  let lutTex3d: WebGLTexture | null = null;
  let currentLook: TeachingLook | null = null;
  let activePipeW = 0;
  let activePipeH = 0;
  let lastGpuDelta: number | null = null;
  let lastProbeReadbackKey = '';
  let theme: ThemeMode = 'dark';

  let passLocs: Record<string, WebGLUniformLocation | null> = {};
  let presLocs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;
  let pointerCleanups: (() => void)[] = [];

  const colMajorCcm = new Float32Array(isp.transposeMatrix(ISP_CCM).flat());

  // Compute dynamic DRS working resolution from locked 1024x768 (same full spec on desktop & mobile!)
  // Keeping even dimensions preserves RGGB Bayer phase parity cleanly.
  const targetPipeDims = (scale: number) => {
    const s = Math.min(1.0, Math.max(0.5, scale));
    const w = Math.max(2, Math.round(ISP_PIPE_W * s) & ~1);
    const h = Math.max(2, Math.round(ISP_PIPE_H * s) & ~1);
    return { w, h };
  };

  const syncVisibleReadouts = (p: Readonly<LutIspParams>, w: number, h: number) => {
    if (!ctx) return;
    const { px, py, probe, grayAxisDrift } = evaluateProbeAt(p, w, h);
    const values: LutIspReadouts = {
      raw_DN: probe.raw_DN,
      wbLinear: probe.balanced,
      srgbR: probe.output[0],
      grayAxisDrift,
    };
    for (const spec of ispManifest.readouts) {
      const el = ctx.root.querySelector<HTMLElement>(`[data-readout-id="${spec.id}"]`);
      if (el) {
        el.textContent = spec.format(values[spec.id]);
      }
    }
    const phase = ((py & 1) << 1) | (px & 1);
    ctx.root.dataset.probePixel = `${px},${py}`;
    ctx.root.dataset.probePhase = String(phase);
  };

  const uploadRawSource = (
    gl: WebGL2RenderingContext,
    tex: WebGLTexture,
    w: number,
    h: number,
    effectiveFormat: HubTextureFormat,
  ) => {
    const { raw_DN } = getSyntheticIspRaw(w, h);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (effectiveFormat === 'r32f') {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, raw_DN);
    } else {
      const u8 = new Uint8Array(raw_DN.length);
      const inv = 255 / ISP_WHITE_DN;
      for (let i = 0; i < raw_DN.length; i += 1) {
        u8[i] = Math.max(0, Math.min(255, Math.round(raw_DN[i]! * inv)));
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, u8);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  };

  const uploadLscMesh = (
    gl: WebGL2RenderingContext,
    tex: WebGLTexture,
    effectiveFormat: HubTextureFormat,
  ) => {
    const packed = isp.packLscMesh(isp.SYNTHETIC_ISP_MESH);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (effectiveFormat === 'rgba32f') {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 17, 13, 0, gl.RGBA, gl.FLOAT, packed);
    } else {
      const u8 = new Uint8Array(packed.length);
      for (let i = 0; i < packed.length; i += 1) {
        u8[i] = Math.max(0, Math.min(255, Math.round(Math.min(1, packed[i]!) * 255)));
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 17, 13, 0, gl.RGBA, gl.UNSIGNED_BYTE, u8);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  };

  const uploadLut3d = (look: TeachingLook) => {
    const hub = getGpuHub();
    const lut = getTeachingLutCached(look);
    const sz = lut.size; // 33
    const f32 = new Float32Array(lut.data.length);
    for (let i = 0; i < lut.data.length; i += 1) {
      f32[i] = lut.data[i]!;
    }
    lutTex3d = hub.texture3d('ch7.lut-isp-pipeline', {
      key: 'lut-3d',
      width: sz,
      height: sz,
      depth: sz,
      format: 'rgb32f',
      recipe: (gl, tex) => {
        gl.bindTexture(gl.TEXTURE_3D, tex);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, sz, sz, sz, 0, gl.RGB, gl.FLOAT, f32);
        gl.bindTexture(gl.TEXTURE_3D, null);
      },
    });
    currentLook = look;
    if (ctx) {
      ctx.root.dataset.ispLutSize = String(sz);
    }
  };

  const ensurePipelineResources = (w: number, h: number) => {
    if (!ctx?.surface) return;
    if (activePipeW === w && activePipeH === h && rawTex && pingTex && pongTex && pingFbo && pongFbo) {
      return;
    }
    const hub = getGpuHub();
    rawTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'raw-src',
      width: w,
      height: h,
      format: 'r32f',
      recipe: (gl, tex, eff) => uploadRawSource(gl, tex, w, h, eff),
    });
    pingTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'fbo-ping',
      width: w,
      height: h,
      format: 'rgba16f',
      recipe: (gl, tex) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
      },
    });
    pongTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'fbo-pong',
      width: w,
      height: h,
      format: 'rgba16f',
      recipe: (gl, tex) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
      },
    });
    pingFbo = hub.framebuffer('ch7.lut-isp-pipeline', { key: 'ping', color: pingTex });
    pongFbo = hub.framebuffer('ch7.lut-isp-pipeline', { key: 'pong', color: pongTex });
    activePipeW = w;
    activePipeH = h;
    setActiveIspPipeDims(w, h);
    ctx.root.dataset.ispPipeWidth = String(w);
    ctx.root.dataset.ispPipeHeight = String(h);
    syncVisibleReadouts(ctx.store.get(), w, h);
  };

  const compile = (initialScale: number) => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    // Order matters: `display` declares ptp_agx_tonemap & ptp_srgb_oetf used by `isp` ptp_isp_stage!
    passProg = hub.program('ch7.lut-isp-pass.v2', {
      vs: VS,
      fs: FS_PASS,
      libs: ['ink', 'display', 'isp'],
    });
    presentProg = hub.program('ch7.lut-isp-present.v2', {
      vs: VS,
      fs: FS_PRESENT,
      libs: ['ink', 'display', 'isp'],
    });

    meshTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'lsc-mesh',
      width: 17,
      height: 13,
      format: 'rgba32f',
      recipe: (gl, tex, eff) => uploadLscMesh(gl, tex, eff),
    });

    const { w, h } = targetPipeDims(initialScale);
    activePipeW = 0;
    activePipeH = 0;
    ensurePipelineResources(w, h);
    uploadLut3d(ctx.store.get().look);

    const gl = ctx.surface.gl;
    passLocs = {
      uPass: gl.getUniformLocation(passProg, 'uPass'),
      uPrevTex: gl.getUniformLocation(passProg, 'uPrevTex'),
      uMeshTex: gl.getUniformLocation(passProg, 'uMeshTex'),
      uLutTex: gl.getUniformLocation(passProg, 'uLutTex'),
      uBlackDn: gl.getUniformLocation(passProg, 'uBlackDn'),
      uWhiteDn: gl.getUniformLocation(passProg, 'uWhiteDn'),
      uDpcThresh: gl.getUniformLocation(passProg, 'uDpcThresh'),
      uWb: gl.getUniformLocation(passProg, 'uWb'),
      uCcm: gl.getUniformLocation(passProg, 'uCcm'),
      uInterp: gl.getUniformLocation(passProg, 'uInterp'),
    };
    presLocs = {
      uRes: gl.getUniformLocation(presentProg, 'uRes'),
      uStageTex: gl.getUniformLocation(presentProg, 'uStageTex'),
      uStage: gl.getUniformLocation(presentProg, 'uStage'),
      uProbe: gl.getUniformLocation(presentProg, 'uProbe'),
    };
  };

  const drawProbeInspector = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const w = activePipeW || ISP_PIPE_W;
    const h = activePipeH || ISP_PIPE_H;
    const { px, py, probe, grayAxisDrift } = evaluateProbeAt(p, w, h);
    const pal = getPlotPalette(theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    g.fillText(
      isEn
        ? `CPU PROBE @ (${px}, ${py}) [${w}×${h} · ${ISP_LUT_SIZE}³]`
        : `CPU 探针 @ (${px}, ${py}) [${w}×${h} · ${ISP_LUT_SIZE}³]`,
      12,
      20,
    );

    const fmt3 = (v: readonly [number, number, number]) =>
      `(${v[0].toFixed(3)}, ${v[1].toFixed(3)}, ${v[2].toFixed(3)})`;
    const rows: Array<{ n: number; label: string; val: string }> = [
      { n: 1, label: isEn ? '1. RAW + BLC' : '1. RAW→BLC', val: `${Math.round(probe.raw_DN)} DN → ${probe.black.toFixed(4)}` },
      { n: 2, label: isEn ? '2. DPC' : '2. DPC 坏点', val: `${probe.defect.toFixed(4)}` },
      { n: 3, label: isEn ? '3. LSC' : '3. LSC 暗角', val: `${probe.shading.toFixed(4)}` },
      { n: 4, label: isEn ? '4. AWB' : '4. AWB 白平衡', val: `${probe.balanced.toFixed(4)}` },
      { n: 5, label: isEn ? '5. Demosaic' : '5. 去马赛克', val: fmt3(probe.demosaiced) },
      { n: 6, label: isEn ? '6. CCM' : '6. CCM 矩阵', val: fmt3(probe.color) },
      { n: 7, label: isEn ? '7. 33³ LUT' : '7. 33³ LUT', val: fmt3(probe.graded) },
      { n: 8, label: isEn ? '8. AgX+sRGB' : '8. AgX+sRGB', val: fmt3(probe.output) },
    ];

    const rowH = Math.min(24, (H - 58) / 8);
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i]!;
      const y = 32 + i * rowH;
      const active = r.n <= p.stage;
      const isCurrent = r.n === p.stage;

      g.fillStyle = isCurrent ? pal.panel : 'transparent';
      if (isCurrent) {
        g.fillRect(8, y - 3, W - 16, rowH - 2);
        g.strokeStyle = pal.amber;
        g.lineWidth = 1;
        g.strokeRect(8, y - 3, W - 16, rowH - 2);
      }

      g.fillStyle = isCurrent ? pal.amber : active ? pal.text : pal.muted;
      g.font = `${isCurrent ? '700' : '500'} 10.5px ui-monospace, SFMono-Regular, monospace`;
      g.fillText(r.label, 14, y + rowH * 0.56);
      g.fillStyle = active ? pal.cyan : pal.muted;
      g.fillText(r.val, Math.min(126, W * 0.36), y + rowH * 0.56);
    }

    // Bottom Tetrahedral vs Trilinear neutral axis & GPU-CPU parity badge
    const footY = H - 12;
    g.fillStyle = p.interpolation === 'tetrahedral' ? pal.emerald : pal.crimson;
    g.font = '600 10.5px ui-monospace, SFMono-Regular, monospace';
    const deltaStr = lastGpuDelta !== null ? ` · GPUΔ ${lastGpuDelta.toFixed(4)}` : '';
    g.fillText(
      p.interpolation === 'tetrahedral'
        ? isEn
          ? `Tetrahedral (33³): Gray Δ0.0000${deltaStr}`
          : `四面体 (33³): 灰轴 Δ0.0000${deltaStr}`
        : isEn
          ? `Trilinear (33³): Gray Δ${grayAxisDrift.toFixed(4)}${deltaStr}`
          : `三线性 (33³): 灰轴 Δ${grayAxisDrift.toFixed(4)}${deltaStr}`,
      12,
      footY,
    );
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      compile(labCtx.surface?.scale ?? 1.0);
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas);

      if (glCanvas) {
        glCanvas.style.cursor = 'crosshair';
        const updateProbe = (ev: PointerEvent) => {
          const rect = glCanvas.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
          const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
          ctx?.store.set({ probeX: Number(x.toFixed(2)), probeY: Number(y.toFixed(2)) }, 'input');
        };
        let dragging = false;
        const onDown = (e: PointerEvent) => {
          dragging = true;
          updateProbe(e);
        };
        const onMove = (e: PointerEvent) => {
          if (dragging) updateProbe(e);
        };
        const onUp = () => {
          dragging = false;
        };
        glCanvas.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        pointerCleanups.push(() => {
          glCanvas.removeEventListener('pointerdown', onDown);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        });
      }

      if (typeof ResizeObserver !== 'undefined') {
        const sync = () => {
          if (glCanvas && ctx?.surface) {
            const r = glCanvas.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) ctx.surface.resize(r.width, r.height);
          }
          if (c2dCanvas && c2d) {
            const r = c2dCanvas.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) c2d.resize(r.width, r.height);
          }
          dirty = true;
          ctx?.requestFrame();
        };
        resizeObs = new ResizeObserver(sync);
        if (glCanvas) resizeObs.observe(glCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
        sync();
      }

      unsubscribe = ctx.store.subscribe((p) => {
        if (ctx?.surface && p.look !== currentLook) {
          uploadLut3d(p.look);
        }
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(frame: LabFrame) {
      if (!ctx) return;
      theme = ctx.theme;
      if (
        !ctx.surface ||
        !passProg ||
        !presentProg ||
        !meshTex ||
        !lutTex3d
      ) {
        drawProbeInspector();
        dirty = false;
        return;
      }

      // Dynamically scale internal 8-pass FBOs from 1024x768 by actual DRS scale [0.5, 1.0]
      const { w, h } = targetPipeDims(frame.scale);
      ensurePipelineResources(w, h);

      if (!rawTex || !pingTex || !pongTex || !pingFbo || !pongFbo || !lutTex3d || !ctx.surface.begin()) {
        drawProbeInspector();
        dirty = false;
        return;
      }

      const gl = ctx.surface.gl;
      const p = ctx.store.get();

      // Run sequential 8-Pass ping-pong GPU ISP pipeline up to p.stage via ptp_isp_stage
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, w, h);
      gl.useProgram(passProg);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, meshTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_3D, lutTex3d);
      if (passLocs.uPrevTex) gl.uniform1i(passLocs.uPrevTex, 0);
      if (passLocs.uMeshTex) gl.uniform1i(passLocs.uMeshTex, 1);
      if (passLocs.uLutTex) gl.uniform1i(passLocs.uLutTex, 2);
      const useFloatRaw = getGpuHub().hasFloatBuffers('ch7.lut-isp-pipeline');
      if (passLocs.uBlackDn) {
        if (useFloatRaw) {
          gl.uniform4f(passLocs.uBlackDn, ISP_BLACK_DN[0], ISP_BLACK_DN[1], ISP_BLACK_DN[2], ISP_BLACK_DN[3]);
        } else {
          gl.uniform4f(
            passLocs.uBlackDn,
            ISP_BLACK_DN[0] / ISP_WHITE_DN,
            ISP_BLACK_DN[1] / ISP_WHITE_DN,
            ISP_BLACK_DN[2] / ISP_WHITE_DN,
            ISP_BLACK_DN[3] / ISP_WHITE_DN,
          );
        }
      }
      if (passLocs.uWhiteDn) gl.uniform1f(passLocs.uWhiteDn, useFloatRaw ? ISP_WHITE_DN : 1.0);
      if (passLocs.uDpcThresh) gl.uniform2f(passLocs.uDpcThresh, 0.08, 0.30);
      if (passLocs.uWb) gl.uniform3f(passLocs.uWb, ISP_WB[0], ISP_WB[1], ISP_WB[2]);
      if (passLocs.uCcm) gl.uniformMatrix3fv(passLocs.uCcm, false, colMajorCcm);
      if (passLocs.uInterp) gl.uniform1i(passLocs.uInterp, p.interpolation === 'tetrahedral' ? 0 : 1);

      let srcTex: WebGLTexture = rawTex;
      let lastFbo: WebGLFramebuffer = pingFbo;
      let writePing = true;
      for (let pass = 1; pass <= p.stage; pass += 1) {
        const targetFbo = writePing ? pingFbo : pongFbo;
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        if (passLocs.uPass) gl.uniform1i(passLocs.uPass, pass);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        lastFbo = targetFbo;
        srcTex = writePing ? pingTex : pongTex;
        writePing = !writePing;
      }

      // Measure real GPU-vs-CPU probe parity whenever probe/stage/look/size changes (both desktop 1.0 & mobile DRS 0.75)
      const probeKey = `${p.stage}:${p.look}:${p.interpolation}:${p.probeX}:${p.probeY}:${w}x${h}`;
      if (probeKey !== lastProbeReadbackKey) {
        lastProbeReadbackKey = probeKey;
        const { px, py, probe } = evaluateProbeAt(p, w, h);
        syncVisibleReadouts(p, w, h);
        try {
          gl.bindFramebuffer(gl.FRAMEBUFFER, lastFbo);
          let gpuVals: [number, number, number];
          if (getGpuHub().hasFloatBuffers('ch7.lut-isp-pipeline')) {
            const fbuf = new Float32Array(4);
            gl.readPixels(px, py, 1, 1, gl.RGBA, gl.FLOAT, fbuf);
            gpuVals = [fbuf[0]!, fbuf[1]!, fbuf[2]!];
          } else {
            const ubuf = new Uint8Array(4);
            gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, ubuf);
            gpuVals = [ubuf[0]! / 255, ubuf[1]! / 255, ubuf[2]! / 255];
          }
          const expected = p.stage === 1 ? [probe.black]
            : p.stage === 2 ? [probe.defect]
              : p.stage === 3 ? [probe.shading]
                : p.stage === 4 ? [probe.balanced]
                  : p.stage === 5 ? probe.demosaiced
                    : p.stage === 6 ? probe.color
                      : p.stage === 7 ? probe.graded
                        : probe.output;
          let maxDiff = 0;
          for (let c = 0; c < expected.length; c += 1) {
            const d = Math.abs(gpuVals[c]! - expected[c]!);
            if (d > maxDiff) maxDiff = d;
          }
          lastGpuDelta = maxDiff;
          ctx.root.dataset.probeGpuDelta = maxDiff.toFixed(6);
          ctx.root.dataset.probeGpuValue = expected.length === 1
            ? gpuVals[0].toFixed(5)
            : `${gpuVals[0].toFixed(5)},${gpuVals[1].toFixed(5)},${gpuVals[2].toFixed(5)}`;
          ctx.root.dataset.probeCpuValue = expected.length === 1
            ? expected[0]!.toFixed(5)
            : `${expected[0]!.toFixed(5)},${expected[1]!.toFixed(5)},${expected[2]!.toFixed(5)}`;
        } catch {
          // Ignore readback failures in mocked environments
        }
      }

      // Present final selected stage to host canvas inside Strategy B scissor viewport
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.enable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, ctx.surface.width, ctx.surface.height);
      gl.scissor(0, 0, ctx.surface.width, ctx.surface.height);
      gl.useProgram(presentProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      if (presLocs.uStageTex) gl.uniform1i(presLocs.uStageTex, 0);
      if (presLocs.uRes) gl.uniform2f(presLocs.uRes, ctx.surface.width, ctx.surface.height);
      if (presLocs.uStage) gl.uniform1i(presLocs.uStage, p.stage);
      if (presLocs.uProbe) gl.uniform2f(presLocs.uProbe, p.probeX, p.probeY);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      ctx.surface.end();
      drawProbeInspector();
      dirty = false;
    },
    needsFrame() {
      return dirty;
    },
    onTheme(next: ThemeMode) {
      theme = next;
      dirty = true;
      ctx?.requestFrame();
    },
    setReducedMotion() {
      dirty = true;
    },
    onGpuLost() {
      passProg = null;
      presentProg = null;
      rawTex = null;
      meshTex = null;
      pingTex = null;
      pongTex = null;
      pingFbo = null;
      pongFbo = null;
      lutTex3d = null;
      activePipeW = 0;
      activePipeH = 0;
    },
    async onGpuRestored() {
      compile(ctx?.surface?.scale ?? 1.0);
      dirty = true;
      ctx?.requestFrame();
    },
    suspend() {
      dirty = false;
    },
    resume() {
      dirty = true;
      ctx?.requestFrame();
    },
    dispose() {
      for (const fn of pointerCleanups) fn();
      pointerCleanups = [];
      unsubscribe?.();
      resizeObs?.disconnect();
      // lutTex3d is owned and accounted by GpuHub -> freed automatically on hub.release('ch7.lut-isp-pipeline')
      lutTex3d = null;
      passProg = null;
      presentProg = null;
      rawTex = null;
      meshTex = null;
      pingTex = null;
      pongTex = null;
      pingFbo = null;
      pongFbo = null;
      activePipeW = 0;
      activePipeH = 0;
      resetActiveIspPipeDims();
      c2d = null;
      ctx = null;
    },
  };
}
