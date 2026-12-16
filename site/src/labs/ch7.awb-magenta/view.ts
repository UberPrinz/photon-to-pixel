import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import {
  buildAwbSceneSamples,
  solveAwbState,
  type AwbMagentaParams,
  type AwbMagentaReadouts,
} from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Real-time procedural studio / cloud scene in camera linear RGB -> hardware clipping at 1.0 -> AWB + Highlight Recovery
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform int uScene;
uniform vec3 uGains;
uniform float uExposure;
uniform int uRecovery;

vec3 recoverPx(vec3 rawC, vec3 wb, vec3 gains, int mode) {
  if (mode == 0) return wb;
  float minG = min(gains.r, min(gains.g, gains.b));
  if (mode == 1) return min(wb, vec3(minG));
  float thr = 0.98;
  float total = 0.0;
  float cnt = 0.0;
  if (rawC.r < thr) { total += wb.r; cnt += 1.0; }
  if (rawC.g < thr) { total += wb.g; cnt += 1.0; }
  if (rawC.b < thr) { total += wb.b; cnt += 1.0; }
  if (cnt < 0.5 || cnt > 2.5) return wb;
  float lvl = total / cnt;
  if (mode == 3) {
    return vec3(
      rawC.r >= thr ? max(wb.r, lvl) : wb.r,
      rawC.g >= thr ? max(wb.g, lvl) : wb.g,
      rawC.b >= thr ? max(wb.b, lvl) : wb.b
    );
  }
  float maxRaw = max(rawC.r, max(rawC.g, rawC.b));
  float blend = clamp((maxRaw - thr) / 0.02, 0.0, 1.0);
  return mix(wb, vec3(lvl), blend);
}

