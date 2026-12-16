import { clamp, mapRgb } from '../isp/bayer.ts';
import type { Rgb } from '../isp/bayer.ts';

export interface GainMapMetadata {
  min_stops: number;
  max_stops: number;
  gamma: number;
  offsetBase: number;
  offsetAlternate: number;
  baseHeadroom_stops: number;
  alternateHeadroom_stops: number;
}

export function gainMapWeight(headroom: number, baseHeadroom_stops: number, alternateHeadroom_stops: number): number {
  if (!(headroom > 0) || baseHeadroom_stops === alternateHeadroom_stops) throw new RangeError('GAINMAP_HEADROOM');
  return clamp((Math.log2(headroom) - baseHeadroom_stops) / (alternateHeadroom_stops - baseHeadroom_stops));
}

export function applyWeightedGainMap(base: number, gain: number, weight: number, metadata: GainMapMetadata): number {
  if (!(metadata.gamma > 0)) throw new RangeError('GAINMAP_GAMMA');
  const stops = metadata.min_stops + (metadata.max_stops - metadata.min_stops) * clamp(gain) ** (1 / metadata.gamma);
  return (base + metadata.offsetBase) * 2 ** (stops * weight) - metadata.offsetAlternate;
}

export function applyGainMap(base: number, gain: number, headroom: number, metadata: GainMapMetadata): number {
  const weight = gainMapWeight(headroom, metadata.baseHeadroom_stops, metadata.alternateHeadroom_stops);
  return applyWeightedGainMap(base, gain, weight, metadata);
}

export function applyRgbGainMap(
  base: Rgb, gain: number | Rgb, headroom: number, metadata: GainMapMetadata | readonly [GainMapMetadata, GainMapMetadata, GainMapMetadata],
): Rgb {
  return mapRgb(base, (value, c) => applyGainMap(value, typeof gain === 'number' ? gain : gain[c], headroom,
    'gamma' in metadata ? metadata : metadata[c]));
}
