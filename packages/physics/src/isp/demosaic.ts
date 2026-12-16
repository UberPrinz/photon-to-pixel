import { bayerChannel, checkRaster, reflect } from './bayer.ts';
import type { Rgb } from './bayer.ts';
import { fft2dMagnitude } from './fft2d.ts';

export type DemosaicMethod = 'nearest' | 'bilinear' | 'malvar' | 'hamilton-adams';

/** Integer numerators over 16 (exactly equivalent to the paper's kernels over 8). */
export const MALVAR_KERNELS_16 = [
  [0, 0, -2, 0, 0, 0, 0, 4, 0, 0, -2, 4, 8, 4, -2, 0, 0, 4, 0, 0, 0, 0, -2, 0, 0],
  [0, 0, 1, 0, 0, 0, -2, 0, -2, 0, -2, 8, 10, 8, -2, 0, -2, 0, -2, 0, 0, 0, 1, 0, 0],
  [0, 0, -2, 0, 0, 0, -2, 8, -2, 0, 1, 0, 10, 0, 1, 0, -2, 8, -2, 0, 0, 0, -2, 0, 0],
  [0, 0, -3, 0, 0, 0, 4, 0, 4, 0, -3, 0, 12, 0, -3, 0, 4, 0, 4, 0, 0, 0, -3, 0, 0],
] as const;

export function malvarSample(patch: ArrayLike<number>, kernel: 0 | 1 | 2 | 3): number {
  return MALVAR_KERNELS_16[kernel].reduce<number>((sum, weight, i) => sum + weight * patch[i]!, 0) / 16;
}

const malvarRgb = (patch: ArrayLike<number>, phase: 0 | 1 | 2 | 3): Rgb => {
  const center = patch[12]!;
  switch (phase) {
    case 0: return [center, malvarSample(patch, 0), malvarSample(patch, 3)];
    case 1: return [malvarSample(patch, 1), center, malvarSample(patch, 2)];
    case 2: return [malvarSample(patch, 2), center, malvarSample(patch, 1)];
    case 3: return [malvarSample(patch, 3), malvarSample(patch, 0), center];
  }
};

export function demosaic(raw: ArrayLike<number>, w_px: number, h_px: number, method: DemosaicMethod): Float64Array {
  checkRaster(raw, w_px, h_px);
  const index = (x: number, y: number) => reflect(y, h_px) * w_px + reflect(x, w_px);
  const at = (x: number, y: number) => raw[index(x, y)]!;
  const output = new Float64Array(raw.length * 3);
  const patch = new Float64Array(25);
  const green = method === 'hamilton-adams' ? new Float64Array(raw.length) : undefined;

  if (green) {
    for (let i = 0; i < raw.length; i++) {
      const x = i % w_px;
      const y = Math.floor(i / w_px);
      const c = raw[i]!;
      if ((x ^ y) & 1) {
        green[i] = c;
        continue;
      }
      const horizontalCurve = 2 * c - at(x - 2, y) - at(x + 2, y);
      const verticalCurve = 2 * c - at(x, y - 2) - at(x, y + 2);
      const left = at(x - 1, y);
      const right = at(x + 1, y);
      const up = at(x, y - 1);
      const down = at(x, y + 1);
      green[i] = chooseDirection(
        Math.abs(left - right) + Math.abs(horizontalCurve), Math.abs(up - down) + Math.abs(verticalCurve),
        (left + right) / 2 + horizontalCurve / 4, (up + down) / 2 + verticalCurve / 4,
      );
    }
  }

  for (let i = 0; i < raw.length; i++) {
    const x = i % w_px;
    const y = Math.floor(i / w_px);
    const phase = bayerChannel(x, y);
    const c = raw[i]!;
    if (method === 'malvar') {
      for (let j = 0; j < 25; j++) patch[j] = at(x + j % 5 - 2, y + Math.floor(j / 5) - 2);
      output.set(malvarRgb(patch, phase), i * 3);
      continue;
    }

    const sample = (dx: number, dy: number) => {
      const j = index(x + dx, y + dy);
      return raw[j]! - (green?.[j] ?? 0);
    };
    const nearest = method === 'nearest';
    const h = nearest ? sample(1, 0) : (sample(-1, 0) + sample(1, 0)) / 2;
    const v = nearest ? sample(0, 1) : (sample(0, -1) + sample(0, 1)) / 2;
    const g = green?.[i] ?? (nearest ? h : (h + v) / 2);
    if (phase === 1 || phase === 2) {
      const base = green?.[i] ?? 0;
      output.set(phase === 1 ? [base + h, c, base + v] : [base + v, c, base + h], i * 3);
      continue;
    }
    let opposite = sample(1, 1);
    if (!nearest) {
      const a = (sample(-1, -1) + sample(1, 1)) / 2;
      const b = (sample(1, -1) + sample(-1, 1)) / 2;
      if (green) {
        const gradient = (ax: number, bx: number) =>
          Math.abs(at(x + ax, y - 1) - at(x + bx, y + 1))
          + Math.abs(2 * g - green[index(x + ax, y - 1)]! - green[index(x + bx, y + 1)]!);
        opposite = g + chooseDirection(gradient(-1, 1), gradient(1, -1), a, b);
      } else {
        opposite = (a + b) / 2;
      }
    }
    output.set(phase === 0 ? [c, g, opposite] : [opposite, g, c], i * 3);
  }
  return output;
}

function chooseDirection(gradientA: number, gradientB: number, a: number, b: number): number {
  if (gradientA < gradientB) return a;
  if (gradientB < gradientA) return b;
  return (a + b) / 2;
}

export function demosaicSpectrum(raw: ArrayLike<number>, w_px: number, h_px: number, method: DemosaicMethod,
  channel: 'red' | 'green' | 'blue' | 'luma' = 'luma',
) {
  const rgb = demosaic(raw, w_px, h_px, method);
  const signal = new Float64Array(w_px * h_px);
  for (let i = 0; i < signal.length; i++) {
    const j = 3 * i;
    signal[i] = channel === 'luma' ? 0.2126 * rgb[j]! + 0.7152 * rgb[j + 1]! + 0.0722 * rgb[j + 2]!
      : rgb[j + (channel === 'red' ? 0 : channel === 'green' ? 1 : 2)]!;
  }
  return fft2dMagnitude(signal, w_px, h_px);
}
