import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { buildLscMesh, type RawFrontendParams, type RawFrontendReadouts } from './manifest';

const IMG_W = 64;
const IMG_H = 48;

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Displays the full RAW->Front-End RGB frame on the left 62% and a crisp 16x pixel loupe on the right 38%
// so readers immediately spot hot pixels, 1px line protection, corner noise blow-up, and Gr/Gb maze artifacts!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uImgTex;
uniform vec2 uRes;

void main() {
  float split = 0.60;
  vec2 uv = vUv;
  vec3 rgb;
  if (uv.x < split) {
    vec2 fullUv = vec2(uv.x / split, 1.0 - uv.y);
    rgb = texture(uImgTex, fullUv).rgb;
    // Highlight loupe crop box around the upper-left corner/center defect+maze zone
    vec2 boxMin = vec2(0.16, 0.22);
    vec2 boxMax = vec2(0.42, 0.56);
    float inBorder = (step(boxMin.x, fullUv.x) * step(fullUv.x, boxMax.x) * step(boxMin.y, fullUv.y) * step(fullUv.y, boxMax.y))
      - (step(boxMin.x + 0.014, fullUv.x) * step(fullUv.x, boxMax.x - 0.014) * step(boxMin.y + 0.018, fullUv.y) * step(fullUv.y, boxMax.y - 0.018));
    rgb = mix(rgb, vec3(0.96, 0.65, 0.14), clamp(inBorder, 0.0, 1.0));
  } else {
    // 16x crisp nearest-neighbor optical loupe showing pixel-level defects & Gr/Gb maze checkerboard
    vec2 local = vec2((uv.x - split) / (1.0 - split), 1.0 - uv.y);
    vec2 cropUv = mix(vec2(0.16, 0.22), vec2(0.42, 0.56), local);
    vec2 texSize = vec2(textureSize(uImgTex, 0));
    ivec2 px = clamp(ivec2(floor(cropUv * texSize)), ivec2(0), ivec2(texSize) - 1);
    rgb = texelFetch(uImgTex, px, 0).rgb;
    // Subtle sub-pixel grid inside loupe
    vec2 grid = abs(fract(cropUv * texSize) - 0.5);
    float line = smoothstep(0.45, 0.49, max(grid.x, grid.y));
    rgb = mix(rgb, rgb * 0.72, line * 0.35);
  }

  float div = 1.0 - smoothstep(0.5, 1.8, abs(uv.x - split) * uRes.x);
  rgb = mix(rgb, vec3(0.96, 0.65, 0.14), div * 0.85);
  // Display inside calibrated dark instrument cavity (surfaceKind="cavity") with sRGB OETF
  vec3 srgb = ptp_linearToSrgb(clamp(rgb, 0.0, 1.0));
  fragColor = vec4(srgb, 1.0);
}
`;

// White-noise integer hash (zero diagonal aliasing stripes!)
function pixelNoise(x: number, y: number, ch: number): number {
  let h = Math.imul(x + 37, 0x27d4eb2d) ^ Math.imul(y + 91, 0x165667b1) ^ Math.imul(ch + 13, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 13), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5;
}

// Synthetic deterministic linear Bayer scene (neutral gray wall + 1px bright vertical wire + 6 hot pixels + vignetting + white noise)
function synthesizeRawScene(imbalancePct: number): Float64Array {
  const raw = new Float64Array(IMG_W * IMG_H);
  const fullFalloff = buildLscMesh(1.0);
  const imb = imbalancePct / 100;
  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const ch = isp.bayerChannel(x, y);
      // Base neutral scene + soft radial vignette + 1px vertical resolution wire at x = 22
      let val = 0.44 + 0.06 * Math.sin((x / IMG_W) * Math.PI);
      if (x === 22) val = 0.82;
      // Apply real lens shading attenuation (inverse of LSC mesh!)
      const atten = isp.meshGain(fullFalloff[ch], x, y, IMG_W, IMG_H);
      val /= atten;
      // Apply Gr / Gb sensitivity imbalance
      if (ch === 1) val *= 1 + imb;
      if (ch === 2) val *= 1 - imb;
      // True uncorrelated pixel white noise so LSC corner noise amplification reads cleanly!
      val += pixelNoise(x, y, ch) * 0.044;
      raw[y * IMG_W + x] = Math.max(0.01, val);
    }
  }
  // Inject 6 cosmic-ray hot pixels inside the frame (3 inside the loupe crop box!)
  const hotCoords = [
    [14, 16], [19, 21], [24, 14], [46, 12], [50, 34], [12, 36],
  ];
  for (const [hx, hy] of hotCoords) {
    raw[hy! * IMG_W + hx!] = 0.99;
  }
  return raw;
}

export function createView(): LabView<RawFrontendParams, RawFrontendReadouts, I18nKey> {
  let ctx: LabContext<RawFrontendParams, RawFrontendReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let imgTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let seq = 0;
  let measuredCorners: number[] = [0.015, 0.015, 0.015, 0.015];
  let unsubscribe: (() => void) | null = null;
  let unsubWorker: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch6.raw-frontend.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink'],
    });
    imgTex = hub.texture('ch6.raw-frontend', {
      key: 'raw-rgb',
      width: IMG_W,
      height: IMG_H,
      format: 'rgba8',
    });
    const gl = ctx.surface.gl;
    locs = {
      uImgTex: gl.getUniformLocation(program, 'uImgTex'),
      uRes: gl.getUniformLocation(program, 'uRes'),
    };
  };

  const runPipelineAndUpload = () => {
    if (!ctx) return;
    const p = ctx.store.get();
    // Run REAL @ptp/physics RAW front-end stages in strict ISP order: DPC -> LSC -> GIC -> Malvar Demosaic!
    let raw = synthesizeRawScene(p.grGbImbalance_pct);
    if (p.dpcOn) {
      raw = isp.correctDefects(raw, IMG_W, IMG_H, { abs: 0.06, rel: 0.25, dynamic: true });
    }
    const mesh = buildLscMesh(p.lscStrength_pct / 100);
    raw = isp.correctLensShading(raw, IMG_W, IMG_H, mesh);
    if (p.gicOn) {
      raw = isp.correctGreenImbalance(raw, IMG_W, IMG_H, 0.08);
    }

    // Send processed RAW plane to PixelWorker for genuine corner sigma measurement
    if (ctx.pixel) {
      const f32 = Float32Array.from(raw);
      seq += 1;
      ctx.pixel.submit({
        labId: 'ch6.raw-frontend',
        op: 'stats.cornerSigma',
        seq,
        scale: 'full',
        inputs: [{ key: 'raw', buffer: f32.buffer, w: IMG_W, h: IMG_H, format: 'f32' }],
        params: { size_px: 10 },
      });
    }

    // Demosaic via Malvar-He-Cutler 5x5 (or Hamilton-Adams to clearly expose Gr/Gb maze artifact when gicOn=false!)
    const rgb = isp.demosaic(
      raw,
      IMG_W,
      IMG_H,
      p.grGbImbalance_pct > 0.5 && !p.gicOn ? 'hamilton-adams' : 'malvar',
    );

    if (ctx.surface && imgTex) {
      const bytes = new Uint8Array(IMG_W * IMG_H * 4);
      for (let i = 0; i < IMG_W * IMG_H; i++) {
        bytes[4 * i] = Math.max(0, Math.min(255, Math.round(rgb[3 * i]! * 255)));
        bytes[4 * i + 1] = Math.max(0, Math.min(255, Math.round(rgb[3 * i + 1]! * 255)));
        bytes[4 * i + 2] = Math.max(0, Math.min(255, Math.round(rgb[3 * i + 2]! * 255)));
        bytes[4 * i + 3] = 255;
      }
      const gl = ctx.surface.gl;
      gl.bindTexture(gl.TEXTURE_2D, imgTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, IMG_W, IMG_H, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  };

  const drawMeshHeatmap = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';
    const mesh = buildLscMesh(p.lscStrength_pct / 100);

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const pad = 14;
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? '17×13 MESH LSC GAIN & CORNER σ' : '17×13 网格 LSC 增益热力图与四角噪声 σ',
      pad,
      18,
    );

    const gx = pad;
    const gy = 28;
    const gw = Math.max(80, W - pad * 2);
    const gh = Math.max(80, H - 86);
    const cw = gw / isp.LSC_COLS;
    const ch = gh / isp.LSC_ROWS;

    // Draw 17x13 mesh cells shaded by R-channel corner gain
    for (let row = 0; row < isp.LSC_ROWS; row++) {
      for (let col = 0; col < isp.LSC_COLS; col++) {
        const gain = mesh[0][row * isp.LSC_COLS + col]!;
        const t = Math.max(0, Math.min(1, (gain - 1.0) / 1.5));
        g.fillStyle = theme === 'light'
          ? `rgba(168, 82, 0, ${(0.08 + t * 0.62).toFixed(2)})`
          : `rgba(245, 166, 35, ${(0.08 + t * 0.68).toFixed(2)})`;
        g.fillRect(gx + col * cw, gy + row * ch, cw - 0.8, ch - 0.8);
      }
    }
    g.strokeStyle = pal.axis;
    g.strokeRect(gx, gy, gw, gh);

    // Annotate center (1.00x) and TL corner gain
    const tlGain = mesh[0][0]!;
    g.fillStyle = pal.text;
    g.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText('1.00×', gx + gw * 0.5, gy + gh * 0.5 + 3);
    g.textAlign = 'left';
    g.fillText(`${tlGain.toFixed(2)}×`, gx + 4, gy + 12);

    // Bottom readout summary from Worker stats.cornerSigma
    const avgCornerSigma = measuredCorners.reduce((s, v) => s + v, 0) / Math.max(1, measuredCorners.length);
    g.fillStyle = pal.cyan;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      isEn
        ? `Worker Corner σ = ${(avgCornerSigma * 100).toFixed(2)}% (scales ×${tlGain.toFixed(2)})`
        : `Worker 实测四角噪声 σ = ${(avgCornerSigma * 100).toFixed(2)}%（随增益放大 ${tlGain.toFixed(2)}×）`,
      pad,
      gy + gh + 20,
    );
    g.fillStyle = p.dpcOn && (p.gicOn || p.grGbImbalance_pct === 0) ? pal.emerald : pal.amber;
    g.fillText(
      !p.dpcOn
        ? (isEn ? '⚠ DPC Off: 6 hot pixels visible in loupe' : '⚠ 关闭 DPC：放大镜可见孤立热坏点')
        : !p.gicOn && p.grGbImbalance_pct > 1
          ? (isEn ? '⚠ GIC Off: Gr/Gb checkerboard maze in loupe' : '⚠ 关闭 GIC：放大镜显现 Gr/Gb 迷宫棋盘纹')
          : (isEn ? '✓ DPC + GIC clean; 1 px vertical wire intact' : '✓ 坏点与迷宫纹已清除，1 px 竖线完好保留'),
      pad,
      gy + gh + 36,
    );
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      compile();
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas, 2);

      const sync = () => {
        if (glCanvas && ctx?.surface) {
          const r = glCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) ctx.surface.resize(r.width, r.height);
        }
        if (c2dCanvas && c2d) {
          const r = c2dCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) c2d.resize(r.width, r.height, 2);
        }
        dirty = true;
        ctx?.requestFrame();
      };
      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(sync);
        if (glCanvas) resizeObs.observe(glCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
      }
      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch6.raw-frontend' || res.op !== 'stats.cornerSigma') return;
          if (Array.isArray(res.scalars?.sigma)) {
            measuredCorners = res.scalars.sigma as number[];
            dirty = true;
            ctx?.requestFrame();
          }
        });
      }
      runPipelineAndUpload();
      sync();
      unsubscribe = ctx.store.subscribe(() => {
        runPipelineAndUpload();
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      if (ctx.surface && program && imgTex && ctx.surface.begin()) {
        const gl = ctx.surface.gl;
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, imgTex);
        if (locs.uImgTex) gl.uniform1i(locs.uImgTex, 0);
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawMeshHeatmap();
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
      program = null;
      imgTex = null;
    },
    async onGpuRestored() {
      compile();
      runPipelineAndUpload();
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
      unsubscribe?.();
      unsubWorker?.();
      resizeObs?.disconnect();
      ctx?.pixel?.dispose('ch6.raw-frontend');
      program = null;
      imgTex = null;
      c2d = null;
      ctx = null;
    },
  };
}
