import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { deterministicGauss, type BlackLevelParams, type BlackLevelReadouts } from './manifest';

const PATCH_W = 16;
const PATCH_H = 16;
const HIST_BINS = 48;

export function createView(): LabView<BlackLevelParams, BlackLevelReadouts, I18nKey> {
  let ctx: LabContext<BlackLevelParams, BlackLevelReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let seq = 0;
  let workerHist: Float64Array | null = null;
  let workerAvg: Float64Array | null = null;
  let workerMean = 0;
  let unsubStore: (() => void) | null = null;
  let unsubWorker: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const dispatchWorker = () => {
    if (!ctx?.pixel) return;
    const p = ctx.store.get();
    const frameCount = Math.max(1, Math.min(100, Math.round(p.frames)));
    const inputs = [];
    for (let f = 0; f < frameCount; f++) {
      const buf = new Float32Array(PATCH_W * PATCH_H);
      for (let i = 0; i < buf.length; i++) {
        // Real ADC outputs unsigned DN >= 0: if pedestal=0, negative noise half-wave is clipped to 0!
        const val = p.pedestal_DN + p.readNoise_DN * deterministicGauss(f * 313 + i + 11);
        buf[i] = Math.max(0, val);
      }
      inputs.push({ key: `f${f}`, buffer: buf.buffer, w: PATCH_W, h: PATCH_H, format: 'f32' as const });
    }
    seq += 1;
    ctx.pixel.submit({
      labId: 'ch6.black-level',
      op: 'blc.average',
      seq,
      scale: 'full',
      inputs,
      params: {
        bins: HIST_BINS,
        min_DN: -32,
        max_DN: 32,
        black_DN: [p.subtract_DN, p.subtract_DN, p.subtract_DN, p.subtract_DN],
      },
    });
  };

  const draw = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const r = ctx.store.readouts();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const compact = W < 540;
    const midX = compact ? W : Math.round(W * 0.56);
    const pad = 16;

    // --- LEFT PANEL: ZERO-LIGHT DARK HISTOGRAM (-32 .. +32 DN AFTER BLC) ---
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'ZERO-LIGHT DARK HISTOGRAM (AFTER BLC SUBTRACTION)' : '无光暗场直方图（扣除黑电平后残差分布）',
      pad,
      20,
    );

    const hx = pad + 12;
    const hy = 34;
    const hw = Math.max(100, midX - pad * 2 - 12);
    const hh = compact ? Math.max(90, Math.round(H * 0.42)) : Math.max(120, H - 78);

    g.strokeStyle = pal.grid;
    g.strokeRect(hx, hy, hw, hh);

    // Zero DN vertical axis line
    const xZero = hx + hw * 0.5;
    g.strokeStyle = pal.axis;
    g.setLineDash([3, 2]);
    g.beginPath();
    g.moveTo(xZero, hy);
    g.lineTo(xZero, hy + hh);
    g.stroke();
    g.setLineDash([]);

    // Compute analytical single-frame PDF (showing clipping spike at 0 - subtract_DN when pedestal=0)
    const sigma = Math.max(1, p.readNoise_DN);
    const bins = HIST_BINS;
    const singleCounts = new Float64Array(bins);
    let maxBin = 1e-6;
    for (let i = 0; i < 1024; i++) {
      const adc = Math.max(0, p.pedestal_DN + sigma * deterministicGauss(i + 41));
      const res = adc - p.subtract_DN;
      const b = Math.max(0, Math.min(bins - 1, Math.floor(((res + 32) / 64) * bins)));
      singleCounts[b] = singleCounts[b]! + 1;
      if (singleCounts[b]! > maxBin) maxBin = singleCounts[b]!;
    }

    // Draw single-frame noise distribution bars
    const bw = hw / bins;
    for (let b = 0; b < bins; b++) {
      const frac = singleCounts[b]! / maxBin;
      const barH = frac * (hh - 14);
      const binCenter = -32 + ((b + 0.5) / bins) * 64;
      g.fillStyle = binCenter < 0
        ? (theme === 'light' ? 'rgba(3, 105, 161, 0.42)' : 'rgba(56, 189, 248, 0.45)')
        : (theme === 'light' ? 'rgba(168, 82, 0, 0.42)' : 'rgba(245, 166, 35, 0.48)');
      g.fillRect(hx + b * bw + 0.5, hy + hh - barH, Math.max(1, bw - 1), barH);
    }

    // Overlay Worker N-frame average distribution if ready
    if (workerHist && workerHist.length === bins) {
      let wMax = 1e-6;
      for (let b = 0; b < bins; b++) if (workerHist[b]! > wMax) wMax = workerHist[b]!;
      g.beginPath();
      for (let b = 0; b < bins; b++) {
        const x = hx + (b + 0.5) * bw;
        const y = hy + hh - (workerHist[b]! / wMax) * (hh - 10);
        if (b === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = pal.emerald;
      g.lineWidth = 2.0;
      g.stroke();
    }

    // Mean vertical indicator line
    const meanVal = workerAvg ? workerMean : r.meanResidual_DN;
    const xMean = hx + Math.max(0, Math.min(1, (meanVal + 32) / 64)) * hw;
    g.strokeStyle = Math.abs(meanVal) > 0.8 ? pal.crimson : pal.emerald;
    g.lineWidth = 2.0;
    g.beginPath();
    g.moveTo(xMean, hy + 4);
    g.lineTo(xMean, hy + hh);
    g.stroke();

    // Axis labels
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText('-32 DN', hx + 14, hy + hh + 14);
    g.fillText('0 (True Black)', xZero, hy + hh + 14);
    g.fillText('+32 DN', hx + hw - 14, hy + hh + 14);

    g.textAlign = 'left';
    g.fillStyle = Math.abs(meanVal) > 0.8 ? pal.crimson : pal.emerald;
    g.fillText(
      p.pedestal_DN === 0
        ? (isEn ? '✕ Pedestal=0 clips negative tail -> +0.4σ upward bias!' : '✕ 黑电平=0 切掉负半周 → 均值右移 +0.4σ 无法归零！')
        : p.subtract_DN > p.pedestal_DN + 2
          ? (isEn ? '✕ Over-subtracted: shadows crushed below 0!' : '✕ 扣除过头：暗部掉进负区死黑截断！')
          : (isEn ? '✓ Intact symmetric Gaussian averages cleanly to 0 DN' : '✓ 完整对称高斯噪声，100 帧平均精准收敛归零！'),
      hx,
      hy + hh + 30,
    );

    // --- RIGHT PANEL: 16× PIXEL MAGNIFIER + POST-WB MAGENTA SHADOW CAST PREVIEW ---
    const rx0 = compact ? pad : midX + 12;
    const ry0 = compact ? hy + hh + 48 : 34;
    const rw = compact ? W - pad * 2 : W - midX - pad - 12;
    const rh = compact ? Math.max(84, H - ry0 - 16) : hh;

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? `16× SHADOW LOUPE (${p.frames}-FRAME AVG + WB)` : `16× 暗部显微（${p.frames} 帧堆栈 + 日光 WB）`,
      rx0,
      compact ? ry0 - 8 : 20,
    );

    // Draw 16x16 dark patch magnified with daylight WB gains (R=1.92, G=1.0, B=1.54) amplified 14x to expose cast!
    const gridSize = Math.min(rw, rh - 34);
    const cell = gridSize / PATCH_W;
    const gx0 = rx0 + (rw - gridSize) * 0.5;
    const gy0 = ry0;

    for (let y = 0; y < PATCH_H; y++) {
      for (let x = 0; x < PATCH_W; x++) {
        const idx = y * PATCH_W + x;
        const avgAdc = workerAvg
          ? workerAvg[idx]!
          : Math.max(0, p.pedestal_DN + (p.readNoise_DN / Math.sqrt(p.frames)) * deterministicGauss(idx + 99));
        const res = avgAdc - p.subtract_DN;
        // Amplify residual 16x and apply typical daylight WB gains (1.92, 1.00, 1.54)
        const base = Math.max(0, res) * 16;
        const rr = Math.min(255, Math.round(14 + base * 1.92));
        const gg = Math.min(255, Math.round(14 + base * 1.0));
        const bb = Math.min(255, Math.round(14 + base * 1.54));
        g.fillStyle = res < -2 ? '#050608' : `rgb(${rr},${gg},${bb})`;
        g.fillRect(gx0 + x * cell, gy0 + y * cell, cell + 0.5, cell + 0.5);
      }
    }
    g.strokeStyle = pal.axis;
    g.lineWidth = 1.2;
    g.strokeRect(gx0, gy0, gridSize, gridSize);

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText(
      p.pedestal_DN === 0
        ? (isEn ? 'WB (1.92 / 1.0 / 1.54) amplifies bias -> Magenta Fog' : '日光 WB (1.92/1.0/1.54) 放大正偏差 → 暗部泛紫雾')
        : p.subtract_DN > p.pedestal_DN + 2
          ? (isEn ? 'Crushed pure black (shadow detail lost)' : '暗部细节被硬砍死黑')
          : (isEn ? 'Neutral dark floor (unbiased zero mean)' : '纯净中性暗底（零偏差保留负噪声）'),
      gx0 + gridSize * 0.5,
      gy0 + gridSize + 18,
    );
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      const canvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (canvas) {
        c2d = createHiDpiCanvas2D(canvas, 2);
        const sync = () => {
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            c2d?.resize(rect.width, rect.height, 2);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        if (typeof ResizeObserver !== 'undefined') {
          resizeObs = new ResizeObserver(sync);
          resizeObs.observe(canvas);
        }
        sync();
      }
      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch6.black-level' || res.op !== 'blc.average') return;
          const avgBuf = res.outputs.find((o) => o.key === 'average');
          const histBuf = res.outputs.find((o) => o.key === 'histogram');
          if (avgBuf) workerAvg = new Float64Array(avgBuf.buffer);
          if (histBuf) workerHist = new Float64Array(histBuf.buffer);
          if (typeof res.scalars?.mean_DN === 'number') workerMean = res.scalars.mean_DN;
          dirty = true;
          ctx?.requestFrame();
        });
      }
      unsubStore = ctx.store.subscribe(() => {
        dirty = true;
        dispatchWorker();
        ctx?.requestFrame();
      });
      dispatchWorker();
    },
    render(_frame: LabFrame) {
      draw();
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
      unsubStore?.();
      unsubWorker?.();
      resizeObs?.disconnect();
      ctx?.pixel?.dispose('ch6.black-level');
      c2d = null;
      ctx = null;
    },
  };
}
