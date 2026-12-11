import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { camera } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { FORMAT_SPECS, type MeteringParams, type MeteringReadouts } from './manifest';

function linearToSrgbByte(lin: number): number {
  const c = Math.max(0, Math.min(1, lin));
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

export function createView(): LabView<MeteringParams, MeteringReadouts, I18nKey> {
  let ctx: LabContext<MeteringParams, MeteringReadouts, I18nKey> | null = null;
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
    const r = ctx.store.readouts();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const compact = W < 540;
    const midX = compact ? W : Math.round(W * 0.5);
    const leftW = compact ? W : midX;
    const panelH = compact ? Math.round(H * 0.5) : H;

    // --- PANEL A: ISO 2720 REFLECTED METER ("WHITE ADD, BLACK SUBTRACT") ---
    const pad = 16;
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'ISO 2720 REFLECTED METER (K=12.5 · 12.5% ANCHOR)' : 'ISO 2720 反射测光仪（K=12.5 · 白加黑减）',
      pad,
      20,
    );

    const rho = p.reflectance_pct / 100;
    // Camera auto-meter forces scene reflectance -> 0.125 linear; applying evComp multiplies linear output by 2^evComp
    const renderedLinear = 0.125 * 2 ** p.evComp;
    const trueSrgb = linearToSrgbByte(rho);
    const meterSrgb = linearToSrgbByte(renderedLinear);
    const clipped = renderedLinear > 1.0;

    // Side-by-side swatches: Real World Scene vs Camera Photo Output
    const swY = 34;
    const swH = Math.max(66, Math.min(110, panelH * 0.34));
    const swGap = 12;
    const swW = Math.max(60, (leftW - pad * 2 - swGap) * 0.5);

    // Real scene swatch
    g.fillStyle = `rgb(${trueSrgb},${trueSrgb},${trueSrgb})`;
    g.fillRect(pad, swY, swW, swH);
    g.strokeStyle = pal.axis;
    g.lineWidth = 1.2;
    g.strokeRect(pad, swY, swW, swH);
    const labelColTrue = trueSrgb > 140 ? '#191816' : '#f4f6f9';
    g.fillStyle = labelColTrue;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(isEn ? 'TRUE SCENE' : '真实被摄场景', pad + 8, swY + 18);
    g.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(`ρ = ${p.reflectance_pct}%`, pad + 8, swY + 34);
    g.fillText(
      p.reflectance_pct >= 65
        ? (isEn ? 'Bright Snow' : '高亮雪地')
        : p.reflectance_pct <= 8
          ? (isEn ? 'Black Coal' : '暗黑煤堆')
          : (isEn ? 'Mid-Tone' : '中性灰阶'),
      pad + 8,
      swY + swH - 10,
    );

    // Metered camera photo swatch
    const mx = pad + swW + swGap;
    g.fillStyle = `rgb(${meterSrgb},${meterSrgb},${meterSrgb})`;
    g.fillRect(mx, swY, swW, swH);
    g.strokeStyle = clipped ? pal.crimson : pal.amber;
    g.lineWidth = 1.6;
    g.strokeRect(mx, swY, swW, swH);
    const labelColOut = meterSrgb > 140 ? '#191816' : '#f4f6f9';
    g.fillStyle = labelColOut;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(isEn ? 'CAMERA OUTPUT' : '相机实拍成片', mx + 8, swY + 18);
    g.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(`EV ${p.evComp >= 0 ? '+' : ''}${p.evComp.toFixed(2)}`, mx + 8, swY + 34);
    g.fillText(
      clipped
        ? (isEn ? 'CLIPPED (>100%)' : '高光过曝削顶!')
        : `sRGB ${meterSrgb}/255`,
      mx + 8,
      swY + swH - 10,
    );

    // Zone / EV scale strip showing Meter Anchor (12.5%), Kodak 18%, True Target, and Current Output
    const barY = swY + swH + 26;
    const barW = leftW - pad * 2;
    const barH = 22;
    const zones = 9;
    for (let z = 0; z < zones; z++) {
      const lin = Math.min(1, 0.125 * 2 ** (z - 4));
      const b = linearToSrgbByte(lin);
      g.fillStyle = `rgb(${b},${b},${b})`;
      g.fillRect(pad + (z / zones) * barW, barY, barW / zones + 0.5, barH);
    }
    g.strokeStyle = pal.axis;
    g.lineWidth = 1;
    g.strokeRect(pad, barY, barW, barH);

    // Markers on the zone bar (-4 EV to +4 EV around 12.5% center)
    const xOfEv = (ev: number) => pad + Math.max(0, Math.min(1, (ev + 4.5) / 9)) * barW;
    const trueEv = camera.meterCompensation_EV(rho, 0.125);
    const curEv = p.evComp;

    // 12.5% anchor dashed line
    const xAnchor = xOfEv(0);
    g.strokeStyle = pal.muted;
    g.setLineDash([2, 2]);
    g.beginPath();
    g.moveTo(xAnchor, barY - 6);
    g.lineTo(xAnchor, barY + barH + 6);
    g.stroke();
    g.setLineDash([]);

    // True reflectance target marker (cyan triangle)
    const xTrue = xOfEv(trueEv);
    g.fillStyle = pal.cyan;
    g.beginPath();
    g.moveTo(xTrue, barY - 2);
    g.lineTo(xTrue - 5, barY - 10);
    g.lineTo(xTrue + 5, barY - 10);
    g.closePath();
    g.fill();

    // Camera output marker (amber triangle below)
    const xCur = xOfEv(curEv);
    g.fillStyle = pal.amber;
    g.beginPath();
    g.moveTo(xCur, barY + barH + 2);
    g.lineTo(xCur - 5, barY + barH + 10);
    g.lineTo(xCur + 5, barY + barH + 10);
    g.closePath();
    g.fill();

    // Status line below zone bar
    const errEv = p.evComp - trueEv;
    g.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillStyle = Math.abs(errEv) < 0.35 ? pal.emerald : pal.amber;
    g.textAlign = 'left';
    g.fillText(
      Math.abs(errEv) < 0.35
        ? (isEn ? '✓ Tone accurate (matches real scene)' : '✓ 曝光还原准确（与真实亮度一致）')
        : (isEn
            ? `Tone error: ${errEv >= 0 ? '+' : ''}${errEv.toFixed(2)} EV (need ${trueEv >= 0 ? '+' : ''}${trueEv.toFixed(1)} EV)`
            : `影调偏差 ${errEv >= 0 ? '+' : ''}${errEv.toFixed(2)} EV（建议补偿 ${trueEv >= 0 ? '+' : ''}${trueEv.toFixed(1)} EV）`),
      pad,
      barY + barH + 28,
    );

    // ISO 12232 headroom note + live output luminance histogram curve in lower-left region
    const isoInfo = camera.isoExposure_lx_s(100, 100);
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      isEn
        ? `ISO 12232: S_sat=78/H, SOS=10/H -> +${isoInfo.headroom_EV.toFixed(2)} EV headroom`
        : `ISO 12232：S_sat=78/H vs SOS=10/H → +${isoInfo.headroom_EV.toFixed(2)} EV 高光余量`,
      pad,
      barY + barH + 45,
    );

    const histY = barY + barH + 58;
    const histH = Math.max(0, panelH - histY - 18);
    if (histH >= 52) {
      g.strokeStyle = pal.grid;
      g.strokeRect(pad, histY, barW, histH);
      const peakX = pad + (meterSrgb / 255) * barW;
      g.beginPath();
      g.moveTo(pad, histY + histH);
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const x = pad + u * barW;
        const spread = 0.085;
        const val = Math.exp(-((u - meterSrgb / 255) ** 2) / (2 * spread * spread));
        const y = histY + histH - val * (histH - 12);
        g.lineTo(x, y);
      }
      g.lineTo(pad + barW, histY + histH);
      g.closePath();
      g.fillStyle = clipped
        ? (theme === 'light' ? 'rgba(190, 18, 60, 0.25)' : 'rgba(251, 113, 133, 0.28)')
        : (theme === 'light' ? 'rgba(168, 82, 0, 0.22)' : 'rgba(245, 166, 35, 0.24)');
      g.fill();
      g.strokeStyle = clipped ? pal.crimson : pal.amber;
      g.lineWidth = 1.6;
      g.stroke();

      g.fillStyle = pal.muted;
      g.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.textAlign = 'left';
      g.fillText(isEn ? '0 (Shadow)' : '0 暗部', pad + 4, histY + 12);
      g.textAlign = 'right';
      g.fillText(isEn ? '255 (Clip)' : '255 过曝', pad + barW - 4, histY + 12);
      g.textAlign = 'left';
      if (peakX > pad + 20 && peakX < pad + barW - 20) {
        g.strokeStyle = pal.text;
        g.lineWidth = 1;
        g.setLineDash([2, 2]);
        g.beginPath();
        g.moveTo(peakX, histY + 4);
        g.lineTo(peakX, histY + histH);
        g.stroke();
        g.setLineDash([]);
      }
    }

    // --- PANEL B: FORMAT EQUIVALENCE & TOTAL PHOTON FLUX BALANCE ---
    const bx0 = compact ? 0 : midX;
    const by0 = compact ? panelH : 0;
    const bw = compact ? W : W - midX;
    const bh = compact ? H - panelH : H;

    if (!compact) {
      g.strokeStyle = pal.grid;
      g.beginPath();
      g.moveTo(midX, 12);
      g.lineTo(midX, H - 12);
      g.stroke();
    } else {
      g.strokeStyle = pal.grid;
      g.beginPath();
      g.moveTo(12, by0);
      g.lineTo(W - 12, by0);
      g.stroke();
    }

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'FORMAT EQUIVALENCE · ILLUMINANCE vs TOTAL FLUX' : '画幅等效天平：单位照度 E vs 整幅总光子 Φ',
      bx0 + pad,
      by0 + 20,
    );

    // Proportional sensor rectangles (FF reference outline + selected format filled)
    const spec = FORMAT_SPECS[p.format];
    const eq = camera.formatEquivalent(50 / spec.crop, p.fNumber, 100, spec.crop);
    const scale = Math.min((bw - pad * 2) * 0.44 / 36, (bh - 108) * 0.56 / 24);
    const ffW = 36 * scale;
    const ffH = 24 * scale;
    const sx = bx0 + pad + 4;
    const sy = by0 + 36;

    // FF dashed reference frame
    g.strokeStyle = pal.muted;
    g.setLineDash([4, 3]);
    g.lineWidth = 1.2;
    g.strokeRect(sx, sy, ffW, ffH);
    g.setLineDash([]);

    // Active sensor rectangle centered inside FF frame
    const curW = spec.w_mm * scale;
    const curH = spec.h_mm * scale;
    const cx = sx + (ffW - curW) * 0.5;
    const cy = sy + (ffH - curH) * 0.5;
    g.fillStyle = theme === 'light' ? 'rgba(3, 105, 161, 0.22)' : 'rgba(56, 189, 248, 0.24)';
    g.fillRect(cx, cy, curW, curH);
    g.strokeStyle = pal.cyan;
    g.lineWidth = 1.8;
    g.strokeRect(cx, cy, curW, curH);

    // Label below sensor area graphic
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(`${spec.w_mm}×${spec.h_mm} mm (${spec.area_mm2.toFixed(0)} mm²)`, sx, sy + ffH + 15);
    g.fillStyle = pal.cyan;
    g.fillText(
      isEn
        ? `FF Equiv: ${eq.focalLength_mm.toFixed(0)}mm f/${eq.N.toFixed(1)} ISO ${Math.round(eq.iso)}`
        : `等效全幅：${eq.focalLength_mm.toFixed(0)}mm f/${eq.N.toFixed(1)} ISO ${Math.round(eq.iso)}`,
      sx,
      sy + ffH + 30,
    );

    // Right side of Panel B: Two horizontal physical meters comparing Per-µm² Illuminance vs Total Sensor Flux
    const meterX = sx + ffW + 18;
    const meterW = Math.max(70, bx0 + bw - pad - meterX);
    const illumRatio = (2.8 / p.fNumber) ** 2; // vs f/2.8
    const fluxRatio = r.totalFluxPct / 100;

    const drawBar = (y: number, title: string, ratio: number, color: string, valText: string) => {
      g.fillStyle = pal.text;
      g.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.fillText(title, meterX, y);
      const trackY = y + 6;
      const trackH = 14;
      g.fillStyle = pal.panel;
      g.fillRect(meterX, trackY, meterW, trackH);
      g.strokeStyle = pal.grid;
      g.strokeRect(meterX, trackY, meterW, trackH);

      // 100% FF f/2.8 anchor tick at 50% of bar width
      const anchorX = meterX + meterW * 0.5;
      const fillFrac = Math.min(1, ratio * 0.5);
      g.fillStyle = color;
      g.fillRect(meterX, trackY, fillFrac * meterW, trackH);

      g.strokeStyle = pal.text;
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(anchorX, trackY - 2);
      g.lineTo(anchorX, trackY + trackH + 2);
      g.stroke();

      g.fillStyle = pal.muted;
      g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.fillText(valText, meterX, trackY + trackH + 13);
    };

    drawBar(
      by0 + 44,
      isEn ? 'PER-PIXEL ILLUMINANCE E' : '单位面积照度 E (∝ 1/N²)',
      illumRatio,
      pal.amber,
      `${(illumRatio * 100).toFixed(0)}% (vs f/2.8)`,
    );
    drawBar(
      by0 + 102,
      isEn ? 'TOTAL SENSOR PHOTONS Φ' : '整幅总光通量 Φ (E × A)',
      fluxRatio,
      Math.abs(fluxRatio - 1) < 0.08 ? pal.emerald : pal.cyan,
      `${r.totalFluxPct.toFixed(0)}% (vs FF f/2.8)`,
    );

    // Cross-Format Equivalence Comparison Table in lower-right space (FF / APS-C / M4/3 / Phone for same 50mm f/2.8 FOV & total light)
    const tblY = sy + ffH + 54;
    if (by0 + bh - tblY >= 92) {
      const tblW = bw - pad * 2;
      g.fillStyle = pal.panel;
      g.fillRect(bx0 + pad, tblY, tblW, 84);
      g.strokeStyle = pal.grid;
      g.strokeRect(bx0 + pad, tblY, tblW, 84);

      const rows: Array<{ id: keyof typeof FORMAT_SPECS; label: string }> = [
        { id: 'ff', label: isEn ? 'Full-Frame' : '全画幅 1×' },
        { id: 'apsc', label: 'APS-C 1.5×' },
        { id: 'm43', label: 'M4/3 2.0×' },
        { id: 'phone', label: isEn ? '1/1.3" Phone' : '1/1.3" 手机' },
      ];
      g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      rows.forEach((row, idx) => {
        const sp = FORMAT_SPECS[row.id];
        const eqF = 50 / sp.crop;
        const eqN = 2.8 / sp.crop;
        const ry = tblY + 17 + idx * 18;
        const isCur = row.id === p.format;
        g.fillStyle = isCur ? pal.amber : pal.muted;
        g.textAlign = 'left';
        g.fillText(`${isCur ? '▸ ' : '  '}${row.label}`, bx0 + pad + 6, ry);
        g.textAlign = 'right';
        g.fillStyle = isCur ? pal.text : pal.muted;
        g.fillText(`${eqF.toFixed(1)}mm  f/${eqN.toFixed(1)}  →  100% Φ`, bx0 + pad + tblW - 8, ry);
      });
      g.textAlign = 'left';
    }

    // Bottom physical punchline
    g.fillStyle = Math.abs(fluxRatio - 1) < 0.08 ? pal.emerald : pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      Math.abs(fluxRatio - 1) < 0.08
        ? (isEn ? '⚖ Total photons & shot-noise SNR matched!' : '⚖ 整幅总光子数与散粒噪声信噪比精确打平！')
        : (isEn ? 'Vertical line = FF f/2.8 baseline (100%)' : '竖标 = 全画幅 f/2.8 基准线（100%）'),
      bx0 + pad,
      by0 + bh - 12,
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
