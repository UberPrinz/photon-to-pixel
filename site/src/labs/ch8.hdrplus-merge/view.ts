import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import type { PixelBuffer } from '@ptp/lab-contract/pixel';
import { display } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { HdrPlusParams, HdrPlusReadouts } from './manifest';

// Deterministic PRNG for realistic burst shot + read noise
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** Generate N-frame underexposed night-street burst (RGB linear) with handheld micro-shift + optional moving car/pedestrian. */
function synthesizeBurst(w: number, h: number, frames: number, motion: boolean): {
  buffers: PixelBuffer[];
  refPreview: Float32Array;
} {
  const buffers: PixelBuffer[] = [];
  let refPreview = new Float32Array(w * h * 3);

  for (let f = 0; f < frames; f += 1) {
    const rng = makeRng(9101 + f * 7919);
    const shiftX = f === 0 ? 0 : Math.round((rng() - 0.5) * 4);
    const shiftY = f === 0 ? 0 : Math.round((rng() - 0.5) * 4);
    const rgb = new Float32Array(w * h * 3);

    for (let y = 0; y < h; y += 1) {
      const sy = (y - shiftY) / h;
      for (let x = 0; x < w; x += 1) {
        const sx = (x - shiftX) / w;
        // Night cityscape gradient + warm lit window grid + bright streetlamp (underexposed to save highlights)
        let r = 0.045 + 0.03 * (1 - sy);
        let g = 0.055 + 0.035 * (1 - sy);
        let b = 0.095 + 0.05 * (1 - sy);

        // Building silhouettes & warm windows
        const bldgTop = sx < 0.32 ? 0.28 : sx < 0.65 ? 0.20 : 0.34;
        if (sy > bldgTop && sy < 0.78) {
          r = 0.05;
          g = 0.055;
          b = 0.072;
          const wx = (sx * 24) % 1;
          const wy = (sy * 14) % 1;
          if (wx > 0.25 && wx < 0.75 && wy > 0.25 && wy < 0.72 && ((Math.floor(sx * 24) + Math.floor(sy * 14)) % 3 !== 0)) {
            r = 0.72;
            g = 0.52;
            b = 0.24;
          }
        }
        // Bright streetlamp orb
        const lampD = Math.hypot((sx - 0.78) * 1.33, sy - 0.24);
        const lamp = Math.exp(-lampD * lampD * 95) * 0.92;
        r += lamp;
        g += lamp * 0.92;
        b += lamp * 0.75;

        // Wet street reflection bottom
        if (sy >= 0.78) {
          r = 0.045 + 0.05 * Math.sin(sx * 45) ** 2;
          g = 0.055 + 0.05 * Math.sin(sx * 45) ** 2;
          b = 0.085 + 0.07 * Math.sin(sx * 45) ** 2;
        }

        // Moving luminous vehicle across bottom lane (placed squarely in the merged right half so Wiener deghosting is unmistakably visible!)
        const carX = motion ? 0.56 + f * 0.045 : 0.64;
        if (Math.abs(sx - carX) < 0.09 && sy > 0.66 && sy < 0.82) {
          r = 0.85;
          g = 0.22;
          b = 0.16;
          if (Math.abs(sx - (carX + 0.06)) < 0.02 && Math.abs(sy - 0.74) < 0.03) {
            r = 0.98;
            g = 0.92;
            b = 0.68;
          }
        }

        // Realistic heavy underexposed shadow noise (Gaussian + Poisson approx)
        const n1 = (rng() + rng() + rng() - 1.5) * 0.11;
        const n2 = (rng() + rng() + rng() - 1.5) * 0.11;
        const n3 = (rng() + rng() + rng() - 1.5) * 0.12;
        const idx = (y * w + x) * 3;
        rgb[idx] = Math.max(0, Math.min(1, r + n1));
        rgb[idx + 1] = Math.max(0, Math.min(1, g + n2));
        rgb[idx + 2] = Math.max(0, Math.min(1, b + n3));
      }
    }
    if (f === 0) refPreview = rgb.slice();
    buffers.push({ key: `frame-${f}`, buffer: rgb.buffer, w, h, format: 'rgbf32' });
  }
  return { buffers, refPreview };
}

function rgbFloatToCanvas(data: Float32Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx2 = c.getContext('2d');
  if (!ctx2) return c;
  const img = ctx2.createImageData(w, h);
  for (let i = 0; i < w * h; i += 1) {
    // Lift underexposed shadows gently (sRGB OETF) so noise reduction is unmistakably visible
    const r = display.srgbOetf(Math.min(1, Math.max(0, data[i * 3]! * 1.35)));
    const g = display.srgbOetf(Math.min(1, Math.max(0, data[i * 3 + 1]! * 1.35)));
    const b = display.srgbOetf(Math.min(1, Math.max(0, data[i * 3 + 2]! * 1.35)));
    img.data[i * 4] = Math.round(r * 255);
    img.data[i * 4 + 1] = Math.round(g * 255);
    img.data[i * 4 + 2] = Math.round(b * 255);
    img.data[i * 4 + 3] = 255;
  }
  ctx2.putImageData(img, 0, 0);
  return c;
}

