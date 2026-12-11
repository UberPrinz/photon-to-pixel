import { clamp, mapRgb } from '../isp/bayer.ts';
import type { Rgb } from '../isp/bayer.ts';
import { multiplyMatrixVector } from '../isp/colorMatrix.ts';
import type { Matrix3 } from '../isp/colorMatrix.ts';

export const reinhard = (x: number): number => x / (1 + x);
export const reinhardWhite = (x: number, white = 4): number => x * (1 + x / white ** 2) / (1 + x);

function hableCurve(x: number): number {
  const a = 0.22, b = 0.30, c = 0.10, d = 0.20, e = 0.01, f = 0.30;
  return (x * (a * x + c * b) + d * e) / (x * (a * x + b) + d * f) - e / f;
}
export const hable = (x: number, exposure = 2, white = 11.2): number =>
  hableCurve(x * exposure) / hableCurve(white);

export const acesFilmic = (x: number): number =>
  clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14));

/** Minimal AgX matrices in row-major order. */
export const AGX_INSET: Matrix3 = [
  [0.842479062253094, 0.0784335999999992, 0.0792237451477643],
  [0.0423282422610123, 0.878468636469772, 0.0791661274605434],
  [0.0423756549057051, 0.0784336, 0.879142973793104],
];
export const AGX_OUTSET: Matrix3 = [
  [1.19687900512017, -0.0980208811401368, -0.0990297440797205],
  [-0.0528968517574562, 1.15190312990417, -0.0989611768448433],
  [-0.0529716355144438, -0.0980434501171241, 1.15107367264116],
];
export const AGX_MIN_EV = -12.47393;
export const AGX_MAX_EV = 4.026069;

export function agxEncoded(rgb: Rgb): Rgb {
  const sigmoid = (x: number) => {
    const t = (clamp(Math.log2(Math.max(x, 1e-10)), AGX_MIN_EV, AGX_MAX_EV) - AGX_MIN_EV)
      / (AGX_MAX_EV - AGX_MIN_EV);
    return (((((15.5 * t - 40.14) * t + 31.96) * t - 6.868) * t + 0.4298) * t + 0.1191) * t - 0.00232;
  };
  return mapRgb(multiplyMatrixVector(AGX_OUTSET, mapRgb(multiplyMatrixVector(AGX_INSET, rgb), sigmoid)),
    value => clamp(value));
}

export const agxTonemap = (rgb: Rgb): Rgb => mapRgb(agxEncoded(rgb), value => value ** 2.2);

export const srgbOetf = (linear: number): number =>
  linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
export const srgbEotf = (encoded: number): number =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;

const m1 = 2610 / 16384, m2 = 2523 / 32, c1 = 3424 / 4096, c2 = 2413 / 128, c3 = 2392 / 128;
export function pqOetf(luminance_nits: number): number {
  const p = clamp(luminance_nits / 10000) ** m1;
  return ((c1 + c2 * p) / (1 + c3 * p)) ** m2;
}
export function pqEotf_nits(encoded: number): number {
  const p = clamp(encoded) ** (1 / m2);
  return 10000 * (Math.max(0, p - c1) / (c2 - c3 * p)) ** (1 / m1);
}

const a = 0.17883277, b = 1 - 4 * a, c = 0.5 - a * Math.log(4 * a);
export const hlgOetf = (linear: number): number =>
  linear <= 1 / 12 ? Math.sqrt(3 * clamp(linear)) : a * Math.log(12 * clamp(linear) - b) + c;
export const inverseHlgOetf = (encoded: number): number =>
  encoded <= 0.5 ? clamp(encoded) ** 2 / 3 : (Math.exp((encoded - c) / a) + b) / 12;

export function hlgSystemGamma(peak_nits: number): number {
  if (!(peak_nits > 0)) throw new RangeError('HLG_DISPLAY_PEAK');
  return 1.2 + 0.42 * Math.log10(peak_nits / 1000);
}

export function hlgEotf_nits(encoded: Rgb, peak_nits: number): Rgb {
  const gamma = hlgSystemGamma(peak_nits);
  const rgb = mapRgb(encoded, inverseHlgOetf);
  const y = 0.2627 * rgb[0] + 0.6780 * rgb[1] + 0.0593 * rgb[2];
  return y === 0 ? [0, 0, 0] : mapRgb(rgb, value => peak_nits * y ** (gamma - 1) * value);
}

export function inverseHlgEotf(rgb_nits: Rgb, peak_nits: number): Rgb {
  const gamma = hlgSystemGamma(peak_nits);
  const relative = mapRgb(rgb_nits, value => Math.max(0, value / peak_nits));
  const y = 0.2627 * relative[0] + 0.6780 * relative[1] + 0.0593 * relative[2];
  return y === 0 ? [0, 0, 0] : mapRgb(relative, value => hlgOetf(value * y ** (1 / gamma - 1)));
}
