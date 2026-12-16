import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { setSvgTranslate } from '../../runtime/iso-live';
import type { IsoCameraProjection } from '../../runtime/iso-gl-layer';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import {
  CURTAIN_OFFSET_MM,
  FLASH_PULSE_MS,
  TRANSIT_MS,
  type ShutterParams,
  type ShutterReadouts,
} from './manifest';

export function createView(): LabView<ShutterParams, ShutterReadouts, I18nKey> {
  let ctx: LabContext<ShutterParams, ShutterReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let projection: IsoCameraProjection | null = null;
  let frontParts: SVGElement[] = [];
  let rearParts: SVGElement[] = [];
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const syncAnatomy = () => {
    if (!ctx || !projection) return;
    const p = ctx.store.get();
    const H = REFERENCE_SHOT.sensorHeight_mm;
    const totalTime = TRANSIT_MS + p.exposure_ms;
    const tMs = p.replayPhase * totalTime;
    const open = camera.curtainOpening_mm(tMs, H, TRANSIT_MS, p.exposure_ms);

    // Map [0..24 mm] curtain travel onto the isometric optical gate [-16..+16] world-Y travel
    const frontShift = p.shutterMode === 'leaf' ? 14 : ((open.openTo_mm / H) - 0.5) * 24;
    const rearShift = p.shutterMode === 'leaf' ? -14 : ((open.openFrom_mm / H) - 0.5) * 24;

    for (const el of frontParts) {
      setSvgTranslate(el, 0, frontShift, 0, projection);
      // In EFCS mode, front curtain is replaced by electronic silicon reset (ghost mechanical front blades)
      el.style.opacity = p.shutterMode === 'efcs' ? '0.28' : '1';
    }
    for (const el of rearParts) {
      setSvgTranslate(el, 0, rearShift, 0, projection);
      el.style.opacity = '1';
    }
  };

  const drawDiagram = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: Hpx } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';
    const sensorH = REFERENCE_SHOT.sensorHeight_mm;

    g.clearRect(0, 0, W, Hpx);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, Hpx);

    const padL = 18;
    const padR = 16;
    const pw = Math.max(80, W - padL - padR);

    // --- TOP HALF: 24 MM SENSOR SLIT TRAVEL & FLASH COVERAGE ---
    const topY = 26;
    const topH = Math.max(70, Math.round(Hpx * 0.39));
    const totalTime = TRANSIT_MS + p.exposure_ms;
    const tNow = p.replayPhase * totalTime;
    const open = camera.curtainOpening_mm(tNow, sensorH, TRANSIT_MS, p.exposure_ms);
    const fp = camera.focalPlaneShutter(sensorH, TRANSIT_MS, p.exposure_ms, FLASH_PULSE_MS);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    const invShutter = Math.round(1000 / p.exposure_ms);
    g.fillText(
      isEn
        ? `24 mm FRAME SLIT @ 1/${invShutter}s (${p.exposure_ms.toFixed(2)} ms)`
        : `24 mm 画幅狭缝扫描 @ 1/${invShutter} s（${p.exposure_ms.toFixed(2)} ms）`,
      padL,
      17,
    );

    // Left 54%: Live 24mm frame slit & flash shadow preview
    const frameW = Math.round(pw * 0.52);
    const fx = padL;
    const fy = topY;
    const fh = topH;

    // Unexposed shutter curtain background
    g.fillStyle = pal.panel;
    g.fillRect(fx, fy, frameW, fh);

    const yFrom = fy + (open.openFrom_mm / sensorH) * fh;
    const yTo = fy + (open.openTo_mm / sensorH) * fh;

    // Flash illumination coverage over the 24 mm frame
    if (p.flashMode === 'single') {
      if (p.shutterMode === 'leaf' || fp.flashSync) {
        // Full uniform flash sync!
        g.fillStyle = theme === 'light' ? 'rgba(4, 120, 87, 0.22)' : 'rgba(52, 211, 153, 0.24)';
        g.fillRect(fx, fy, frameW, fh);
      } else {
        // Above X-Sync: single pulse only lights the narrow slit at flash firing instant (t = TRANSIT_MS * 0.5)
        const flashWin = camera.curtainOpening_mm(TRANSIT_MS * 0.55, sensorH, TRANSIT_MS, p.exposure_ms);
        const f0 = fy + (flashWin.openFrom_mm / sensorH) * fh;
        const f1 = fy + (flashWin.openTo_mm / sensorH) * fh;
        // Dark black curtain shadow bar everywhere else
        g.fillStyle = theme === 'light' ? 'rgba(25, 24, 22, 0.72)' : 'rgba(5, 8, 14, 0.84)';
        g.fillRect(fx, fy, frameW, fh);
        g.fillStyle = theme === 'light' ? 'rgba(190, 18, 60, 0.34)' : 'rgba(251, 113, 133, 0.42)';
        g.fillRect(fx, f0, frameW, Math.max(3, f1 - f0));
      }
    } else if (p.flashMode === 'hss') {
      // High-frequency 30 kHz HSS pulse stripes covering full height
      g.fillStyle = theme === 'light' ? 'rgba(168, 82, 0, 0.16)' : 'rgba(245, 166, 35, 0.20)';
      g.fillRect(fx, fy, frameW, fh);
      g.strokeStyle = pal.amber;
      g.lineWidth = 0.8;
      for (let i = 4; i < fh; i += 6) {
        g.beginPath();
        g.moveTo(fx + 2, fy + i);
        g.lineTo(fx + frameW - 2, fy + i);
        g.stroke();
      }
    }

    // Active instantaneous open slit highlight
    if (p.shutterMode === 'leaf') {
      const rMax = Math.min(frameW, fh) * 0.44;
      const openFrac = Math.sin(p.replayPhase * Math.PI);
      g.fillStyle = theme === 'light' ? 'rgba(3, 105, 161, 0.26)' : 'rgba(56, 189, 248, 0.28)';
      g.beginPath();
      g.arc(fx + frameW * 0.5, fy + fh * 0.5, Math.max(3, rMax * openFrac), 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = pal.cyan;
      g.lineWidth = 1.6;
      g.stroke();
    } else {
      g.fillStyle = theme === 'light' ? 'rgba(3, 105, 161, 0.24)' : 'rgba(56, 189, 248, 0.26)';
      g.fillRect(fx, yFrom, frameW, Math.max(2, yTo - yFrom));

      // Front curtain leading edge (cyan) & Rear curtain trailing edge (amber)
      g.strokeStyle = pal.cyan;
      g.lineWidth = 2.0;
      g.beginPath();
      g.moveTo(fx, yTo);
      g.lineTo(fx + frameW, yTo);
      g.stroke();

      g.strokeStyle = pal.amber;
      g.lineWidth = 2.0;
      g.beginPath();
      g.moveTo(fx, yFrom);
      g.lineTo(fx + frameW, yFrom);
      g.stroke();
    }

    g.strokeStyle = pal.axis;
    g.lineWidth = 1.1;
    g.strokeRect(fx, fy, frameW, fh);

    // Right 44%: Space-time (y vs t) curtain travel graph
    const gx = fx + frameW + 12;
    const gw = Math.max(60, pw - frameW - 12);
    g.strokeStyle = pal.grid;
    g.strokeRect(gx, fy, gw, fh);
    const xOfT = (t: number) => gx + (t / totalTime) * gw;
    const yOfMm = (mm: number) => fy + (mm / sensorH) * fh;

    // Shaded exposure parallelogram
    g.fillStyle = theme === 'light' ? 'rgba(3, 105, 161, 0.16)' : 'rgba(56, 189, 248, 0.16)';
    g.beginPath();
    g.moveTo(xOfT(0), yOfMm(0));
    g.lineTo(xOfT(p.exposure_ms), yOfMm(0));
    g.lineTo(xOfT(totalTime), yOfMm(sensorH));
    g.lineTo(xOfT(TRANSIT_MS), yOfMm(sensorH));
    g.closePath();
    g.fill();

    // Front curtain line
    g.strokeStyle = pal.cyan;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(xOfT(0), yOfMm(0));
    g.lineTo(xOfT(TRANSIT_MS), yOfMm(sensorH));
    g.stroke();

    // Rear curtain line
    g.strokeStyle = pal.amber;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(xOfT(p.exposure_ms), yOfMm(0));
    g.lineTo(xOfT(totalTime), yOfMm(sensorH));
    g.stroke();

    // Current time cursor
    const txCur = xOfT(tNow);
    g.strokeStyle = pal.crimson;
    g.lineWidth = 1.2;
    g.setLineDash([3, 2]);
    g.beginPath();
    g.moveTo(txCur, fy);
    g.lineTo(txCur, fy + fh);
    g.stroke();
    g.setLineDash([]);

    // Status tag cleanly below space-time graph (zero overlap with curtain trajectories!)
    g.fillStyle = fp.flashSync || p.shutterMode === 'leaf' || p.flashMode !== 'single' ? pal.emerald : pal.crimson;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      p.flashMode === 'single' && !fp.flashSync && p.shutterMode !== 'leaf'
        ? (isEn ? '✕ OVER X-SYNC: BLACK BAR' : '✕ 超 X-Sync：闪光黑边!')
        : p.flashMode === 'hss'
          ? (isEn ? '⚡ HSS 30kHz PULSE SYNC' : '⚡ HSS 高频脉动同步')
          : (isEn ? '✓ FULL-FRAME SYNC OK' : '✓ 全画幅全开安全同步'),
      gx,
      fy + fh + 14,
    );

    // --- BOTTOM HALF: EFCS FAST-APERTURE BOKEH CLIPPING SIMULATOR ---
    const botY = topY + topH + 38;
    const botH = Math.max(58, Hpx - botY - 14);
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      isEn
        ? `BOKEH DISC PROFILE (f/${p.fNumber.toFixed(1)}, z_shutter=${CURTAIN_OFFSET_MM} mm)`
        : `焦外散景光斑剖面（f/${p.fNumber.toFixed(1)}，帘距 z=${CURTAIN_OFFSET_MM} mm）`,
      padL,
      botY - 8,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, botY, pw, botH);

    // Draw out-of-focus bokeh disc evaluated at 0.5px resolution with real efcsRayTransmission()
    const discR = Math.max(18, Math.min(botH * 0.40, 34));
    const discCx = padL + discR + 24;
    const discCy = botY + botH * 0.5;
    const halfSlope = 0.5 / p.fNumber;

    // Ghost full circle outline
    g.strokeStyle = pal.muted;
    g.setLineDash([2, 2]);
    g.beginPath();
    g.arc(discCx, discCy, discR, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);

    // Fill horizontal slices shaded by exact efcsRayTransmission (0.5px step eliminates scanline striping)
    for (let dy = -discR; dy <= discR; dy += 0.5) {
      const normY = dy / discR; // -1..+1
      const halfChord = Math.sqrt(Math.max(0, 1 - normY * normY)) * discR;
      const slope = normY * halfSlope;
      const trans = p.shutterMode === 'efcs'
        ? Math.min(1, camera.efcsRayTransmission(fp.slitWidth_mm, CURTAIN_OFFSET_MM, slope))
        : 1.0;
      if (trans <= 0.02) continue;
      g.fillStyle = theme === 'light'
        ? `rgba(168, 82, 0, ${(trans * 0.72).toFixed(2)})`
        : `rgba(245, 166, 35, ${(trans * 0.85).toFixed(2)})`;
      g.fillRect(discCx - halfChord, discCy + dy, halfChord * 2, 1.0);
    }

    // Explanation notes right of bokeh disc
    const coneD = camera.efcsConeDiameter_mm(CURTAIN_OFFSET_MM, p.fNumber);
    const tx = discCx + discR + 20;
    g.fillStyle = pal.text;
    g.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      isEn ? `Ray Cone @ Curtain: D = ${coneD.toFixed(2)} mm` : `帘面光锥截面 D = ${coneD.toFixed(2)} mm`,
      tx,
      botY + 20,
    );
    g.fillStyle = pal.muted;
    g.fillText(
      isEn ? `Slit Width w_slit = ${fp.slitWidth_mm.toFixed(2)} mm` : `狭缝宽度 w_slit = ${fp.slitWidth_mm.toFixed(2)} mm`,
      tx,
      botY + 36,
    );
    g.fillStyle = p.shutterMode === 'efcs' && fp.slitWidth_mm < coneD * 1.4 ? pal.crimson : pal.emerald;
    g.fillText(
      p.shutterMode === 'efcs' && fp.slitWidth_mm < coneD * 1.4
        ? (isEn ? '⚠ EFCS slices bokeh cone edge!' : '⚠ 窄缝 < 光锥：EFCS 切掉散景上沿！')
        : (isEn ? '✓ Round unclipped bokeh disc' : '✓ 圆形焦外光斑完整无裁切'),
      tx,
      botY + 52,
    );
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      const isoPane = ctx.root.querySelector<HTMLElement>('[data-iso-projection]');
      if (isoPane?.dataset.isoProjection) {
        projection = JSON.parse(isoPane.dataset.isoProjection) as IsoCameraProjection;
      }
      frontParts = Array.from(ctx.root.querySelectorAll<SVGElement>('[data-part^="curtain.front."]'));
      rearParts = Array.from(ctx.root.querySelectorAll<SVGElement>('[data-part^="curtain.rear."]'));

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
      syncAnatomy();
      drawDiagram();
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
