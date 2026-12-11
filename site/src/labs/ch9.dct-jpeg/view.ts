import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import type { ManagedLabStore } from '../../runtime/lab-store';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { BENCHMARK_BLOCK_8X8, BENCHMARK_DCT, type DctJpegParams, type DctJpegReadouts } from './manifest';

const IMG_SIZE = 256;

// Synthesize rich 256x256 RGB test image (smooth gradient sky + crisp architectural lines + serif letterforms -> reveals both blocking & ringing!)
function buildJpegTestImage(): Uint8Array {
  const rgb = new Uint8Array(IMG_SIZE * IMG_SIZE * 3);
  for (let y = 0; y < IMG_SIZE; y += 1) {
    for (let x = 0; x < IMG_SIZE; x += 1) {
      const u = x / IMG_SIZE;
      const v = y / IMG_SIZE;
      let r = 24 + 175 * (1 - v);
      let g = 42 + 150 * (1 - v);
      let b = 96 + 135 * (1 - v);

      const d = Math.hypot(u - 0.30, v - 0.32);
      const sun = Math.exp(-d * d * 24) * 180;
      r += sun;
      g += sun * 0.82;
      b += sun * 0.45;

      const roofY = 0.52 + 0.16 * Math.abs(u - 0.68);
      if (v > roofY && u > 0.42 && u < 0.94) {
        r = 32;
        g = 36;
        b = 46;
        if ((x % 18 > 4 && x % 18 < 13) && (y % 22 > 5 && y % 22 < 15) && v > roofY + 0.08) {
          r = 245;
          g = 212;
          b = 128;
        }
      }
      if (u > 0.56 && u < 0.92 && v > 0.12 && v < 0.34) {
        r = 242;
        g = 240;
        b = 232;
        const stripe = ((x - 144) % 10 < 3 && y > 40 && y < 74) || (y >= 54 && y <= 57 && x > 148 && x < 230);
        if (stripe) {
          r = 18;
          g = 22;
          b = 28;
        }
      }

      const idx = (y * IMG_SIZE + x) * 3;
      rgb[idx] = Math.max(0, Math.min(255, Math.round(r)));
      rgb[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgb[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }
  return rgb;
}

export function createView(): LabView<DctJpegParams, DctJpegReadouts, I18nKey> {
  let ctx: LabContext<DctJpegParams, DctJpegReadouts, I18nKey> | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let reconCanvas: HTMLCanvasElement | null = null;
  let workerStats: { psnr_dB: number; zeros: number; blocks: number; blocking_DN: number } | null = null;
  const sourceRgb = buildJpegTestImage();
  // User-toggled 64 DCT basis mask overrides synced into ManagedLabStore extraState so reset/preset always clears it
  let manualMask: Uint8Array | null = null;
  let focusRow = 0;
  let focusCol = 0;
  let canvasFocused = false;
  let liveRegion: HTMLElement | null = null;
  let theme: ThemeMode = 'dark';
  let basisGridRect = { x: 0, y: 0, size: 0 };
  let seq = 0;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let unsubReset: (() => void) | null = null;
  let unsubWorker: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;
  let inputCleanup: (() => void) | null = null;

  // Precompute all 64 8x8 DCT basis patterns for instant crisp rendering
  const basisPatterns = Array.from({ length: 64 }, (_, k) => display.jpegBasis(k >> 3, k & 7));

  const getManagedStore = () =>
    ctx?.store as ManagedLabStore<DctJpegParams, DctJpegReadouts> | undefined;

  const persistMaskToStore = (mask: Uint8Array | null) => {
    manualMask = mask;
    const ms = getManagedStore();
    if (ms && typeof ms.setExtra === 'function') {
      ms.setExtra('manualMask', mask ? Array.from(mask) : undefined);
    }
    if (ctx) {
      ctx.root.dataset.dctManualActive = mask ? 'true' : 'false';
      ctx.root.dataset.dctMaskBits = mask ? Array.from(mask).join('') : '';
    }
  };

  const restoreMaskFromStore = () => {
    const ms = getManagedStore();
    if (!ms || typeof ms.getExtra !== 'function') return;
    const saved = ms.getExtra('manualMask');
    if (Array.isArray(saved) && saved.length === 64) {
      const arr = new Uint8Array(64);
      for (let i = 0; i < 64; i += 1) arr[i] = saved[i] ? 1 : 0;
      manualMask = arr;
      if (ctx) {
        ctx.root.dataset.dctManualActive = 'true';
        ctx.root.dataset.dctMaskBits = Array.from(arr).join('');
      }
    } else {
      manualMask = null;
      if (ctx) {
        ctx.root.dataset.dctManualActive = 'false';
        ctx.root.dataset.dctMaskBits = '';
      }
    }
  };

  const announceCell = (row: number, col: number, toggled: boolean) => {
    if (!ctx) return;
    const idx = row * 8 + col;
    const mask = getActiveMask(ctx.store.get().keepCoeffs);
    const on = mask[idx] === 1;
    ctx.root.dataset.dctFocusCell = `${row},${col}`;
    if (liveRegion) {
      liveRegion.textContent = ctx.locale === 'en'
        ? `DCT basis (${row}, ${col}) ${toggled ? (on ? 'enabled' : 'disabled') : (on ? 'active' : 'inactive')}`
        : `DCT 基函数 (${row}, ${col}) ${toggled ? (on ? '已点亮' : '已关闭') : (on ? '已启用' : '未启用')}`;
    }
  };

  const toggleBasisAt = (row: number, col: number) => {
    if (!ctx) return;
    focusRow = Math.max(0, Math.min(7, row));
    focusCol = Math.max(0, Math.min(7, col));
    const idx = focusRow * 8 + focusCol;
    const cur = getActiveMask(ctx.store.get().keepCoeffs).slice();
    cur[idx] = cur[idx] ? 0 : 1;
    persistMaskToStore(cur);
    announceCell(focusRow, focusCol, true);
    dirty = true;
    ctx.requestFrame();
  };

  const dispatchWorker = () => {
    if (!ctx?.pixel) return;
    const p = ctx.store.get();
    seq += 1;
    ctx.pixel.submit({
      labId: 'ch9.dct-jpeg',
      op: 'jpeg.image',
      seq,
      scale: 'full',
      assetKey: 'jpeg:256',
      params: {
        quality: Math.max(1, Math.min(100, Math.round(p.quality))),
        sampling: p.sampling,
      },
    });
  };

  const getActiveMask = (keepCoeffs: number): Uint8Array => {
    if (manualMask) return manualMask;
    const mask = new Uint8Array(64);
    for (let z = 0; z < Math.min(64, Math.max(1, Math.round(keepCoeffs))); z += 1) {
      mask[display.JPEG_ZIGZAG[z]!] = 1;
    }
    return mask;
  };

  const draw = () => {
    if (!ctx || !c2d) return;
    theme = ctx.theme;
    const p = ctx.store.get();
    const pal = getPlotPalette(theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const isNarrow = W < 620;
    const leftW = isNarrow ? W - 24 : Math.floor(W * 0.48);
    const imgSide = Math.min(leftW, isNarrow ? Math.floor(H * 0.44) : H - 48);
    const imgX = 12;
    const imgY = 28;

    // Left: Full 256x256 Worker-Reconstructed JPEG Image (Annex K)
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    const psnrTxt = workerStats ? ` · PSNR ${workerStats.psnr_dB.toFixed(1)} dB` : '';
    g.fillText(
      isEn
        ? `256² JPEG ANNEX K (Q=${Math.round(p.quality)}, ${p.sampling})${psnrTxt}`
        : `256² 整图 JPEG Annex K (Q=${Math.round(p.quality)}, ${p.sampling})${psnrTxt}`,
      imgX,
      19,
    );

    if (reconCanvas) {
      g.drawImage(reconCanvas, imgX, imgY, imgSide, imgSide);
    } else {
      g.fillStyle = pal.panel;
      g.fillRect(imgX, imgY, imgSide, imgSide);
    }
    if (p.showGrid) {
      g.strokeStyle = 'rgba(245, 166, 35, 0.28)';
      g.lineWidth = 0.75;
      const step = imgSide / 32;
      for (let i = 1; i < 32; i += 1) {
        const pos = i * step;
        g.beginPath();
        g.moveTo(imgX + pos, imgY);
        g.lineTo(imgX + pos, imgY + imgSide);
        g.moveTo(imgX, imgY + pos);
        g.lineTo(imgX + imgSide, imgY + pos);
        g.stroke();
      }
    }
    g.strokeStyle = pal.axis;
    g.lineWidth = 1;
    g.strokeRect(imgX, imgY, imgSide, imgSide);

    // Right: Interactive 8x8 DCT 64-Basis Tile Selector (Pointer + Full Keyboard Grid!) + Reconstructed 8x8 Block
    const rx0 = isNarrow ? 12 : imgX + imgSide + 20;
    const ry0 = isNarrow ? imgY + imgSide + 26 : 28;
    const rw = isNarrow ? W - 24 : W - rx0 - 14;
    const rh = isNarrow ? H - ry0 - 12 : H - 44;

    if (rw > 140 && rh > 100) {
      g.fillStyle = pal.text;
      g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
      g.fillText(
        isEn ? '64 DCT BASIS (CLICK OR ARROWS + SPACE)' : '64 个 DCT 余弦基（点击或方向键+空格点亮）',
        rx0,
        ry0 - 9,
      );

      const gridSize = Math.min(Math.floor(rw * 0.62), rh - 18);
      const tileSize = Math.floor(gridSize / 8);
      const actualGrid = tileSize * 8;
      basisGridRect = { x: rx0, y: ry0, size: actualGrid };

      const q = Math.max(1, Math.min(100, Math.round(p.quality)));
      const table = display.jpegQuantizationTable(q, false);
      const quant = display.quantizeDct(BENCHMARK_DCT, table);
      const activeMask = getActiveMask(p.keepCoeffs);

      for (let u = 0; u < 8; u += 1) {
        for (let v = 0; v < 8; v += 1) {
          const idx = u * 8 + v;
          const tx = rx0 + v * tileSize;
          const ty = ry0 + u * tileSize;
          const on = activeMask[idx] === 1 && quant[idx] !== 0;
          const basis = basisPatterns[idx]!;
          const sub = Math.max(1, tileSize / 8);

          for (let by = 0; by < 8; by += 1) {
            for (let bx = 0; bx < 8; bx += 1) {
              const val = basis[by * 8 + bx]!;
              const lum = Math.max(0, Math.min(255, Math.round((0.5 + val * 1.9) * 255)));
              g.fillStyle = on
                ? `rgb(${lum},${Math.round(lum * 0.94)},${Math.round(lum * 0.82)})`
                : `rgba(${lum},${lum},${lum},0.16)`;
              g.fillRect(tx + bx * sub, ty + by * sub, sub + 0.4, sub + 0.4);
            }
          }
          g.strokeStyle = on ? pal.amber : pal.grid;
          g.lineWidth = on ? 1.2 : 0.6;
          g.strokeRect(tx + 0.5, ty + 0.5, tileSize - 1, tileSize - 1);

          // High-contrast keyboard focus ring (>= 3:1) on active cell
          if (canvasFocused && u === focusRow && v === focusCol) {
            g.strokeStyle = pal.cyan;
            g.lineWidth = 2.4;
            g.strokeRect(tx + 1.5, ty + 1.5, tileSize - 3, tileSize - 3);
          }
        }
      }

      const filtered = new Float64Array(64);
      let activeCount = 0;
      let manualSelectedCount = 0;
      for (let i = 0; i < 64; i += 1) {
        if (activeMask[i] === 1) manualSelectedCount += 1;
        if (activeMask[i] === 1 && quant[i] !== 0) {
          filtered[i] = quant[i]! * table[i]!;
          activeCount += 1;
        }
      }
      ctx.root.dataset.dctActiveCount = String(activeCount);
      ctx.root.dataset.dctSelectedCount = String(manualSelectedCount);

      const recon8 = display.jpegIdct(filtered);
      const bx0 = rx0 + actualGrid + 14;
      const bSize = Math.min(rw - actualGrid - 18, Math.floor((rh - 34) / 2));
      if (bSize >= 44) {
        const draw8x8 = (arr: Float64Array, ox: number, oy: number, label: string) => {
          const s = bSize / 8;
          g.fillStyle = pal.muted;
          g.font = '600 9.5px ui-monospace, SFMono-Regular, monospace';
          g.fillText(label, ox, oy - 4);
          for (let i = 0; i < 64; i += 1) {
            const v = Math.max(0, Math.min(255, Math.round(arr[i]!)));
            g.fillStyle = `rgb(${v},${v},${v})`;
            g.fillRect(ox + (i & 7) * s, oy + (i >> 3) * s, s + 0.4, s + 0.4);
          }
          g.strokeStyle = pal.axis;
          g.lineWidth = 1;
          g.strokeRect(ox, oy, bSize, bSize);
        };
        draw8x8(BENCHMARK_BLOCK_8X8, bx0, ry0 + 12, isEn ? 'ORIG 8×8' : '原 8×8 块');
        draw8x8(recon8, bx0, ry0 + bSize + 30, isEn ? `IDCT (${activeCount}/64)` : `拼图 (${activeCount}/64)`);
      }
    }
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      restoreMaskFromStore();

      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) {
        c2d = createHiDpiCanvas2D(c2dCanvas);
        c2dCanvas.style.cursor = 'pointer';
        // Keyboard-accessible 8x8 basis selector (ARIA grid semantics + Arrow/Home/End/Space/Enter)
        c2dCanvas.tabIndex = 0;
        c2dCanvas.setAttribute('role', 'grid');
        c2dCanvas.setAttribute(
          'aria-label',
          ctx.locale === 'en'
            ? '64 DCT 8x8 basis functions grid; use Arrow keys to move and Space or Enter to toggle a basis tile'
            : '64 个 8×8 DCT 余弦基网格；使用方向键移动，按空格或回车切换基函数开关',
        );

        liveRegion = document.createElement('span');
        liveRegion.className = 'sr-only';
        liveRegion.setAttribute('aria-live', 'polite');
        c2dCanvas.parentElement?.appendChild(liveRegion);

        const onPointerDown = (ev: PointerEvent) => {
          const rect = c2dCanvas.getBoundingClientRect();
          const x = ev.clientX - rect.left;
          const y = ev.clientY - rect.top;
          const gr = basisGridRect;
          if (gr.size > 0 && x >= gr.x && x < gr.x + gr.size && y >= gr.y && y < gr.y + gr.size) {
            const col = Math.floor(((x - gr.x) / gr.size) * 8);
            const row = Math.floor(((y - gr.y) / gr.size) * 8);
            toggleBasisAt(row, col);
          }
        };

        const onFocus = () => {
          canvasFocused = true;
          announceCell(focusRow, focusCol, false);
          dirty = true;
          ctx?.requestFrame();
        };

        const onBlur = () => {
          canvasFocused = false;
          dirty = true;
          ctx?.requestFrame();
        };

        const onKeyDown = (ev: KeyboardEvent) => {
          let handled = true;
          if (ev.key === 'ArrowRight') {
            focusCol = (focusCol + 1) % 8;
            announceCell(focusRow, focusCol, false);
          } else if (ev.key === 'ArrowLeft') {
            focusCol = (focusCol + 7) % 8;
            announceCell(focusRow, focusCol, false);
          } else if (ev.key === 'ArrowDown') {
            focusRow = (focusRow + 1) % 8;
            announceCell(focusRow, focusCol, false);
          } else if (ev.key === 'ArrowUp') {
            focusRow = (focusRow + 7) % 8;
            announceCell(focusRow, focusCol, false);
          } else if (ev.key === 'Home') {
            focusRow = 0;
            focusCol = 0;
            announceCell(focusRow, focusCol, false);
          } else if (ev.key === 'End') {
            focusRow = 7;
            focusCol = 7;
            announceCell(focusRow, focusCol, false);
          } else if (ev.key === ' ' || ev.key === 'Enter') {
            toggleBasisAt(focusRow, focusCol);
          } else {
            handled = false;
          }
          if (handled) {
            ev.preventDefault();
            dirty = true;
            ctx?.requestFrame();
          }
        };

        c2dCanvas.addEventListener('pointerdown', onPointerDown);
        c2dCanvas.addEventListener('focus', onFocus);
        c2dCanvas.addEventListener('blur', onBlur);
        c2dCanvas.addEventListener('keydown', onKeyDown);
        inputCleanup = () => {
          c2dCanvas.removeEventListener('pointerdown', onPointerDown);
          c2dCanvas.removeEventListener('focus', onFocus);
          c2dCanvas.removeEventListener('blur', onBlur);
          c2dCanvas.removeEventListener('keydown', onKeyDown);
          liveRegion?.remove();
          liveRegion = null;
        };
      }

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
        ctx.pixel.registerAsset('jpeg:256', [
          { key: 'src', buffer: sourceRgb.buffer.slice(0) as ArrayBuffer, w: IMG_SIZE, h: IMG_SIZE, format: 'rgb8' },
        ]);
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch9.dct-jpeg' || res.op !== 'jpeg.image') return;
          const out = res.outputs[0];
          if (out) {
            const rgb = new Uint8ClampedArray(out.buffer);
            const tmp = document.createElement('canvas');
            tmp.width = out.w;
            tmp.height = out.h;
            const tctx = tmp.getContext('2d');
            if (tctx) {
              const img = tctx.createImageData(out.w, out.h);
              for (let i = 0; i < out.w * out.h; i += 1) {
                img.data[i * 4] = rgb[i * 3]!;
                img.data[i * 4 + 1] = rgb[i * 3 + 1]!;
                img.data[i * 4 + 2] = rgb[i * 3 + 2]!;
                img.data[i * 4 + 3] = 255;
              }
              tctx.putImageData(img, 0, 0);
              reconCanvas = tmp;
            }
            if (res.scalars) {
              workerStats = {
                psnr_dB: Number(res.scalars.psnr_dB ?? 32),
                zeros: Number(res.scalars.zeros ?? 0),
                blocks: Number(res.scalars.blocks ?? 1024),
                blocking_DN: Number(res.scalars.blocking_DN ?? 0),
              };
            }
            dirty = true;
            ctx?.requestFrame();
          }
        });
      }

      const ms = getManagedStore();
      if (ms && typeof ms.onResetOrPreset === 'function') {
        unsubReset = ms.onResetOrPreset(() => {
          persistMaskToStore(null);
          dirty = true;
          ctx?.requestFrame();
        });
      }

      unsubscribe = ctx.store.subscribe((_p, _r, changed) => {
        if (changed.includes('keepCoeffs')) persistMaskToStore(null);
        if (changed.includes('quality') || changed.includes('sampling')) {
          dispatchWorker();
        }
        dirty = true;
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
      inputCleanup?.();
      unsubReset?.();
      unsubscribe?.();
      unsubWorker?.();
      resizeObs?.disconnect();
      ctx?.pixel?.dispose('ch9.dct-jpeg');
      reconCanvas = null;
      c2d = null;
      ctx = null;
    },
  };
}
