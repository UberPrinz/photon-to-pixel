import { checkRaster, clamp } from '../isp/bayer.ts';

function filter(
  signal: ArrayLike<number>, w_px: number, h_px: number, radius_px: number, sigmaSpatial_px: number,
  sigmaRange: number,
): Float64Array {
  checkRaster(signal, w_px, h_px);
  if (!Number.isInteger(radius_px) || radius_px < 0 || !(sigmaSpatial_px > 0) || !(sigmaRange > 0)) {
    throw new RangeError('FILTER_PARAMS');
  }
  const taps: { dx: number; dy: number; weight: number }[] = [];
  const xRadius = w_px === 1 ? 0 : radius_px;
  const yRadius = h_px === 1 ? 0 : radius_px;
  for (let dy = -yRadius; dy <= yRadius; dy++) {
    for (let dx = -xRadius; dx <= xRadius; dx++) {
      taps.push({ dx, dy, weight: Math.exp(-0.5 * (dx * dx + dy * dy) / sigmaSpatial_px ** 2) });
    }
  }
  return Float64Array.from(signal, (center, i) => {
    const x = i % w_px;
    const y = Math.floor(i / w_px);
    let value = 0;
    let sum = 0;
    for (const { dx, dy, weight } of taps) {
      const sample = signal[clamp(y + dy, 0, h_px - 1) * w_px + clamp(x + dx, 0, w_px - 1)]!;
      const k = weight * Math.exp(-0.5 * ((sample - center) / sigmaRange) ** 2);
      value += sample * k;
      sum += k;
    }
    return value / sum;
  });
}

export const gaussianFilter = (
  signal: ArrayLike<number>, w_px: number, h_px: number, radius_px: number, sigma_px: number,
): Float64Array => filter(signal, w_px, h_px, radius_px, sigma_px, Infinity);

export const bilateralFilter = (
  signal: ArrayLike<number>, w_px: number, h_px: number, radius_px: number, sigmaSpatial_px: number, sigmaRange: number,
): Float64Array => filter(signal, w_px, h_px, radius_px, sigmaSpatial_px, sigmaRange);

export function unsharpMask(signal: ArrayLike<number>, blurred: ArrayLike<number>, amount: number, threshold = 0) {
  if (signal.length !== blurred.length) throw new RangeError('USM_SHAPE');
  return Float64Array.from(signal, (value, i) => {
    const delta = value - blurred[i]!;
    return value + (Math.abs(delta) >= threshold ? amount * delta : 0);
  });
}

export function haloProfile(samples: ArrayLike<number>, w_px: number, h_px: number, row_px: number) {
  checkRaster(samples, w_px, h_px);
  if (!Number.isInteger(row_px) || row_px < 0 || row_px >= h_px) throw new RangeError('HALO_ROW');
  return Float64Array.from({ length: w_px }, (_, x) => samples[row_px * w_px + x]!);
}
