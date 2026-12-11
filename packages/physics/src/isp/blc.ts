import { bayerChannel, checkRaster, clamp } from './bayer.ts';
import type { BayerLevels } from './bayer.ts';

export function estimateBlackLevels_DN(
  opticalBlack_DN: ArrayLike<number>, w_px: number, h_px: number,
  { originX_px = 0, originY_px = 0, excluded = new Set<number>(), trim = 0 } = {},
): BayerLevels {
  checkRaster(opticalBlack_DN, w_px, h_px);
  if (!(trim >= 0 && trim < 0.5)) throw new RangeError('OB_TRIM');
  const channels: [number[], number[], number[], number[]] = [[], [], [], []];
  for (let i = 0; i < opticalBlack_DN.length; i++) {
    if (!excluded.has(i)) {
      channels[bayerChannel(i % w_px + originX_px, Math.floor(i / w_px) + originY_px)]
        .push(opticalBlack_DN[i]!);
    }
  }
  const mean = (values: number[]) => {
    if (!values.length) throw new RangeError('OB_EMPTY_CHANNEL');
    if (!trim) return values.reduce((sum, value) => sum + value, 0) / values.length;
    values.sort((a, b) => a - b);
    const skip = Math.floor(trim * values.length);
    const kept = values.slice(skip, values.length - skip);
    return kept.reduce((sum, value) => sum + value, 0) / kept.length;
  };
  return [mean(channels[0]), mean(channels[1]), mean(channels[2]), mean(channels[3])];
}

export function normalizeBlackLevel(raw_DN: number, black_DN: number, white_DN: number): number {
  if (!(white_DN > black_DN)) throw new RangeError('BLC_WHITE_LEVEL');
  return (raw_DN - black_DN) / (white_DN - black_DN);
}

export function subtractBlackLevel(
  raw_DN: ArrayLike<number>, w_px: number, h_px: number, black_DN: BayerLevels, white_DN: number,
): Float64Array {
  checkRaster(raw_DN, w_px, h_px);
  return Float64Array.from(raw_DN, (value, i) =>
    normalizeBlackLevel(value, black_DN[bayerChannel(i % w_px, Math.floor(i / w_px))], white_DN));
}

export function zeroLightClippingBias(samples: ArrayLike<number>) {
  if (!samples.length) throw new RangeError('BLC_EMPTY');
  let total = 0;
  let clipped = 0;
  let negative = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i]!;
    total += value;
    clipped += Math.max(value, 0);
    negative += Number(value < 0);
  }
  return {
    mean: total / samples.length, clippedMean: clipped / samples.length,
    bias: (clipped - total) / samples.length, clippedFraction: negative / samples.length,
  };
}

/** Exact expected pedestal after clipping zero-mean Gaussian read noise at zero. */
export function gaussianClippingBias(sigma: number): number {
  if (!(sigma >= 0)) throw new RangeError('BLC_SIGMA');
  return sigma / Math.sqrt(2 * Math.PI);
}

export function histogram(samples: ArrayLike<number>, bins: number, min: number, max: number): Float64Array<ArrayBuffer> {
  if (!Number.isSafeInteger(bins) || bins < 1 || !(max > min)) throw new RangeError('HISTOGRAM_RANGE');
  const counts = new Float64Array(bins);
  for (let i = 0; i < samples.length; i++) {
    const bin = clamp(Math.floor((samples[i]! - min) / (max - min) * bins), 0, bins - 1);
    counts[bin] = counts[bin]! + 1;
  }
  return counts;
}

export function averageBlackFrames_DN(
  frames: readonly ArrayLike<number>[], w_px: number, h_px: number, calibratedBlack_DN?: BayerLevels,
) {
  if (!frames.length) throw new RangeError('BLC_EMPTY_BURST');
  const average_DN = new Float64Array(w_px * h_px);
  for (const frame of frames) {
    checkRaster(frame, w_px, h_px);
    for (let i = 0; i < frame.length; i++) average_DN[i] = average_DN[i]! + frame[i]!;
  }
  for (let i = 0; i < average_DN.length; i++) average_DN[i] = average_DN[i]! / frames.length;
  const black_DN = calibratedBlack_DN ?? estimateBlackLevels_DN(average_DN, w_px, h_px);
  const baseline_DN = Float64Array.from(average_DN, (_, i) =>
    black_DN[bayerChannel(i % w_px, Math.floor(i / w_px))]);
  const residual_DN = average_DN.map((value, i) => value - baseline_DN[i]!);
  let clamped_DN = 0;
  let clipped = 0;
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i++) {
      const value = frame[i]! - baseline_DN[i]!;
      clamped_DN += Math.max(0, value);
      clipped += Number(value < 0);
    }
  }
  const n = frames.length * average_DN.length;
  const mean_DN = residual_DN.reduce((sum, value) => sum + value, 0) / residual_DN.length;
  const clippedMean_DN = clamped_DN / n;
  return { average_DN, black_DN, residual_DN, mean_DN, clippedMean_DN,
    bias_DN: clippedMean_DN - mean_DN, clippedFraction: clipped / n };
}
