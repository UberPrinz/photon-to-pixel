import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import {
  evaluateProbeAt,
  getSyntheticIspRaw,
  getTeachingLutCached,
  ISP_CCM,
  ISP_RAW_H,
  ISP_RAW_W,
  ISP_WB,
  ISP_WHITE_DN,
  type LutIspParams,
  type LutIspReadouts,
  type TeachingLook,
} from './manifest';

// P3 LOCKED SPEC: 1024x768 RGBA16F (fallback RGBA8 via GpuHub) 8-Pass GPU ISP Pipeline + DRS [0.5, 1.0]
const PIPE_W = 1024;
const PIPE_H = 768;

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Unified multi-pass shader executing Passes 1..8 sequentially across ping-pong RGBA16F FBOs:
// Pass 1: BLC (Black Level Correction)
// Pass 2: DPC (Same-Channel 3x3 Defective Pixel Correction)
// Pass 3: LSC (Radial Vignetting Lens Shading Correction)
// Pass 4: AWB (Bayer-phase White Balance Gains)
// Pass 5: Demosaic (Official @ptp/shader-kernels ptp_malvar_demosaic 5x5!)
// Pass 6: CCM (3x3 Color Correction Matrix)
// Pass 7: 3D LUT (Official @ptp/shader-kernels ptp_tetrahedral_lut3d vs Hardware Trilinear sampler3D!)
// Pass 8: Tone Curve + Official ptp_srgb_oetf
const FS_PASS = `
in vec2 vUv;
out vec4 fragColor;

uniform int uPass;
uniform highp sampler2D uPrevTex;
uniform highp sampler3D uLutTex;
uniform vec3 uWb;
uniform mat3 uCcm;
uniform int uInterp;

void main() {
  ivec2 sz = textureSize(uPrevTex, 0);
  ivec2 px = clamp(ivec2(floor(vUv * vec2(sz))), ivec2(0), sz - 1);
  vec4 cur = texelFetch(uPrevTex, px, 0);

  if (uPass == 1) {
    // Pass 1: BLC (subtract pedestal 512 / 16383 and normalize to [0, 1])
    float norm = (cur.r - (512.0 / 16383.0)) / (1.0 - (512.0 / 16383.0));
    fragColor = vec4(max(0.0, norm), 0.0, 0.0, 1.0);
    return;
  }
  if (uPass == 2) {
    // Pass 2: Same-channel 2-step directional DPC
    float c = cur.r;
    float l = texelFetch(uPrevTex, clamp(px + ivec2(-2, 0), ivec2(0), sz - 1), 0).r;
    float r = texelFetch(uPrevTex, clamp(px + ivec2(2, 0), ivec2(0), sz - 1), 0).r;
    float u = texelFetch(uPrevTex, clamp(px + ivec2(0, -2), ivec2(0), sz - 1), 0).r;
    float d = texelFetch(uPrevTex, clamp(px + ivec2(0, 2), ivec2(0), sz - 1), 0).r;
    float mx = max(max(l, r), max(u, d));
    float fixedV = (c - mx > max(0.08, mx * 0.30)) ? (abs(l - r) < abs(u - d) ? 0.5 * (l + r) : 0.5 * (u + d)) : c;
    fragColor = vec4(fixedV, 0.0, 0.0, 1.0);
    return;
  }
  if (uPass == 3) {
    // Pass 3: LSC Lens Shading Gain Map
    vec2 d = vUv - 0.5;
    float gain = 1.0 + 1.35 * dot(d, d);
    fragColor = vec4(cur.r * gain, 0.0, 0.0, 1.0);
    return;
  }
  if (uPass == 4) {
    // Pass 4: Mosaic AWB Gains by RGGB phase
    int phase = 2 * (px.y & 1) + (px.x & 1);
    float g = phase == 0 ? uWb.r : (phase == 3 ? uWb.b : uWb.g);
    fragColor = vec4(cur.r * g, 0.0, 0.0, 1.0);
    return;
  }
  if (uPass == 5) {
    // Pass 5: Official @ptp/shader-kernels 5x5 Malvar-He-Cutler Demosaicing
    vec3 rgb = ptp_malvar_demosaic(uPrevTex, px);
    fragColor = vec4(max(rgb, vec3(0.0)), 1.0);
    return;
  }
  if (uPass == 6) {
    // Pass 6: 3x3 Color Correction Matrix
    vec3 col = max(uCcm * cur.rgb, vec3(0.0));
    fragColor = vec4(col, 1.0);
    return;
  }
  if (uPass == 7) {
    // Pass 7: 3D LUT (Tetrahedral via ptp_tetrahedral_lut3d vs Hardware Trilinear)
    vec3 clamped = clamp(cur.rgb, vec3(0.0), vec3(1.0));
    vec3 graded = uInterp == 0
      ? ptp_tetrahedral_lut3d(uLutTex, clamped)
      : texture(uLutTex, (clamped * 16.0 + 0.5) / 17.0).rgb;
    fragColor = vec4(graded, 1.0);
    return;
  }
  // Pass 8: Filmic gentle highlight roll-off + sRGB OETF
  vec3 soft = cur.rgb / (1.0 + 0.12 * max(cur.rgb - 0.85, vec3(0.0)));
  vec3 srgb = ptp_srgb_oetf(clamp(soft, vec3(0.0), vec3(1.0)));
  fragColor = vec4(srgb, 1.0);
}
`;