export function createView(): LabView<HdrPlusParams, HdrPlusReadouts, I18nKey> {
  let ctx: LabContext<HdrPlusParams, HdrPlusReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let mergedCanvas: HTMLCanvasElement | null = null;
  let refCanvas: HTMLCanvasElement | null = null;
  let lastAssetKey = '';
  const registeredAssets = new Set<string>();
  let lastMs = 0;
  let seq = 0;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let unsubWorker: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  // P3 LOCKED SPEC: full = 256x192 -> 512x384, lite = 192x144 -> 384x288, mode = 'y' (Y-channel 16x16 2D FFT cached!)
  const burstDims = () => (ctx?.tier === 'lite' ? { w: 192, h: 144 } : { w: 256, h: 192 });

  const ensureBurstAndDispatch = () => {
    if (!ctx?.pixel) return;
    const p = ctx.store.get();
    const { w, h } = burstDims();
    const frames = Math.max(1, Math.round(p.frames));
    const assetKey = `hdrplus:${w}x${h}:n${frames}:m${p.motion ? 1 : 0}`;

    if (!registeredAssets.has(assetKey)) {
      const { buffers, refPreview } = synthesizeBurst(w, h, frames, p.motion);
      refCanvas = rgbFloatToCanvas(refPreview, w, h);
      ctx.pixel.registerAsset(assetKey, buffers);
      registeredAssets.add(assetKey);
    }
    lastAssetKey = assetKey;

    // Submit with assetKey ONLY -> Worker reuses cached 16x16 2D FFT spectra when dragging c or sigma!
    seq += 1;
    ctx.pixel.submit({
      labId: 'ch8.hdrplus-merge',
      op: 'hdrplus.merge',
      seq,
      scale: 'full',
      assetKey,
      params: {
        mode: 'y',
        searchRadius_px: 4,
        subpixel: true,
        c: p.wienerC,
        sigma: p.sigma,
        noiseSlope: 0.002,
        outputScale: 2,
      },
    });
  };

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

    const isNarrow = W < 560;
    const imgW = isNarrow ? W - 24 : Math.floor(W * 0.58);
    const imgH = isNarrow ? Math.floor(H * 0.52) : H - 36;
    const imgX = 12;
    const imgY = 26;

    // Header
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    g.fillText(
      isEn
        ? `LEFT: SINGLE RAW · RIGHT: ${Math.round(p.frames)}-FRAME FFT WIENER (${lastMs > 0 ? `${lastMs.toFixed(0)} ms` : 'computing…'})`
        : `左: 单帧欠曝原图 · 右: ${Math.round(p.frames)} 帧 Y 通道 2D FFT 融合 (${lastMs > 0 ? `${lastMs.toFixed(0)} ms` : '计算中…'})`,
      imgX,
      18,
    );

    // Draw Left (single noisy reference frame) vs Right (Wiener FFT merged frame)
    if (refCanvas) {
      g.save();
      g.beginPath();
      g.rect(imgX, imgY, imgW * 0.46, imgH);
      g.clip();
      g.drawImage(refCanvas, imgX, imgY, imgW, imgH);
      g.restore();
    }
    const rightSrc = mergedCanvas ?? refCanvas;
    if (rightSrc) {
      g.save();
      g.beginPath();
      g.rect(imgX + imgW * 0.46, imgY, imgW * 0.54, imgH);
      g.clip();
      g.drawImage(rightSrc, imgX, imgY, imgW, imgH);
      g.restore();
    }
    g.strokeStyle = pal.amber;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(imgX + imgW * 0.46, imgY);
    g.lineTo(imgX + imgW * 0.46, imgY + imgH);
    g.stroke();
    g.strokeStyle = pal.axis;
    g.lineWidth = 1;
    g.strokeRect(imgX, imgY, imgW, imgH);

    // Right / Bottom Analytical Panel: Wiener Shrinkage Curve A_z(|D|/σ) + Moving Ghost Rejection Indicator
    const px0 = isNarrow ? 12 : imgX + imgW + 18;
    const py0 = isNarrow ? imgY + imgH + 22 : 28;
    const pw = isNarrow ? W - 24 : W - px0 - 14;
    const ph = isNarrow ? H - py0 - 16 : H - 42;

    if (pw > 100 && ph > 90) {
      g.fillStyle = pal.panel;
      g.fillRect(px0, py0, pw, ph);
      g.strokeStyle = pal.grid;
      g.strokeRect(px0, py0, pw, ph);

      g.fillStyle = pal.text;
      g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
      g.fillText(isEn ? 'WIENER SHRINKAGE A_z(|D|/σ)' : 'Wiener 频域去鬼影曲线 A_z(|D|/σ)', px0 + 10, py0 + 18);

      const gx = px0 + 32;
      const gy = py0 + 30;
      const gw = pw - 44;
      const gh = Math.max(54, ph - 82);

      // Axes & scientific ticks
      g.strokeStyle = pal.grid;
      g.lineWidth = 1;
      for (const yv of [0.25, 0.5, 0.75, 1.0]) {
        const yy = gy + gh * (1 - yv);
        g.beginPath();
        g.moveTo(gx, yy);
        g.lineTo(gx + gw, yy);
        g.stroke();
      }
      g.fillStyle = pal.muted;
      g.font = '9.5px ui-monospace, SFMono-Regular, monospace';
      g.fillText('1.0', px0 + 8, gy + 4);
      g.fillText('0.5', px0 + 8, gy + gh * 0.5 + 3);
      g.fillText('0.0', px0 + 8, gy + gh + 3);
      g.fillText('0σ', gx, gy + gh + 12);
      g.fillText('5σ', gx + gw * 0.47, gy + gh + 12);
      g.fillText('10σ', gx + gw - 18, gy + gh + 12);

      g.strokeStyle = pal.axis;
      g.beginPath();
      g.moveTo(gx, gy);
      g.lineTo(gx, gy + gh);
      g.lineTo(gx + gw, gy + gh);
      g.stroke();

      // Plot A_z(r) = r^2 / (r^2 + c) for r = |D|/sigma in [0, 10]
      g.strokeStyle = pal.cyan;
      g.lineWidth = 2.2;
      g.beginPath();
      for (let i = 0; i <= 80; i += 1) {
        const ratio = (i / 80) * 10;
        const az = display.wienerShrinkage(ratio * ratio, 1, p.wienerC);
        const cx = gx + (ratio / 10) * gw;
        const cy = gy + gh * (1 - az);
        if (i === 0) g.moveTo(cx, cy);
        else g.lineTo(cx, cy);
      }
      g.stroke();

      // Mark static noise zone (r=1, green) & moving car ghost zone (r=0.28/sigma, crimson)
      const azStatic = display.wienerShrinkage(1, 1, p.wienerC);
      g.fillStyle = pal.emerald;
      g.beginPath();
      g.arc(gx + (1 / 10) * gw, gy + gh * (1 - azStatic), 4.5, 0, Math.PI * 2);
      g.fill();

      const motionRatio = Math.min(10, 0.28 / Math.max(0.005, p.sigma));
      const azMotion = display.wienerShrinkage(motionRatio * motionRatio, 1, p.wienerC);
      g.fillStyle = pal.crimson;
      g.beginPath();
      g.arc(gx + (motionRatio / 10) * gw, gy + gh * (1 - azMotion), 4.5, 0, Math.PI * 2);
      g.fill();

      g.font = '10px ui-monospace, SFMono-Regular, monospace';
      g.fillStyle = pal.emerald;
      g.fillText(
        isEn ? `Static noise: ${((1 - azStatic) * 100).toFixed(0)}% merged` : `静态噪点区: ${((1 - azStatic) * 100).toFixed(0)}% 参与平均`,
        px0 + 10,
        py0 + ph - 22,
      );
      g.fillStyle = pal.crimson;
      g.fillText(
        isEn ? `Motion target: ${(azMotion * 100).toFixed(0)}% fallback to ref` : `运动目标区: ${(azMotion * 100).toFixed(0)}% 自动退回参考帧`,
        px0 + 10,
        py0 + ph - 8,
      );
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

      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch8.hdrplus-merge' || res.op !== 'hdrplus.merge') return;
          const out = res.outputs[0];
          if (out) {
            const f32 = new Float32Array(out.buffer);
            mergedCanvas = rgbFloatToCanvas(f32, out.w, out.h);
            lastMs = res.ms;
            dirty = true;
            ctx?.requestFrame();
          }
        });
      }

      unsubscribe = ctx.store.subscribe(() => {
        ensureBurstAndDispatch();
        dirty = true;
        ctx?.requestFrame();
      });
      ensureBurstAndDispatch();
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
      unsubWorker?.();
      resizeObs?.disconnect();
      if (lastAssetKey) ctx?.pixel?.dispose('ch8.hdrplus-merge');
      registeredAssets.clear();
      mergedCanvas = null;
      refCanvas = null;
      c2d = null;
      ctx = null;
    },
  };
}
