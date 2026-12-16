import { bayerChannel, checkRaster, clamp, mapRgb } from './bayer.ts';
import type { Rgb } from './bayer.ts';

export function estimateIlluminant(
  rgb: ArrayLike<number>, p = 1, { dark = 0, saturation = Infinity } = {},
): Rgb {
  if (!(p >= 1) || rgb.length % 3 || !(saturation > dark)) throw new RangeError('AWB_PARAMS');
  const peak: [number, number, number] = [0, 0, 0];
  const scaled: [number, number, number] = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const max = Math.max(rgb[i]!, rgb[i + 1]!, rgb[i + 2]!);
    if (max <= dark || max >= saturation) continue;
    count++;
    for (const c of [0, 1, 2] as const) {
      const value = Math.max(0, rgb[i + c]!);
      if (value > peak[c]) {
        scaled[c] = scaled[c] * (peak[c] / value) ** p + 1;
        peak[c] = value;
      } else if (peak[c]) {
        scaled[c] += (value / peak[c]) ** p;
      }
    }
  }
  if (!count) throw new RangeError('AWB_EMPTY');
  return p === Infinity ? peak : mapRgb(peak, (max, c) => max * (scaled[c] / count) ** (1 / p));
}

export function whiteBalanceGains(illuminant: Rgb): Rgb {
  if (illuminant.some(value => !(value > 0))) throw new RangeError('AWB_ZERO_CHANNEL');
  return [illuminant[1] / illuminant[0], 1, illuminant[1] / illuminant[2]];
}

export function mcCamy_K(x: number, y: number): number {
  const n = (x - 0.332) / (y - 0.1858);
  return ((-449 * n + 3525) * n - 6823.3) * n + 5520.33;
}

export const applyWhiteBalance = (raw: Rgb, gains: Rgb): Rgb =>
  mapRgb(raw, (value, c) => value * gains[c]);

export function applyMosaicWhiteBalance(raw: ArrayLike<number>, w_px: number, h_px: number, gains: Rgb) {
  checkRaster(raw, w_px, h_px);
  const levels = [gains[0], gains[1], gains[1], gains[2]] as const;
  return Float64Array.from(raw, (value, i) => value * levels[bayerChannel(i % w_px, Math.floor(i / w_px))]);
}

export function recoverHighlight(
  raw: Rgb, gains: Rgb, mode: 'clip' | 'neutral' | 'ratio', threshold = 0.98, neutral: Rgb = [1, 1, 1],
): Rgb {
  const wb = applyWhiteBalance(raw, gains);
  if (mode === 'clip') return mapRgb(wb, value => Math.min(value, Math.min(...gains)));
  // Compute brightness from whichever channels still carry unclipped detail.
  let total = 0;
  let count = 0;
  for (const c of [0, 1, 2] as const) {
    if (raw[c] < threshold) {
      total += wb[c] / neutral[c];
      count++;
    }
  }
  if (!count || count === 3) return wb;
  const level = total / count;
  return mapRgb(wb, (value, c) => {
    if (mode === 'ratio') return raw[c] >= threshold ? Math.max(value, level * neutral[c]) : value;
    const blend = clamp((Math.max(...raw) - threshold) / Math.max(Number.EPSILON, 1 - threshold));
    return value + (level - value) * blend;
  });
}

export function simulateMagentaHighlight(illuminant: Rgb, exposure: number) {
  const gains = whiteBalanceGains(illuminant);
  const raw = mapRgb(illuminant, value => Math.min(1, value * exposure));
  const balanced = applyWhiteBalance(raw, gains);
  const peak = Math.max(...balanced);
  return { gains, raw, balanced, normalized: mapRgb(balanced, value => peak > 0 ? value / peak : 0) };
}
