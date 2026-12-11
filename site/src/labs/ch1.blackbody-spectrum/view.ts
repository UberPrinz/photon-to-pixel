import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette, wavelengthToSrgbCss, xyzToSrgbCss } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { illuminantSpectrum, materialReflectance, type BlackbodyParams, type BlackbodyReadouts } from './manifest';

export function createView(): LabView<BlackbodyParams, BlackbodyReadouts, I18nKey> {
  let ctx: LabContext<BlackbodyParams, BlackbodyReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let theme: ThemeMode = 'dark';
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

    const pad = 16;
    const splitX = Math.round(W * 0.61);

    // --- LEFT PANEL: Spectral Product (Illuminant x Reflectance = Reflected Light) ---
    const lx = pad + 26;
    const ly = pad + 22;
    const lw = Math.max(120, splitX - lx - 18);
    const lh = Math.max(90, H - ly - 52);

    // Subtle spectral rainbow strip along the x-axis (380-780 nm)
    const bandY = ly + lh + 6;
    const bandH = 8;
    for (let i = 0; i < 80; i++) {
      const nm = 380 + (i / 80) * 400;
      g.fillStyle = wavelengthToSrgbCss(nm);
      g.fillRect(lx + (i / 80) * lw, bandY, lw / 80 + 1, bandH);
    }

    // Grid lines
    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = ly + (lh * i) / 4;
      g.beginPath();
      g.moveTo(lx, y);
      g.lineTo(lx + lw, y);
      g.stroke();
    }

    // Evaluate spectra over 380..780 nm
    const steps = 100;
    const illVals: number[] = [];
    const refVals: number[] = [];
    const outVals: number[] = [];
    let maxIll = 1e-6;
    for (let i = 0; i <= steps; i++) {
      const nm = 380 + (i / steps) * 400;
      const ill = illuminantSpectrum(p.source, p.temperature_K, nm);
      const ref = materialReflectance(p.material, nm);
      illVals.push(ill);
      refVals.push(ref);
      outVals.push(ill * ref);
      if (ill > maxIll) maxIll = ill;
    }

    // Compute perceived illuminant & reflected colors via @ptp/physics CIE 1931 integration
    const illXyz = optics.spectrumToXyz((nm) => illuminantSpectrum(p.source, p.temperature_K, nm));
    const refXyz = optics.spectrumToXyz((nm) => illuminantSpectrum(p.source, p.temperature_K, nm) * materialReflectance(p.material, nm));
    const illCss = xyzToSrgbCss(illXyz, 1 / Math.max(0.01, illXyz[1]));
    const refCss = xyzToSrgbCss(refXyz, 1.15 / Math.max(0.01, illXyz[1]));

    // Fill reflected spectrum area with perceived reflected color
    g.beginPath();
    g.moveTo(lx, ly + lh);
    for (let i = 0; i <= steps; i++) {
      const x = lx + (i / steps) * lw;
      const y = ly + lh - Math.min(1, outVals[i]! / maxIll) * lh * 0.92;
      g.lineTo(x, y);
    }
    g.lineTo(lx + lw, ly + lh);
    g.closePath();
    g.fillStyle = refCss;
    g.globalAlpha = theme === 'light' ? 0.34 : 0.42;
    g.fill();
    g.globalAlpha = 1;

    // Curve 1: Illuminant SPD (Amber)
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = lx + (i / steps) * lw;
      const y = ly + lh - Math.min(1, illVals[i]! / maxIll) * lh * 0.92;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.amber;
    g.lineWidth = 2;
    g.stroke();

    // Curve 2: Object Reflectance R(λ) (Dashed Cyan)
    g.save();
    g.setLineDash([4, 3]);
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = lx + (i / steps) * lw;
      const y = ly + lh - Math.min(1, refVals[i]!) * lh * 0.92;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.cyan;
    g.lineWidth = 1.6;
    g.stroke();
    g.restore();

    // Curve 3: Entering-Lens Product Spectrum (Solid Emerald/Text)
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = lx + (i / steps) * lw;
      const y = ly + lh - Math.min(1, outVals[i]! / maxIll) * lh * 0.92;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.text;
    g.lineWidth = 2;
    g.stroke();

    // Wien Peak vertical marker if in [380, 780]
    const effT = p.source === 'd65' ? 6504 : p.temperature_K;
    const peakNm = optics.wienPeak_nm(effT);
    if (peakNm >= 380 && peakNm <= 780 && p.source === 'blackbody') {
      const px = lx + ((peakNm - 380) / 400) * lw;
      g.strokeStyle = pal.amber;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(px, ly);
      g.lineTo(px, ly + lh);
      g.stroke();
    }

    // Axis ticks & labels
    g.fillStyle = pal.muted;
    g.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    for (const nm of [400, 500, 600, 700, 780]) {
      const x = lx + ((nm - 380) / 400) * lw;
      g.fillText(`${nm}`, x, bandY + bandH + 14);
    }

    g.textAlign = 'left';
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(isEn ? 'E_ill(λ) × R_obj(λ) → L_lens(λ)' : '光源 E(λ) × 反射率 R(λ) → 入瞳光谱', lx, pad + 12);

    // Perceived color swatches (Illuminant glow + Object swatch)
    const swY = ly + 4;
    const swSize = 22;
    g.fillStyle = illCss;
    g.fillRect(lx + lw - swSize * 2 - 14, swY, swSize, swSize);
    g.strokeStyle = pal.axis;
    g.strokeRect(lx + lw - swSize * 2 - 14, swY, swSize, swSize);

    g.fillStyle = refCss;
    g.fillRect(lx + lw - swSize, swY, swSize, swSize);
    g.strokeRect(lx + lw - swSize, swY, swSize, swSize);

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText(isEn ? 'SRC' : '光源', lx + lw - swSize * 1.5 - 14, swY + swSize + 12);
    g.fillText(isEn ? 'OBJ' : '显色', lx + lw - swSize * 0.5, swY + swSize + 12);

    // --- RIGHT PANEL: Fresnel Polarized Reflectance (N-BK7 Glass) ---
    const rx = splitX + 18;
    const rw = Math.max(90, W - rx - pad - 8);
    const ry = ly;
    const rh = lh;
    const nGlass = data.OPTICAL_GLASS['N-BK7'].nd;
    const brewster = optics.brewsterAngle_deg(1.0, nGlass);

    // Panel divider
    g.strokeStyle = pal.grid;
    g.beginPath();
    g.moveTo(splitX, pad);
    g.lineTo(splitX, H - pad);
    g.stroke();

    for (let i = 0; i <= 4; i++) {
      const y = ry + (rh * i) / 4;
      g.beginPath();
      g.moveTo(rx, y);
      g.lineTo(rx + rw, y);
      g.stroke();
    }

    // Plot Rs and Rp across 0..88 deg
    const plotFresnel = (which: 'Rs' | 'Rp', color: string, dashed = false) => {
      g.save();
      if (dashed) g.setLineDash([4, 3]);
      g.beginPath();
      for (let i = 0; i <= 88; i++) {
        const fr = optics.fresnelDielectric(i, 1.0, nGlass);
        let val = fr[which];
        if (which === 'Rs' && p.polarizer) val *= 0.02;
        const x = rx + (i / 88) * rw;
        const y = ry + rh - Math.min(1, val) * rh * 0.94;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.stroke();
      g.restore();
    };

    plotFresnel('Rs', pal.crimson, p.polarizer);
    plotFresnel('Rp', pal.cyan, false);

    // Brewster angle vertical marker (56.6 deg)
    const bx = rx + (brewster / 88) * rw;
    g.strokeStyle = pal.emerald;
    g.lineWidth = 1.2;
    g.setLineDash([2, 2]);
    g.beginPath();
    g.moveTo(bx, ry);
    g.lineTo(bx, ry + rh);
    g.stroke();
    g.setLineDash([]);

    // Active angle cursor dot
    const curX = rx + (Math.min(88, p.angle_deg) / 88) * rw;
    const curFr = optics.fresnelDielectric(p.angle_deg, 1.0, nGlass);
    const curRsY = ry + rh - Math.min(1, p.polarizer ? curFr.Rs * 0.02 : curFr.Rs) * rh * 0.94;
    const curRpY = ry + rh - Math.min(1, curFr.Rp) * rh * 0.94;

    g.fillStyle = pal.crimson;
    g.beginPath();
    g.arc(curX, curRsY, 4, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = pal.cyan;
    g.beginPath();
    g.arc(curX, curRpY, 4, 0, Math.PI * 2);
    g.fill();

    g.textAlign = 'left';
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(isEn ? 'FRESNEL R(θᵢ) · N-BK7' : '菲涅尔反射 R(θᵢ) · 玻璃', rx, pad + 12);

    g.fillStyle = pal.emerald;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText(`θB=${brewster.toFixed(1)}°`, bx, ry + rh + 16);

    g.fillStyle = pal.crimson;
    g.textAlign = 'left';
    g.fillText(p.polarizer ? 'Rs (CPL)' : 'Rs', rx + 4, ry + 14);
    g.fillStyle = pal.cyan;
    g.fillText('Rp', rx + 4, ry + 28);

    dirty = false;
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      const canvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (canvas) {
        c2d = createHiDpiCanvas2D(canvas, 2);
        const syncSize = () => {
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            c2d?.resize(rect.width, rect.height, 2);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        if (typeof ResizeObserver !== 'undefined') {
          resizeObs = new ResizeObserver(syncSize);
          resizeObs.observe(canvas);
        }
        syncSize();
      }
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
      dirty = true;
      ctx.requestFrame();
    },
    render(_frame: LabFrame) {
      draw();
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
