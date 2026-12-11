import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { makeGainMapMeta, SDR_WHITE_NITS, type GainMapParams, type GainMapReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_gainmap_weight & ptp_gainmap_apply directly!
// Simulates SDR white at normalized display ceiling 1/headroom so SDR shadows stay anchored while HDR highlights visibly glow brighter as headroom increases!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uHeadroom;
uniform float uMaxStops;
uniform int uViewMode; // 0: hdr, 1: split, 2: gainmap, 3: sdr

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);

  // Procedural twilight-sunburst waterfront scene:
  // SDR Base linear [0..1] + single-channel Log Gain Map G in [0..1]
  float sunD = length((uv - vec2(0.54, 0.34)) * vec2(1.38, 1.0));
  float sunCore = smoothstep(0.18, 0.03, sunD);
  float sunHalo = exp(-sunD * sunD * 14.0);

  vec3 sdrBase;
  float gainVal = 0.0;

  if (uv.y < 0.64) {
    vec3 sky = mix(vec3(0.08, 0.14, 0.30), vec3(0.58, 0.30, 0.14), clamp(uv.y / 0.64, 0.0, 1.0));
    sdrBase = clamp(sky + vec3(0.95, 0.72, 0.36) * sunHalo * 0.85 + vec3(0.96, 0.92, 0.84) * sunCore, 0.0, 0.98);
    gainVal = clamp(sunCore * 0.95 + sunHalo * 0.62, 0.0, 1.0);
  } else {
    // Dark foreground dock & water with shimmering sun reflection
    float waterY = (uv.y - 0.64) / 0.36;
    float shimmer = exp(-pow((uv.x - 0.54) * 5.8, 2.0)) * (0.45 + 0.55 * pow(0.5 + 0.5 * sin(uv.y * 190.0 + sin(uv.x * 22.0) * 2.5), 3.0));
    sdrBase = vec3(0.03, 0.045, 0.08) + vec3(0.85, 0.56, 0.24) * shimmer * 0.85;
    gainVal = clamp(shimmer * 0.88, 0.0, 1.0);
    // Dark pier silhouette on left (G = 0.0 -> never lifted by gain map!)
    if (uv.x < 0.26 && waterY > 0.18) {
      sdrBase = vec3(0.045, 0.045, 0.052);
      gainVal = 0.0;
    }
  }

  float w = ptp_gainmap_weight(uHeadroom, vec2(0.0, uMaxStops));
  vec2 stops = vec2(0.0, uMaxStops);
  vec2 offs = vec2(1.0 / 64.0);
  vec3 hdrLin = vec3(
    ptp_gainmap_apply(sdrBase.r, gainVal, w, stops, 1.0, offs),
    ptp_gainmap_apply(sdrBase.g, gainVal, w, stops, 1.0, offs),
    ptp_gainmap_apply(sdrBase.b, gainVal, w, stops, 1.0, offs)
  );

  // Visual headroom projection: compress linear HDR smoothly onto our SDR monitor preview while keeping SDR side visibly capped at 1.0 relative to max peak
  float normDiv = mix(1.0, 2.4, clamp((uHeadroom - 1.0) / 3.9, 0.0, 1.0));
  vec3 sdrVis = ptp_srgb_oetf(clamp(sdrBase / normDiv, 0.0, 1.0));
  vec3 hdrVis = ptp_srgb_oetf(clamp(hdrLin / normDiv, 0.0, 1.0));
  vec3 gainVis = mix(vec3(0.05, 0.08, 0.14), vec3(1.0, 0.78, 0.28), gainVal);

  vec3 col;
  if (uViewMode == 0) col = hdrVis;
  else if (uViewMode == 2) col = gainVis;
  else if (uViewMode == 3) col = sdrVis;
  else col = vUv.x < 0.5 ? sdrVis : hdrVis;

  if (uViewMode == 1) {
    float divLine = 1.0 - smoothstep(0.6, 1.6, abs(vUv.x - 0.5) * uRes.x);
    col = mix(col, vec3(0.95, 0.72, 0.26), divLine * 0.9);
  }
  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<GainMapParams, GainMapReadouts, I18nKey> {
  let ctx: LabContext<GainMapParams, GainMapReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch9.gainmap.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'display'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uHeadroom: gl.getUniformLocation(program, 'uHeadroom'),
      uMaxStops: gl.getUniformLocation(program, 'uMaxStops'),
      uViewMode: gl.getUniformLocation(program, 'uViewMode'),
    };
  };

  const drawChart = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const meta = makeGainMapMeta(p.maxStops);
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
        ? `ISO 21496-1 ADAPTIVE LIFT · HEADROOM ${p.headroom_x.toFixed(2)}×`
        : `ISO 21496-1 物理亮度提亮曲线 · 余量 ${p.headroom_x.toFixed(2)}×`,
      12,
      20,
    );

    const padL = 44;
    const padR = 16;
    const padT = 34;
    const padB = 34;
    const cw = W - padL - padR;
    const ch = Math.max(84, H - padT - padB);
    const maxNits = 1600;

    const xToPx = (gain: number) => padL + gain * cw;
    const yToPx = (nits: number) => padT + (1 - Math.min(maxNits, nits) / maxNits) * ch;

    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    for (const n of [203, 600, 1000, 1600]) {
      const y = yToPx(n);
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(W - padR, y);
      g.stroke();
      g.fillStyle = pal.muted;
      g.font = '9.5px ui-monospace, SFMono-Regular, monospace';
      g.fillText(`${n}`, 4, y + 3);
    }

    // Plot Output Luminance (nits) vs Gain Map G in [0..1] for active headroom & SDR baseline
    const drawCurve = (headroom: number, color: string, lw: number, dashed = false) => {
      g.save();
      if (dashed) g.setLineDash([4, 3]);
      g.strokeStyle = color;
      g.lineWidth = lw;
      g.beginPath();
      for (let i = 0; i <= 60; i += 1) {
        const gv = i / 60;
        // Highlight pixel (I_SDR = 0.95) lifted across G = 0..1
        const nits = display.applyGainMap(0.95, gv, headroom, meta) * SDR_WHITE_NITS;
        const px = xToPx(gv);
        const py = yToPx(nits);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
      g.restore();
    };

    drawCurve(1.0, pal.muted, 1.3, true);
    drawCurve(p.headroom_x, pal.amber, 2.6, false);

    // Mark Shadow (G=0) and Sun Peak (G=1) points
    const shNits = display.applyGainMap(0.05, 0.0, p.headroom_x, meta) * SDR_WHITE_NITS;
    const pkNits = display.applyGainMap(0.95, 1.0, p.headroom_x, meta) * SDR_WHITE_NITS;
    g.fillStyle = pal.cyan;
    g.beginPath();
    g.arc(xToPx(0), yToPx(shNits), 4.2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = pal.amber;
    g.beginPath();
    g.arc(xToPx(1), yToPx(pkNits), 4.5, 0, Math.PI * 2);
    g.fill();

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, monospace';
    g.fillText('G=0 (Shadow)', padL, H - 10);
    g.fillText('G=1.0 (Sun Peak)', W - padR - 98, H - 10);
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas);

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
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      drawChart();
      if (!ctx.surface || !program || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const modeIdx = p.viewMode === 'hdr' ? 0 : p.viewMode === 'split' ? 1 : p.viewMode === 'gainmap' ? 2 : 3;
      gl.useProgram(program);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uHeadroom) gl.uniform1f(locs.uHeadroom, p.headroom_x);
      if (locs.uMaxStops) gl.uniform1f(locs.uMaxStops, p.maxStops);
      if (locs.uViewMode) gl.uniform1i(locs.uViewMode, modeIdx);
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
      program = null;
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
      unsubscribe?.();
      resizeObs?.disconnect();
      program = null;
      c2d = null;
      ctx = null;
    },
  };
}
