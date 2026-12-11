import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import {
  decodePerceptual,
  encodePerceptual,
  type GammaBitsParams,
  type GammaBitsReadouts,
} from './manifest';

export function createView(): LabView<GammaBitsParams, GammaBitsReadouts, I18nKey> {
  let ctx: LabContext<GammaBitsParams, GammaBitsReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const draw = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const pal = getPlotPalette(ctx.theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 22;
    const padR = 22;
    const rw = W - padL - padR;
    const bits = Math.round(p.bitDepth);
    const levels = 2 ** bits - 1;
    const expGain = 2 ** p.exposure_EV;

    // 1. Top perceptual ramp comparing Continuous Reference vs Quantized Active Encoding
    const y0 = 26;
    const stripH = 44;
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    g.fillText(
      isEn
        ? `QUANTIZED ${bits}-BIT RAMP (${p.encoding.toUpperCase()}) · NOTICE DARK SHADOW BANDING`
        : `${bits}-bit 量化灰阶条 (${p.encoding.toUpperCase()}) · 观察左侧暗部色带`,
      padL,
      18,
    );

    const steps = Math.max(120, Math.floor(rw));
    for (let i = 0; i < steps; i += 1) {
      // Sweep perceptually uniform brightness across x -> convert to physical linear light
      const u = i / (steps - 1);
      const linTrue = Math.min(1, display.srgbEotf(u) * expGain);
      const encoded = encodePerceptual(linTrue, p.encoding);
      const quantEnc = Math.round(encoded * levels) / levels;
      const linRecon = decodePerceptual(quantEnc, p.encoding);
      const disp = Math.round(display.srgbOetf(Math.max(0, Math.min(1, linRecon))) * 255);
      const x = padL + (i / steps) * rw;
      const bw = Math.ceil(rw / steps) + 1;
      g.fillStyle = `rgb(${disp},${disp},${disp})`;
      g.fillRect(x, y0, bw, stripH);

      // Thin continuous ground-truth reference strip immediately below
      const refDisp = Math.round(display.srgbOetf(linTrue) * 255);
      g.fillStyle = `rgb(${refDisp},${refDisp},${refDisp})`;
      g.fillRect(x, y0 + stripH + 4, bw, 12);
    }
    g.strokeStyle = pal.axis;
    g.lineWidth = 1;
    g.strokeRect(padL, y0, rw, stripH);

    // Highlight 18% physical middle gray position (~46% along perceptual x axis!)
    const midU = display.srgbOetf(0.18);
    const midX = padL + midU * rw;
    g.strokeStyle = pal.amber;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(midX, y0 - 4);
    g.lineTo(midX, y0 + stripH + 20);
    g.stroke();
    g.fillStyle = pal.amber;
    g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    g.fillText(isEn ? '18% Linear = 50% Mid-Gray' : '18% 物理灰 = 50% 视觉中灰', Math.min(W - 165, midX + 6), y0 + stripH + 28);

    // 2. Discrete Codeword Tick Distribution along Linear Photon Axis [0..1]
    const rulerY = y0 + stripH + 54;
    if (p.showTicks) {
      g.fillStyle = pal.muted;
      g.font = '600 10.5px ui-monospace, SFMono-Regular, monospace';
      g.fillText(
        isEn
          ? `DISCRETE ${levels + 1} CODEWORDS ON PHYSICAL LINEAR LIGHT AXIS (0.0 → 1.0)`
          : `全部 ${levels + 1} 个离散码字在物理线性光轴 [0.0 → 1.0] 上的真实密度`,
        padL,
        rulerY - 8,
      );
      g.fillStyle = pal.panel;
      g.fillRect(padL, rulerY, rw, 22);
      g.strokeStyle = pal.axis;
      g.strokeRect(padL, rulerY, rw, 22);

      // Draw each codeword's decoded linear position
      const drawStride = bits >= 8 ? 2 : 1;
      g.strokeStyle = p.encoding === 'linear' ? pal.crimson : p.encoding === 'srgb' ? pal.emerald : pal.cyan;
      g.lineWidth = bits <= 5 ? 1.5 : 1;
      for (let k = 0; k <= levels; k += drawStride) {
        const linPos = decodePerceptual(k / levels, p.encoding);
        const tx = padL + linPos * rw;
        g.beginPath();
        g.moveTo(tx, rulerY + 2);
        g.lineTo(tx, rulerY + 20);
        g.stroke();
      }
      // Mark 0.18 on physical linear axis
      const x18 = padL + 0.18 * rw;
      g.strokeStyle = pal.amber;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x18, rulerY - 2);
      g.lineTo(x18, rulerY + 24);
      g.stroke();
      g.fillStyle = pal.amber;
      g.fillText('0.18', x18 + 3, rulerY + 34);
    }

    // 3. Bottom OETF Curve Comparison (Linear vs sRGB vs HLG vs PQ)
    const plotTop = rulerY + 46;
    const plotH = Math.max(76, H - plotTop - 24);
    const plotW = rw;
    if (plotH >= 64) {
      g.strokeStyle = pal.grid;
      g.lineWidth = 1;
      g.strokeRect(padL, plotTop, plotW, plotH);

      const drawCurve = (fn: (x: number) => number, color: string, width: number, dashed = false) => {
        g.save();
        if (dashed) g.setLineDash([4, 3]);
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        for (let i = 0; i <= 100; i += 1) {
          const x = i / 100;
          const y = Math.max(0, Math.min(1, fn(x)));
          const px = padL + x * plotW;
          const py = plotTop + (1 - y) * plotH;
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.stroke();
        g.restore();
      };

      drawCurve((x) => x, pal.crimson, p.encoding === 'linear' ? 2.6 : 1.2, p.encoding !== 'linear');
      drawCurve((x) => display.srgbOetf(x), pal.emerald, p.encoding === 'srgb' ? 2.6 : 1.2, p.encoding !== 'srgb');
      drawCurve((x) => display.pqOetf(x * 1000), pal.cyan, p.encoding === 'pq' ? 2.6 : 1.2, p.encoding !== 'pq');
      drawCurve((x) => display.hlgOetf(x), pal.violet, 1.3, true);

      // Legend
      g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
      g.fillStyle = pal.crimson;
      g.fillText('Linear', padL + 8, plotTop + 15);
      g.fillStyle = pal.emerald;
      g.fillText('sRGB', padL + 62, plotTop + 15);
      g.fillStyle = pal.cyan;
      g.fillText('PQ (1k nits)', padL + 104, plotTop + 15);
      g.fillStyle = pal.violet;
      g.fillText('HLG', padL + 190, plotTop + 15);
    }
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas);

      if (c2dCanvas && c2d && typeof ResizeObserver !== 'undefined') {
        const sync = () => {
          const r = c2dCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            c2d?.resize(r.width, r.height);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        resizeObs = new ResizeObserver(sync);
        resizeObs.observe(c2dCanvas);
        sync();
      }
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      draw();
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
    onGpuLost() {},
    async onGpuRestored() {},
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
      c2d = null;
      ctx = null;
    },
  };
}
