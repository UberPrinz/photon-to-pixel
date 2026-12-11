import { clamp, mapRgb } from './bayer.ts';
import type { Rgb } from './bayer.ts';

export interface Lut3d {
  size: number;
  /** Interleaved RGB, red coordinate varying fastest. */
  data: Float64Array;
}

export const DEFAULT_LUT3D_SIZE = 33;

/** Maps [0, 1] onto the centers of the first and last texels for hardware filtering. */
export function lut3dTextureTransform(size: number): { scale: number; offset: number } {
  if (!Number.isInteger(size) || size < 2) throw new RangeError('LUT_SIZE');
  return { scale: (size - 1) / size, offset: 0.5 / size };
}

export function createLut3d(size: number, grade: (rgb: Rgb) => Rgb): Lut3d {
  lut3dTextureTransform(size);
  const data = new Float64Array(size ** 3 * 3);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        data.set(grade([r / (size - 1), g / (size - 1), b / (size - 1)]), 3 * (r + size * (g + size * b)));
      }
    }
  }
  return { size, data };
}

export function tetrahedralInterpolation(corners: readonly Rgb[], fractions: Rgb): Rgb {
  // The six permutations of the axes give the six tetrahedra around 000–111.
  const [a, b, c] = ([0, 1, 2] as const).slice().sort((i, j) => fractions[j] - fractions[i]) as [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2];
  const p = corners[0]!;
  const q = corners[1 << a]!;
  const r = corners[(1 << a) | (1 << b)]!;
  const s = corners[7]!;
  return mapRgb(p, (value, ch) =>
    value + fractions[a] * (q[ch] - value) + fractions[b] * (r[ch] - q[ch]) + fractions[c] * (s[ch] - r[ch]));
}

export function sampleLut3d(lut: Lut3d, rgb: Rgb, method: 'trilinear' | 'tetrahedral'): Rgb {
  const { size, data } = lut;
  if (!Number.isInteger(size) || size < 2 || data.length !== 3 * size ** 3) throw new RangeError('LUT_SHAPE');
  const grid = mapRgb(rgb, value => clamp(value) * (size - 1));
  const lo = mapRgb(grid, value => Math.min(size - 2, Math.floor(value)));
  const f = mapRgb(grid, (value, i) => value - lo[i]);
  const corners = Array.from({ length: 8 }, (_, mask): Rgb => {
    const r = lo[0] + (mask & 1);
    const g = lo[1] + ((mask >> 1) & 1);
    const b = lo[2] + ((mask >> 2) & 1);
    const i = 3 * (r + size * (g + size * b));
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  });
  if (method === 'tetrahedral') return tetrahedralInterpolation(corners, f);
  const weights = corners.map((_, i) =>
    (i & 1 ? f[0] : 1 - f[0]) * (i & 2 ? f[1] : 1 - f[1]) * (i & 4 ? f[2] : 1 - f[2]));
  return mapRgb([0, 0, 0], (_, c) => corners.reduce((sum, value, i) => sum + value[c] * weights[i]!, 0));
}

export type TeachingLook = 'warm-film' | 'teal-orange' | 'contrast-mono';

export function teachingLut(look: TeachingLook, size = DEFAULT_LUT3D_SIZE): Lut3d {
  return createLut3d(size, rgb => {
    const [r, g, b] = rgb;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const contrast = (value: number) => value ** 2 * (3 - 2 * value);
    if (look === 'contrast-mono') {
      const mono = contrast(luma);
      return [mono, mono, mono];
    }
    const amount = luma * (1 - luma);
    if (look === 'warm-film') {
      return [clamp(r + 0.22 * amount), clamp(g + 0.05 * amount), clamp(b - 0.16 * amount)];
    }
    const shift = amount * (2 * luma - 1);
    return [clamp(r + 0.65 * shift), clamp(g - 0.20 * shift), clamp(b - 0.55 * shift)];
  });
}