// Presentation pass blitting the active ISP stage output to screen with crosshair probe reticle
const FS_PRESENT = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform highp sampler2D uStageTex;
uniform int uStage;
uniform vec2 uProbe;

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec4 smp = texture(uStageTex, uv);
  vec3 col;
  if (uStage <= 4) {
    // Single-channel RAW mosaic visualization (gamma preview so raw values are legible)
    ivec2 sz = textureSize(uStageTex, 0);
    ivec2 px = clamp(ivec2(floor(uv * vec2(sz))), ivec2(0), sz - 1);
    int phase = 2 * (px.y & 1) + (px.x & 1);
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
  let pingTex: WebGLTexture | null = null;
  let pongTex: WebGLTexture | null = null;
  let pingFbo: WebGLFramebuffer | null = null;
  let pongFbo: WebGLFramebuffer | null = null;
  let lutTex3d: WebGLTexture | null = null;
  let currentLook: TeachingLook | null = null;
  let passLocs: Record<string, WebGLUniformLocation | null> = {};
  let presLocs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let drsRestoreTimer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;
  let pointerCleanups: (() => void)[] = [];

  const pipeW = () => (ctx?.tier === 'lite' ? 512 : PIPE_W);
  const pipeH = () => (ctx?.tier === 'lite' ? 384 : PIPE_H);

  const uploadRawSource = (gl: WebGL2RenderingContext, tex: WebGLTexture) => {
    const raw = getSyntheticIspRaw();
    const w = pipeW();
    const h = pipeH();
    // Phase-preserving Bayer mosaic at full 1024x768 resolution with crisp dark patch separators + single-pixel hot defects (cleanly healed by Pass 2 DPC!)
    const f32 = new Float32Array(w * h);
    const scaleX = w / ISP_RAW_W;
    const scaleY = h / ISP_RAW_H;
    for (let y = 0; y < h; y += 1) {
      const sy = Math.min(ISP_RAW_H - 1, (Math.floor(y / scaleY) & ~1) + (y & 1));
      const v = (y + 0.5) / h;
      const cellY = (v / 0.75) * 4;
      const borderY = v < 0.75 && (cellY - Math.floor(cellY) < 0.035 || cellY - Math.floor(cellY) > 0.965);
      for (let x = 0; x < w; x += 1) {
        const sx = Math.min(ISP_RAW_W - 1, (Math.floor(x / scaleX) & ~1) + (x & 1));
        const u = (x + 0.5) / w;
        const cellX = u * 6;
        const borderX = v < 0.75 && (cellX - Math.floor(cellX) < 0.028 || cellX - Math.floor(cellX) > 0.972);
        const val = borderX || borderY ? 512 / ISP_WHITE_DN : raw[sy * ISP_RAW_W + sx]! / ISP_WHITE_DN;
        f32[y * w + x] = val;
      }
    }
    // Inject true 1-px isolated hot pixels so Stage 1 shows them & Stage 2 DPC erases them 100%!
    const hx1 = Math.floor(w * 0.25) & ~1;
    const hy1 = Math.floor(h * 0.30) & ~1;
    const hx2 = Math.floor(w * 0.68) & ~1;
    const hy2 = Math.floor(h * 0.52) & ~1;
    f32[hy1 * w + hx1] = 0.97;
    f32[hy2 * w + hx2] = 0.97;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    if (hasFloat) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, f32);
    } else {
      const u8 = new Uint8Array(f32.length);
      for (let i = 0; i < f32.length; i += 1) u8[i] = Math.max(0, Math.min(255, Math.round(f32[i]! * 255)));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, u8);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  };

  const uploadLut3d = (gl: WebGL2RenderingContext, look: TeachingLook) => {
    const lut = getTeachingLutCached(look);
    const sz = lut.size; // 17
    const rgba = new Uint8Array(sz * sz * sz * 4);
    for (let i = 0; i < sz * sz * sz; i += 1) {
      rgba[i * 4] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3]! * 255)));
      rgba[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3 + 1]! * 255)));
      rgba[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3 + 2]! * 255)));
      rgba[i * 4 + 3] = 255;
    }
    if (!lutTex3d) lutTex3d = gl.createTexture();
    if (!lutTex3d) return;
    gl.bindTexture(gl.TEXTURE_3D, lutTex3d);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, sz, sz, sz, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.bindTexture(gl.TEXTURE_3D, null);
    currentLook = look;
  };

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    const w = pipeW();
    const h = pipeH();
    passProg = hub.program('ch7.lut-isp-pass.v1', {
      vs: VS,
      fs: FS_PASS,
      libs: ['ink', 'isp', 'display'],
    });
    presentProg = hub.program('ch7.lut-isp-present.v1', {
      vs: VS,
      fs: FS_PRESENT,
      libs: ['ink', 'display'],
    });

    rawTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'raw-src',
      width: w,
      height: h,
      format: 'r16f',
      recipe: (gl, tex) => uploadRawSource(gl, tex),
    });
    pingTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'fbo-ping',
      width: w,
      height: h,
      format: 'rgba16f',
    });
    pongTex = hub.texture('ch7.lut-isp-pipeline', {
      key: 'fbo-pong',
      width: w,
      height: h,
      format: 'rgba16f',
    });
    pingFbo = hub.framebuffer('ch7.lut-isp-pipeline', { key: 'ping', color: pingTex });
    pongFbo = hub.framebuffer('ch7.lut-isp-pipeline', { key: 'pong', color: pongTex });

    const gl = ctx.surface.gl;
    uploadLut3d(gl, ctx.store.get().look);

    passLocs = {
      uPass: gl.getUniformLocation(passProg, 'uPass'),
      uPrevTex: gl.getUniformLocation(passProg, 'uPrevTex'),
      uLutTex: gl.getUniformLocation(passProg, 'uLutTex'),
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

  const triggerDrs = () => {
    if (!ctx?.surface) return;
    ctx.surface.scale = 0.65;
    if (drsRestoreTimer) clearTimeout(drsRestoreTimer);
    drsRestoreTimer = setTimeout(() => {
      if (ctx?.surface) {
        ctx.surface.scale = 1.0;
        dirty = true;
        ctx.requestFrame();
      }
    }, 200);
  };

  const drawProbeInspector = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const { px, py, probe, grayAxisDrift } = evaluateProbeAt(p);
    const pal = getPlotPalette(ctx.theme);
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
        ? `FLOAT64 CPU PROBE @ (${px}, ${py}) · CLICK CANVAS`
        : `Float64 CPU 像素探针 @ (${px}, ${py}) · 点击画布移动`,
      12,
      20,
    );

    const fmt3 = (v: readonly [number, number, number]) =>
      `(${v[0].toFixed(3)}, ${v[1].toFixed(3)}, ${v[2].toFixed(3)})`;
    const rows: Array<{ n: number; label: string; val: string }> = [
      { n: 1, label: isEn ? '1. RAW + BLC' : '1. RAW→BLC', val: `${Math.round(probe.raw_DN)} DN → ${probe.black.toFixed(4)}` },
      { n: 2, label: isEn ? '2. DPC' : '2. DPC 坏点', val: `${probe.black.toFixed(4)}` },
      { n: 3, label: isEn ? '3. LSC' : '3. LSC 暗角', val: `${probe.shading.toFixed(4)}` },
      { n: 4, label: isEn ? '4. AWB' : '4. AWB 白平衡', val: `${probe.balanced.toFixed(4)}` },
      { n: 5, label: isEn ? '5. Demosaic' : '5. 去马赛克', val: fmt3(probe.demosaiced) },
      { n: 6, label: isEn ? '6. CCM' : '6. CCM 矩阵', val: fmt3(probe.color) },
      { n: 7, label: isEn ? '7. 3D LUT' : '7. 3D LUT', val: fmt3(probe.graded) },
      { n: 8, label: isEn ? '8. sRGB Out' : '8. sRGB 编码', val: fmt3(probe.output) },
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

    // Bottom Tetrahedral vs Trilinear neutral axis badge
    const footY = H - 12;
    g.fillStyle = p.interpolation === 'tetrahedral' ? pal.emerald : pal.crimson;
    g.font = '600 10.5px ui-monospace, SFMono-Regular, monospace';
    g.fillText(
      p.interpolation === 'tetrahedral'
        ? isEn
          ? 'Tetrahedral (6-slice): Gray axis invariant (Δ0.0000)'
          : '四面体 (6 剖分): 中性灰轴零串色 (Δ0.0000)'
        : isEn
          ? `Trilinear (8-corner): Gray axis drift Δ${grayAxisDrift.toFixed(4)}`
          : `三线性 (8 顶点): 中性灰轴串色漂移 Δ${grayAxisDrift.toFixed(4)}`,
      12,
      footY,
    );
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas);

      if (glCanvas) {
        glCanvas.style.cursor = 'crosshair';
        const updateProbe = (ev: PointerEvent) => {
          const rect = glCanvas.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const x = Math.max(0.05, Math.min(0.95, (ev.clientX - rect.left) / rect.width));
          const y = Math.max(0.05, Math.min(0.95, (ev.clientY - rect.top) / rect.height));
          triggerDrs();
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
          uploadLut3d(ctx.surface.gl, p.look);
        }
        triggerDrs();
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      drawProbeInspector();
      if (
        !ctx.surface ||
        !passProg ||
        !presentProg ||
        !rawTex ||
        !pingTex ||
        !pongTex ||
        !pingFbo ||
        !pongFbo ||
        !lutTex3d ||
        !ctx.surface.begin()
      ) {
        dirty = false;
        return;
      }

      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const w = pipeW();
      const h = pipeH();
      const colMajorCcm = new Float32Array(isp.transposeMatrix(ISP_CCM).flat());

      // Run sequential 8-Pass ping-pong GPU ISP pipeline up to p.stage
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, w, h);
      gl.useProgram(passProg);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, lutTex3d);
      if (passLocs.uPrevTex) gl.uniform1i(passLocs.uPrevTex, 0);
      if (passLocs.uLutTex) gl.uniform1i(passLocs.uLutTex, 1);
      if (passLocs.uWb) gl.uniform3f(passLocs.uWb, ISP_WB[0], ISP_WB[1], ISP_WB[2]);
      if (passLocs.uCcm) gl.uniformMatrix3fv(passLocs.uCcm, false, colMajorCcm);
      if (passLocs.uInterp) gl.uniform1i(passLocs.uInterp, p.interpolation === 'tetrahedral' ? 0 : 1);

      let srcTex: WebGLTexture = rawTex;
      let writePing = true;
      for (let pass = 1; pass <= p.stage; pass += 1) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, writePing ? pingFbo : pongFbo);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        if (passLocs.uPass) gl.uniform1i(passLocs.uPass, pass);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        srcTex = writePing ? pingTex : pongTex;
        writePing = !writePing;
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
      dirty = false;
    },
    needsFrame() {
      return dirty;
    },
    onTheme(_theme: ThemeMode) {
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
      pingTex = null;
      pongTex = null;
      pingFbo = null;
      pongFbo = null;
      lutTex3d = null;
    },
    async onGpuRestored() {
      compile();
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
      if (drsRestoreTimer) clearTimeout(drsRestoreTimer);
      for (const fn of pointerCleanups) fn();
      pointerCleanups = [];
      unsubscribe?.();
      resizeObs?.disconnect();
      if (ctx?.surface && lutTex3d) {
        ctx.surface.gl.deleteTexture(lutTex3d);
      }
      lutTex3d = null;
      passProg = null;
      presentProg = null;
      rawTex = null;
      pingTex = null;
      pongTex = null;
      pingFbo = null;
      pongFbo = null;
      c2d = null;
      ctx = null;
    },
  };
}
