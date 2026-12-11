export type Rgb = readonly [number, number, number];
export type BayerLevels = readonly [number, number, number, number];

export function bayerChannel(x_px: number, y_px: number): 0 | 1 | 2 | 3 {
  return ((y_px & 1) * 2 + (x_px & 1)) as 0 | 1 | 2 | 3;
}

export function clamp(value: number, low = 0, high = 1): number {
  return Math.max(low, Math.min(high, value));
}

export function checkRaster(samples: ArrayLike<number>, w_px: number, h_px: number, channels = 1): void {
  if (!Number.isSafeInteger(w_px) || !Number.isSafeInteger(h_px) || w_px < 1 || h_px < 1
      || samples.length !== w_px * h_px * channels) throw new RangeError('RASTER_SHAPE');
}

/** Reflect at the outermost sample, preserving Bayer parity. */
export function reflect(px: number, size_px: number): number {
  if (size_px === 1) return 0;
  const period = 2 * (size_px - 1);
  const wrapped = ((px % period) + period) % period;
  return Math.min(wrapped, period - wrapped);
}

export const mapRgb = (rgb: Rgb, fn: (value: number, channel: 0 | 1 | 2) => number): Rgb =>
  [fn(rgb[0], 0), fn(rgb[1], 1), fn(rgb[2], 2)];