void main() {
  vec2 uv = vUv;
  // Split left (unbalanced raw sensor capture) vs right (after AWB & highlight recovery)
  bool isRight = uv.x >= 0.42;
  vec2 p = isRight ? vec2((uv.x - 0.42) / 0.58, uv.y) : vec2(uv.x / 0.42, uv.y);

  // Camera native illuminant response
  vec3 nativeIllum = uScene == 0 ? vec3(0.92, 0.78, 0.38) : vec3(0.52, 1.00, 0.65);

  vec3 refl = vec3(0.35);
  if (uScene == 0) {
    // Tungsten studio still life: warm backdrop + neutral gray card + ceramic bowl + warm bulb highlight
    refl = mix(vec3(0.32, 0.28, 0.24), vec3(0.55, 0.52, 0.48), p.y);
    // Neutral checker card on left
    if (p.x > 0.10 && p.x < 0.44 && p.y > 0.16 && p.y < 0.66) {
      vec2 g = floor(vec2((p.x - 0.10) / 0.34 * 3.0, (p.y - 0.16) / 0.50 * 4.0));
      float idx = g.y * 3.0 + g.x;
      if (idx < 3.0) refl = vec3(0.18 + 0.25 * idx);
      else if (idx < 6.0) refl = idx == 3.0 ? vec3(0.75, 0.24, 0.22) : idx == 4.0 ? vec3(0.24, 0.62, 0.28) : vec3(0.22, 0.36, 0.72);
      else if (idx < 9.0) refl = vec3(0.76, 0.58, 0.46);
      else refl = vec3(0.88, 0.88, 0.88);
    }
    // Bright tungsten bulb orb upper right
    float d = length((p - vec2(0.74, 0.68)) * vec2(1.2, 1.0));
    float bulb = exp(-d * d * 24.0) * 1.45 + smoothstep(0.16, 0.08, d) * 0.9;
    refl += vec3(bulb);
  } else if (uScene == 1) {
    // Dominant terracotta red brick wall + portrait/white collar card -> Gray World turns neutral cyan!
    vec2 brick = fract(p * vec2(8.0, 14.0));
    float mortar = smoothstep(0.06, 0.10, brick.x) * smoothstep(0.08, 0.13, brick.y);
    refl = mix(vec3(0.45, 0.38, 0.34), vec3(0.82, 0.26, 0.17), mortar);
    // Neutral white card + skin patch in center-right
    if (p.x > 0.56 && p.x < 0.88 && p.y > 0.22 && p.y < 0.78) {
      refl = p.y > 0.50 ? vec3(0.88, 0.88, 0.88) : vec3(0.74, 0.52, 0.40);
    }
  } else {
    // Daylight sky & sunlit cumulus cloud with intense specular core (> 1.0x full-well -> green clips first!)
    vec3 sky = mix(vec3(0.32, 0.54, 0.86), vec3(0.14, 0.32, 0.68), p.y);
    float c1 = length((p - vec2(0.48, 0.54)) * vec2(1.1, 1.45));
    float c2 = length((p - vec2(0.66, 0.46)) * vec2(1.3, 1.55));
    float c3 = length((p - vec2(0.32, 0.44)) * vec2(1.3, 1.65));
    float cloud = smoothstep(0.38, 0.10, min(c1, min(c2, c3)));
    float sunCore = exp(-c1 * c1 * 16.0) * 0.85 + exp(-c2 * c2 * 20.0) * 0.55;
    // Cloud base reflectance ~0.9 + solar bloom up to 1.45x
    refl = mix(sky * 0.72, vec3(0.72 + sunCore), cloud);
    // Dark horizon strip at bottom
    if (p.y < 0.14) refl = mix(vec3(0.10, 0.16, 0.12), refl, smoothstep(0.11, 0.14, p.y));
  }

  vec3 sensorLin = refl * nativeIllum * uExposure;
  // Hardware full-well saturation clamp at 1.0!
  vec3 rawClipped = clamp(sensorLin, vec3(0.0), vec3(1.0));

  vec3 linOut;
  if (!isRight) {
    // Left panel: raw sensor capture before white balance (shows green/orange cast)
    linOut = rawClipped;
  } else {
    vec3 wb = rawClipped * uGains;
    vec3 rec = recoverPx(rawClipped, wb, uGains, uRecovery);
    // Compress slightly so magenta highlights (1.4, 1.0, 1.4) normalize cleanly to visible (1.0, 0.714, 1.0)
    float scale = uRecovery == 0 ? max(1.0, max(rec.r, max(rec.g, rec.b))) : max(1.0, max(rec.r, max(rec.g, rec.b)) * 0.88);
    linOut = rec / scale;
  }

  vec3 srgb = ptp_srgb_oetf(clamp(linOut, vec3(0.0), vec3(1.0)));

  // Divider line between RAW and WB panels
  float divD = abs(uv.x - 0.42) * uRes.x;
  float divLine = 1.0 - smoothstep(0.6, 1.6, divD);
  vec3 col = mix(srgb, vec3(0.95, 0.76, 0.34), divLine * 0.85);

  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<AwbMagentaParams, AwbMagentaReadouts, I18nKey> {
  let ctx: LabContext<AwbMagentaParams, AwbMagentaReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let workerGains: [number, number, number] | null = null;
  let seq = 0;
  let unsubscribe: (() => void) | null = null;
  let unsubWorker: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch7.awb-magenta.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'display'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uScene: gl.getUniformLocation(program, 'uScene'),
      uGains: gl.getUniformLocation(program, 'uGains'),
      uExposure: gl.getUniformLocation(program, 'uExposure'),
      uRecovery: gl.getUniformLocation(program, 'uRecovery'),
    };
  };

  const dispatchWorkerMinkowski = () => {
    if (!ctx?.pixel) return;
    const p = ctx.store.get();
    const samples = buildAwbSceneSamples(p.scene);
    seq += 1;
    ctx.pixel.submit({
      labId: 'ch7.awb-magenta',
      op: 'stats.minkowski',
      seq,
      scale: 'full',
      params: {
        p: p.method === 'grayworld' ? 1 : p.method === 'shades' ? 6 : 'max',
        dark: 0.01,
        saturation: 1.01,
      },
      inputs: [{ key: 'samples', buffer: samples.buffer as ArrayBuffer, w: 16, h: 1, format: 'rgbf32' }],
    });
  };

  const drawChart = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const solved = solveAwbState(p);
    const gains = workerGains ?? [solved.gains[0], solved.gains[1], solved.gains[2]];
    const pal = getPlotPalette(ctx.theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    // Title
    g.fillStyle = pal.text;
    g.font = '600 12px ui-monospace, SFMono-Regular, monospace';
    g.fillText(
      isEn ? 'FULL-WELL FILL → WB GAIN → HIGHLIGHT SWATCH' : '满阱水位柱 → WB 乘法 → 高光色彩结果',
      14,
      22,
    );

    const padL = 36;
    const padR = 16;
    const topY = 42;
    const barAreaH = Math.max(90, H - 108);
    const chartW = W - padL - padR;

    // Reference full-well 1.00 ceiling line
    const yMax = 2.0;
    const yToPx = (val: number) => topY + barAreaH - (Math.min(yMax, val) / yMax) * barAreaH;

    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    for (const tick of [0.5, 1.0, 1.5]) {
      const y = yToPx(tick);
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(W - padR, y);
      g.stroke();
      g.fillStyle = pal.muted;
      g.font = '10px ui-monospace, SFMono-Regular, monospace';
      g.fillText(`${tick.toFixed(1)}`, 8, y + 3);
    }

    // Dashed FWC=1.0 ceiling
    const yClip = yToPx(1.0);
    g.save();
    g.setLineDash([4, 3]);
    g.strokeStyle = pal.crimson;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(padL, yClip);
    g.lineTo(W - padR, yClip);
    g.stroke();
    g.restore();
    g.fillStyle = pal.crimson;
    g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    g.fillText(isEn ? 'FULL-WELL CLIP 1.00' : '满阱削顶上限 1.00', padL + 4, yClip - 5);

    // Draw two groups of 3 RGB bars: Group 1 = RAW Clipped, Group 2 = After WB & Recovery
    const colors = [pal.crimson, pal.emerald, pal.cyan];
    const labels = ['R', 'G', 'B'];
    const rawVals = solved.rawClipped;
    const wbVals = solved.wbHighlight;

    const groups = [
      { title: isEn ? '1. Sensor RAW' : '1. 传感器 RAW', vals: rawVals, x0: padL + chartW * 0.04 },
      { title: isEn ? '2. After WB / Rec' : '2. 乘 WB / 恢复', vals: wbVals, x0: padL + chartW * 0.54 },
    ];
    const barW = Math.min(28, chartW * 0.1);
    const gap = Math.min(10, chartW * 0.03);

    for (const grp of groups) {
      g.fillStyle = pal.muted;
      g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
      g.fillText(grp.title, grp.x0, topY + barAreaH + 28);

      for (let c = 0; c < 3; c += 1) {
        const bx = grp.x0 + c * (barW + gap);
        const val = grp.vals[c]!;
        const by = yToPx(val);
        const bh = topY + barAreaH - by;
        g.fillStyle = colors[c]!;
        g.globalAlpha = 0.85;
        g.fillRect(bx, by, barW, bh);
        g.globalAlpha = 1;

        // Clip warning cap if raw channel hit >= 0.995
        if (grp === groups[0] && val >= 0.995) {
          g.strokeStyle = pal.amber;
          g.lineWidth = 2;
          g.strokeRect(bx, by, barW, bh);
        }

        g.fillStyle = pal.text;
        g.font = '10px ui-monospace, SFMono-Regular, monospace';
        g.fillText(labels[c]!, bx + barW * 0.32, topY + barAreaH + 13);
        g.fillText(val.toFixed(2), bx, Math.max(topY + 10, by - 4));
      }
    }

    // Bottom Highlight Color Swatch Bar
    const swY = H - 32;
    const [nr, ng, nb] = solved.normHighlight;
    const oetf = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const rr = Math.round(Math.max(0, Math.min(1, oetf(nr))) * 255);
    const gg = Math.round(Math.max(0, Math.min(1, oetf(ng))) * 255);
    const bb = Math.round(Math.max(0, Math.min(1, oetf(nb))) * 255);

    g.fillStyle = `rgb(${rr},${gg},${bb})`;
    g.fillRect(padL, swY, 46, 20);
    g.strokeStyle = pal.axis;
    g.lineWidth = 1;
    g.strokeRect(padL, swY, 46, 20);

    g.fillStyle = pal.text;
    g.font = '11px ui-monospace, SFMono-Regular, monospace';
    const isMagenta = solved.highlightGR < 0.86;
    const statusText = isMagenta
      ? isEn
        ? `MAGENTA CLIP! RGB=(${nr.toFixed(2)}, ${ng.toFixed(2)}, ${nb.toFixed(2)})`
        : `触发粉红高光! RGB=(${nr.toFixed(2)}, ${ng.toFixed(2)}, ${nb.toFixed(2)})`
      : isEn
        ? `Neutral / Recovered · g=(${gains[0].toFixed(2)}, 1.00, ${gains[2].toFixed(2)})`
        : `白平衡 / 高光正常 · g=(${gains[0].toFixed(2)}, 1.00, ${gains[2].toFixed(2)})`;
    g.fillText(statusText, padL + 56, swY + 14);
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

      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch7.awb-magenta' || res.op !== 'stats.minkowski') return;
          const g = res.scalars?.gains;
          if (Array.isArray(g) && g.length === 3) {
            workerGains = [Number(g[0]), Number(g[1]), Number(g[2])];
            dirty = true;
            ctx?.requestFrame();
          }
        });
      }

      unsubscribe = ctx.store.subscribe(() => {
        workerGains = null;
        dirty = true;
        dispatchWorkerMinkowski();
        ctx?.requestFrame();
      });
      dispatchWorkerMinkowski();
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
      const solved = solveAwbState(p);
      const gains = workerGains ?? solved.gains;
      const sceneIdx = p.scene === 'tungsten' ? 0 : p.scene === 'redwall' ? 1 : 2;
      const recIdx = p.recovery === 'none' ? 0 : p.recovery === 'clip' ? 1 : p.recovery === 'neutral' ? 2 : 3;

      gl.useProgram(program);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uScene) gl.uniform1i(locs.uScene, sceneIdx);
      if (locs.uGains) gl.uniform3f(locs.uGains, gains[0], gains[1], gains[2]);
      if (locs.uExposure) gl.uniform1f(locs.uExposure, p.exposure);
      if (locs.uRecovery) gl.uniform1i(locs.uRecovery, recIdx);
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
      unsubWorker?.();
      resizeObs?.disconnect();
      ctx?.pixel?.dispose('ch7.awb-magenta');
      program = null;
      c2d = null;
      ctx = null;
    },
  };
}
