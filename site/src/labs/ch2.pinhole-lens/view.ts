import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { setSvgTranslate } from '../../runtime/iso-live';
import type { IsoCameraProjection } from '../../runtime/iso-gl-layer';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { PinholeParams, PinholeReadouts } from './manifest';

export function createView(): LabView<PinholeParams, PinholeReadouts, I18nKey> {
  let ctx: LabContext<PinholeParams, PinholeReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let projection: IsoCameraProjection | null = null;
  let screenParts: Element[] = [];
  let opticLit: Element | null = null;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const syncAnatomy = () => {
    if (!ctx || !projection) return;
    const p = ctx.store.get();
    // Slide focal screen carriage proportionally to focal_mm (-16..+14 world units along rail X)
    const dx = ((p.focal_mm - 50) / 50) * 16;
    for (const el of screenParts) {
      setSvgTranslate(el, dx, 0, 0, projection);
    }
    if (opticLit) {
      opticLit.setAttribute('opacity', p.mode === 'lens' ? '1' : '0.45');
    }
  };

  const drawPlot = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 42;
    const padR = 16;
    const padT = 32;
    const padB = 34;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(80, H - padT - padB);

    // Header
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      p.mode === 'lens'
        ? (isEn ? 'LENS CONVERGENCE: +12.6 EV (6,300× LIGHT)' : '透镜会聚：比最佳小孔亮 +12.6 档 (6300×)')
        : (isEn ? 'GEOMETRIC vs DIFFRACTION BLUR (µm)' : '几何模糊 vs 衍射模糊拔河曲线 (µm)'),
      14,
      20,
    );

    // Horizontal grid lines (0..1600 µm)
    const maxUm = 1600;
    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const val = (maxUm * (4 - i)) / 4;
      const y = padT + (ph * i) / 4;
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(padL + pw, y);
      g.stroke();
      g.fillText(`${val.toFixed(0)}`, padL - 6, y + 3);
    }

    const dMin = 0.08;
    const dMax = 2.0;
    const xOfD = (d: number) => padL + ((Math.log(d) - Math.log(dMin)) / (Math.log(dMax) - Math.log(dMin))) * pw;
    const yOfUm = (um: number) => padT + ph - Math.min(1, um / maxUm) * ph;

    // Curve 1: Geometric blur (linear in d)
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const d = Math.exp(Math.log(dMin) + (i / 80) * (Math.log(dMax) - Math.log(dMin)));
      const b = optics.pinholeBlur_mm(d, p.focal_mm, p.wavelength_nm);
      const x = xOfD(d);
      const y = yOfUm(b.geometric_mm * 1000);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.amber;
    g.lineWidth = 1.8;
    g.stroke();

    // Curve 2: Diffraction blur (1/d)
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const d = Math.exp(Math.log(dMin) + (i / 80) * (Math.log(dMax) - Math.log(dMin)));
      const b = optics.pinholeBlur_mm(d, p.focal_mm, p.wavelength_nm);
      const x = xOfD(d);
      const y = yOfUm(b.diffraction_mm * 1000);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.cyan;
    g.lineWidth = 1.8;
    g.stroke();

    // Curve 3: Combined RSS blur (emerald)
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const d = Math.exp(Math.log(dMin) + (i / 80) * (Math.log(dMax) - Math.log(dMin)));
      const b = optics.pinholeBlur_mm(d, p.focal_mm, p.wavelength_nm);
      const total = Math.hypot(b.geometric_mm, b.diffraction_mm) * 1000;
      const x = xOfD(d);
      const y = yOfUm(total);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.emerald;
    g.lineWidth = 2.2;
    g.stroke();

    // Rayleigh optimal vertical line
    const dOpt = optics.rayleighPinholeDiameter_mm(p.focal_mm, p.wavelength_nm);
    const optX = xOfD(Math.min(dMax, Math.max(dMin, dOpt)));
    g.save();
    g.setLineDash([3, 3]);
    g.strokeStyle = pal.emerald;
    g.beginPath();
    g.moveTo(optX, padT);
    g.lineTo(optX, padT + ph);
    g.stroke();
    g.restore();

    // Current state marker + visual PSF dot preview
    const curX = xOfD(p.diameter_mm);
    const curBlur = optics.pinholeBlur_mm(p.diameter_mm, p.focal_mm, p.wavelength_nm);
    const curTot = p.mode === 'lens'
      ? 2 * optics.airyRadius_um(p.wavelength_nm, 2.0)
      : Math.hypot(curBlur.geometric_mm, curBlur.diffraction_mm) * 1000;
    const curY = yOfUm(curTot);

    g.fillStyle = p.mode === 'lens' ? pal.emerald : pal.text;
    g.beginPath();
    g.arc(p.mode === 'lens' ? optX : curX, curY, 4.5, 0, Math.PI * 2);
    g.fill();

    // Inset spot blur preview circle (top right)
    const spotR = Math.max(2, Math.min(26, (curTot / 1400) * 26));
    const sx = padL + pw - 34;
    const sy = padT + 34;
    g.fillStyle = pal.panel;
    g.fillRect(sx - 30, sy - 30, 60, 60);
    g.strokeStyle = pal.axis;
    g.strokeRect(sx - 30, sy - 30, 60, 60);
    const grad = g.createRadialGradient(sx, sy, 0, sx, sy, spotR);
    grad.addColorStop(0, p.mode === 'lens' ? pal.emerald : pal.amber);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(sx, sy, spotR, 0, Math.PI * 2);
    g.fill();

    // X-axis ticks
    g.fillStyle = pal.muted;
    g.textAlign = 'center';
    for (const d of [0.1, 0.32, 0.8, 2.0]) {
      g.fillText(`${d} mm`, xOfD(d), padT + ph + 16);
    }
    g.textAlign = 'left';
    g.fillStyle = pal.amber;
    g.fillText(isEn ? 'Geo' : '几何', padL + 6, padT + 14);
    g.fillStyle = pal.cyan;
    g.fillText(isEn ? 'Diff' : '衍射', padL + 44, padT + 14);
    g.fillStyle = pal.emerald;
    g.fillText(isEn ? 'Total' : '总模糊', padL + 84, padT + 14);

    dirty = false;
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      const isoPane = ctx.root.querySelector<HTMLElement>('[data-iso-projection]');
      if (isoPane?.dataset.isoProjection) {
        projection = JSON.parse(isoPane.dataset.isoProjection) as IsoCameraProjection;
      }
      screenParts = Array.from(ctx.root.querySelectorAll('[data-part^="screen."]'));
      opticLit = ctx.root.querySelector('[data-part="aperture.optic.lit"]');

      const canvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (canvas) {
        c2d = createHiDpiCanvas2D(canvas, 2);
        const syncSize = () => {
          const r = canvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            c2d?.resize(r.width, r.height, 2);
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
    },
    render(_frame: LabFrame) {
      syncAnatomy();
      drawPlot();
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
