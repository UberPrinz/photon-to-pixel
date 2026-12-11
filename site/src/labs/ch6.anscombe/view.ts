import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { AnscombeParams, AnscombeReadouts } from './manifest';

function gauss(i: number): number {
  const u1 = (((Math.sin(i * 12.9898 + 78.233) * 43758.5453) % 1) + 1) % 1;
  const u2 = (((Math.sin(i * 39.3468 + 11.135) * 24634.6345) % 1) + 1) % 1;
  return Math.sqrt(-2 * Math.log(Math.max(1e-6, u1))) * Math.cos(2 * Math.PI * u2);
}

export function createView(): LabView<AnscombeParams, AnscombeReadouts, I18nKey> {
  let ctx: LabContext<AnscombeParams, AnscombeReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const draw = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 40;
    const padR = 16;
    const pw = Math.max(100, W - padL - padR);

    // --- TOP HALF: POISSON-GAUSSIAN GRAY RAMP & REAL-TIME NOISE ENVELOPE ---
    const topY = 26;
    const topH = Math.max(82, Math.round(H * 0.42));
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      p.stage === 'raw'
        ? (isEn ? 'RAW LINEAR RAMP: NOISE GROWS WITH BRIGHTNESS (Var = αy + σ²)' : '原始线性灰阶：亮部散粒噪声方差剧烈膨胀（Var = αy + σ²）')
        : p.stage === 'gat'
          ? (isEn ? 'GAT STABILIZED DOMAIN: UNIFORM VARIANCE ≈ 1 ACROSS ALL TONES' : 'GAT 变换域：明暗全阶噪声包络被熨平为恒定方差 ≈ 1')
          : (isEn ? 'UNIFIED DENOISE + INVERSE GAT: CLEAN HIGHLIGHTS & SHARP SHADOWS' : '统一固定阈值降噪 + 逆 GAT 还原：暗部细节与亮部平滑兼得'),
      12,
      17,
    );

    // Render 8-band noisy gray ramp background strip
    const stripH = Math.round(topH * 0.48);
    const bands = 8;
    const bandW = pw / bands;
    const effBlend = p.stage === 'raw' ? 0 : p.gatBlend;
    const gatMin = isp.anscombe(0.02, p.alpha, p.sigma);
    const gatMax = isp.anscombe(0.95, p.alpha, p.sigma);

    for (let b = 0; b < bands; b++) {
      const yTrue = 0.04 + (b / (bands - 1)) * 0.86;
      const stdRaw = Math.sqrt(p.alpha * yTrue + p.sigma * p.sigma);
      const bx0 = padL + b * bandW;
      const cols = Math.max(8, Math.floor(bandW / 3));
      const rows = Math.max(8, Math.floor(stripH / 3));
      for (let ry = 0; ry < rows; ry++) {
        for (let rx = 0; rx < cols; rx++) {
          const n = gauss(b * 997 + ry * 37 + rx + 5);
          const zRaw = yTrue + stdRaw * n;
          let disp = zRaw;
          if (p.stage === 'gat') {
            const tVal = isp.anscombe(zRaw, p.alpha, p.sigma);
            const tNorm = (tVal - gatMin) / Math.max(1e-6, gatMax - gatMin);
            disp = (1 - effBlend) * zRaw + effBlend * tNorm;
          } else if (p.stage === 'denoised') {
            // Apply uniform-sigma Wiener shrinkage in GAT domain then exact inverseAnscombe!
            const tClean = isp.anscombe(yTrue, p.alpha, p.sigma);
            const tNoisy = isp.anscombe(zRaw, p.alpha, p.sigma);
            const tFiltered = tClean + (tNoisy - tClean) * (1 - 0.82 * effBlend);
            disp = isp.inverseAnscombe(tFiltered, p.alpha, p.sigma);
          }
          const c = Math.max(0, Math.min(1, disp));
          const srgb = Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
          g.fillStyle = `rgb(${srgb},${srgb},${srgb})`;
          g.fillRect(bx0 + (rx / cols) * bandW, topY + (ry / rows) * stripH, bandW / cols + 0.6, stripH / rows + 0.6);
        }
      }
    }
    g.strokeStyle = pal.axis;
    g.strokeRect(padL, topY, pw, stripH);

    // 1D Scanline noise residual envelope directly below the gray ramp
    const waveY = topY + stripH + 6;
    const waveH = topH - stripH - 6;
    g.strokeStyle = pal.grid;
    g.strokeRect(padL, waveY, pw, waveH);
    g.beginPath();
    const midWave = waveY + waveH * 0.5;
    for (let i = 0; i <= 140; i++) {
      const frac = i / 140;
      const yTrue = 0.04 + frac * 0.86;
      const stdRaw = Math.sqrt(p.alpha * yTrue + p.sigma * p.sigma);
      const rawAmp = stdRaw / Math.sqrt(p.alpha * 0.90 + p.sigma * p.sigma);
      const targetAmp = p.stage === 'denoised' ? 0.16 : 0.45;
      const amp = (1 - effBlend) * rawAmp + effBlend * targetAmp;
      const x = padL + frac * pw;
      const y = midWave + gauss(i * 19 + 3) * amp * (waveH * 0.28);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = p.stage === 'denoised' ? pal.emerald : p.stage === 'gat' ? pal.cyan : pal.amber;
    g.lineWidth = 1.5;
    g.stroke();

    // --- BOTTOM HALF: CROSS-LUMINANCE VARIANCE FLATNESS CURVE ---
    const botY = topY + topH + 30;
    const botH = Math.max(70, H - botY - 26);
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'NORMALIZED NOISE VARIANCE vs LUMINANCE (RAW RAMP vs GAT FLAT)' : '归一化噪声方差曲线（原始 RAW 斜坡 vs GAT 水平直线）',
      12,
      botY - 8,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, botY, pw, botH);

    const rawDark = p.alpha * 0.05 + p.sigma * p.sigma;
    const rawMax = Math.max(rawDark * 2, p.alpha * 0.95 + p.sigma * p.sigma);
    const maxRel = Math.max(4, rawMax / rawDark);

    const xOfY = (y: number) => padL + y * pw;
    const yOfRelVar = (rv: number) => botY + botH - Math.max(0, Math.min(1, rv / maxRel)) * (botH - 10) - 5;

    // Reference Raw linear heteroscedastic ramp (dashed amber)
    g.save();
    g.setLineDash([4, 3]);
    g.beginPath();
    for (let i = 0; i <= 60; i++) {
      const yVal = i / 60;
      const vRel = (p.alpha * yVal + p.sigma * p.sigma) / rawDark;
      const x = xOfY(yVal);
      const y = yOfRelVar(vRel);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.amber;
    g.lineWidth = 1.6;
    g.stroke();
    g.restore();

    // Active blended curve (morphs smoothly from steep ramp to flat Var = 1.0 horizontal line!)
    g.beginPath();
    for (let i = 0; i <= 60; i++) {
      const yVal = i / 60;
      const vRelRaw = (p.alpha * yVal + p.sigma * p.sigma) / rawDark;
      const vRelCur = (1 - effBlend) * vRelRaw + effBlend * 1.0;
      const x = xOfY(yVal);
      const y = yOfRelVar(vRelCur);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = p.stage === 'denoised' ? pal.emerald : pal.cyan;
    g.lineWidth = 2.4;
    g.stroke();

    // Axis ticks & legend
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    g.fillText(`${maxRel.toFixed(0)}×`, padL - 4, botY + 10);
    g.fillText('1×', padL - 4, yOfRelVar(1) + 3);
    g.textAlign = 'center';
    g.fillText(isEn ? '0.0 (Shadow)' : '0.0 (暗部)', padL + 22, botY + botH + 14);
    g.fillText('0.5', padL + pw * 0.5, botY + botH + 14);
    g.fillText(isEn ? '1.0 (Highlight)' : '1.0 (高光)', padL + pw - 26, botY + botH + 14);

    g.textAlign = 'left';
    g.fillStyle = pal.amber;
    g.fillText(isEn ? '--- Raw Var(z)=αy+σ²' : '--- 原始异方差斜坡', padL + 8, botY + 15);
    g.fillStyle = pal.cyan;
    g.fillText(isEn ? '─── GAT Flat Var≈1' : '─── GAT 稳定平坦方差', padL + 152, botY + 15);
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
      unsubscribe?.();
      resizeObs?.disconnect();
      c2d = null;
      ctx = null;
    },
  };
}
