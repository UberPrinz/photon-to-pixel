import { checkRaster, clamp, mapRgb } from '../isp/bayer.ts';
import type { Rgb } from '../isp/bayer.ts';

export function quantizeDisplay(value: number, bits: 8 | 10, noise = 0): number {
  const max = 2 ** bits - 1;
  return Math.round(clamp(value * max + noise, 0, max)) / max;
}

/** Seeded void-and-cluster threshold mask with toroidal boundaries. */
export function blueNoiseMask(size_px = 32, seed = 1): Float64Array {
  if (!Number.isInteger(size_px) || size_px < 2 || size_px > 64) throw new RangeError('BLUE_NOISE_SIZE');
  const count = size_px * size_px;
  const pattern = new Uint8Array(count);
  const density = new Float64Array(count);
  const rank = new Float64Array(count);
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const permutation = Array.from({ length: count }, (_, i) => i);
  const taps: { dx: number; dy: number; value: number }[] = [];
  for (let y = 0; y < size_px; y++) {
    for (let x = 0; x < size_px; x++) {
      const dx = Math.min(x, size_px - x), dy = Math.min(y, size_px - y);
      if (dx * dx + dy * dy <= 25) taps.push({ dx: x, dy: y, value: Math.exp(-(dx * dx + dy * dy) / 4.5) });
    }
  }
  const place = (i: number, on: boolean) => {
    pattern[i] = Number(on);
    const x = i % size_px, y = Math.floor(i / size_px);
    const sign = on ? 1 : -1;
    for (const tap of taps) {
      const j = ((y + tap.dy) % size_px) * size_px + (x + tap.dx) % size_px;
      density[j] = density[j]! + sign * tap.value;
    }
  };
  const mostCrowded = (on: boolean) => {
    let best = -Infinity;
    let index = 0;
    for (const i of permutation) {
      if (Boolean(pattern[i]) !== on) continue;
      const score = on ? density[i]! : -density[i]!;
      if (score > best + 1e-12) {
        best = score;
        index = i;
      }
    }
    return index;
  };
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [permutation[i], permutation[j]] = [permutation[j]!, permutation[i]!];
  }
  const seedCount = Math.max(1, Math.floor(count / 10));
  for (const i of permutation.slice(0, seedCount)) place(i, true);
  for (let iteration = 0; iteration < 4 * count; iteration++) {
    const cluster = mostCrowded(true);
    place(cluster, false);
    const gap = mostCrowded(false);
    place(gap, true);
    if (gap === cluster) break;
  }

  const initialPattern = pattern.slice();
  const initialDensity = density.slice();
  for (let i = seedCount - 1; i >= 0; i--) {
    const cluster = mostCrowded(true);
    rank[cluster] = (i + 0.5) / count - 0.5;
    place(cluster, false);
  }
  pattern.set(initialPattern);
  density.set(initialDensity);
  for (let i = seedCount; i < count; i++) {
    const gap = mostCrowded(false);
    rank[gap] = (i + 0.5) / count - 0.5;
    place(gap, true);
  }
  return rank;
}

export function ditherDisplay(
  samples: ArrayLike<number>, w_px: number, h_px: number, bits: 8 | 10, mask?: Float64Array,
): Float64Array {
  checkRaster(samples, w_px, h_px);
  const size = mask ? Math.sqrt(mask.length) : 1;
  if (!Number.isInteger(size) || size < 1) throw new RangeError('DITHER_MASK_SHAPE');
  return Float64Array.from(samples, (value, i) => {
    const j = (Math.floor(i / w_px) % size) * size + (i % w_px) % size;
    return quantizeDisplay(value, bits, mask?.[j] ?? 0);
  });
}

export function lcdEmission_nits(transmission: Rgb, backlight_nits: number, leakage = 1 / 1000): Rgb {
  return mapRgb(transmission, value => Math.max(0, backlight_nits) * (clamp(leakage) + (1 - clamp(leakage)) * clamp(value)));
}

export function pwmGate(time_s: number, frequency_Hz: number, duty: number): number {
  if (!(frequency_Hz > 0)) throw new RangeError('PWM_FREQUENCY');
  const cycles = time_s * frequency_Hz;
  return Number(cycles - Math.floor(cycles) < clamp(duty));
}

export function oledEmission_nits(drive: Rgb, peak_nits: number, duty: number, instantaneousGate?: number): Rgb {
  return mapRgb(drive, value => clamp(value) * Math.max(0, peak_nits) * clamp(instantaneousGate ?? duty));
}

export function nativeContrast(white_nits: number, black_nits: number): number {
  return white_nits / Math.max(0, black_nits);
}

export interface Subpixel {
  channel: 'r' | 'g' | 'b';
  x_px: number;
  y_px: number;
  halfWidth_px: number;
  halfHeight_px: number;
  shape: 'stripe' | 'diamond';
}

export function subpixelLayout(layout: 'rgb-stripe' | 'pentile-diamond', x_px: number, y_px: number): Subpixel[] {
  if (layout === 'rgb-stripe') {
    return (['r', 'g', 'b'] as const).map((channel, i) => ({ channel,
      x_px: x_px + (i + 0.5) / 3, y_px: y_px + 0.5, halfWidth_px: 0.14, halfHeight_px: 0.44, shape: 'stripe' }));
  }
  return [
    { channel: 'g', x_px: x_px + 0.5, y_px: y_px + 0.25, halfWidth_px: 0.22, halfHeight_px: 0.21, shape: 'diamond' },
    { channel: (x_px + y_px) & 1 ? 'b' : 'r', x_px: x_px + 0.5, y_px: y_px + 0.73,
      halfWidth_px: 0.44, halfHeight_px: 0.26, shape: 'diamond' },
  ];
}
