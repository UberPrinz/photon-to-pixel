import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

type GainMapMetadata = display.GainMapMetadata;

export type GainMapViewMode = 'hdr' | 'split' | 'gainmap' | 'sdr';

export interface GainMapParams {
  headroom_x: number;
  viewMode: GainMapViewMode;
  maxStops: number;
}

export interface GainMapReadouts {
  weight_w: number;
  shadow_nits: number;
  midGray_nits: number;
  sunPeak_nits: number;
}

// ITU-R BT.2408 diffuse white reference = 203 nits (matches GTC 9.3!)
export const SDR_WHITE_NITS = 203;

export function makeGainMapMeta(maxStops: number): GainMapMetadata {
  return {
    min_stops: 0.0,
    max_stops: maxStops,
    gamma: 1.0,
    offsetBase: 1 / 64,
    offsetAlternate: 1 / 64,
    baseHeadroom_stops: 0.0,
    alternateHeadroom_stops: maxStops,
  };
}

export const manifest: LabManifest<GainMapParams, GainMapReadouts, I18nKey> = {
  id: 'ch9.gainmap-hdr',
  code: 'L9.3',
  chapter: 9,
  titleKey: 'lab.ch9.gainmap.title',
  summaryKey: 'lab.ch9.gainmap.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch9.gainmap-hdr-dark.avif',
    light: 'posters/ch9.gainmap-hdr-light.avif',
  },
  params: {
    headroom_x: {
      type: 'number',
      labelKey: 'lab.ch9.gainmap.param.headroom',
      default: 2.0,
      min: 1.0,
      max: 4.92,
      step: 0.08,
      unit: 'x',
      detents: [1.0, 2.0, 3.0, 4.92],
    },
    viewMode: {
      type: 'enum',
      labelKey: 'lab.ch9.gainmap.param.view',
      default: 'split',
      options: ['hdr', 'split', 'gainmap', 'sdr'],
      optionKeys: {
        hdr: 'lab.ch9.gainmap.view.hdr',
        split: 'lab.ch9.gainmap.view.split',
        gainmap: 'lab.ch9.gainmap.view.gainmap',
        sdr: 'lab.ch9.gainmap.view.sdr',
      },
    },
    maxStops: {
      type: 'number',
      labelKey: 'lab.ch9.gainmap.param.maxStops',
      default: 2.3,
      min: 1.0,
      max: 3.3,
      step: 0.1,
      unit: 'stops',
      detents: [1.5, 2.3, 3.0],
    },
  },
  readouts: [
    {
      id: 'weight_w',
      labelKey: 'lab.ch9.gainmap.readout.weight',
      unit: 'none',
      format: (v) => v.toFixed(3),
      kernel: 'display/gainMap#gainMapWeight',
      cites: ['iso-21496-1-gainmap'],
    },
    {
      id: 'shadow_nits',
      labelKey: 'lab.ch9.gainmap.readout.shadow',
      unit: 'cd/m2',
      format: (v) => `${v.toFixed(1)} nits`,
      kernel: 'display/gainMap#applyGainMap',
      cites: ['iso-21496-1-gainmap'],
    },
    {
      id: 'midGray_nits',
      labelKey: 'lab.ch9.gainmap.readout.mid',
      unit: 'cd/m2',
      format: (v) => `${v.toFixed(1)} nits`,
      kernel: 'display/gainMap#applyGainMap',
      cites: ['itu-bt2100-2018'],
    },
    {
      id: 'sunPeak_nits',
      labelKey: 'lab.ch9.gainmap.readout.peak',
      unit: 'cd/m2',
      format: (v) => `${Math.round(v)} nits`,
      kernel: 'display/gainMap#applyGainMap',
      cites: ['iso-21496-1-gainmap'],
    },
  ],
  presets: [
    {
      id: 'sdr-100',
      labelKey: 'lab.ch9.gainmap.preset.sdr100',
      values: { headroom_x: 1.0, viewMode: 'split', maxStops: 2.3 },
    },
    {
      id: 'hdr-600',
      labelKey: 'lab.ch9.gainmap.preset.hdr600',
      values: { headroom_x: 2.96, viewMode: 'split', maxStops: 2.3 },
    },
    {
      id: 'oled-1600',
      labelKey: 'lab.ch9.gainmap.preset.oled1600',
      values: { headroom_x: 4.92, viewMode: 'hdr', maxStops: 3.0 },
    },
  ],
  derive(params) {
    const meta = makeGainMapMeta(params.maxStops);
    const weight_w = display.gainMapWeight(params.headroom_x, meta.baseHeadroom_stops, meta.alternateHeadroom_stops);
    // GTC 9.3 reference sample points: shadow (0.05, G=0), mid-gray (0.18, G=0.2), sun highlight (0.95, G=1.0)
    const shadow_nits = display.applyGainMap(0.05, 0.0, params.headroom_x, meta) * SDR_WHITE_NITS;
    const midGray_nits = display.applyGainMap(0.18, 0.2, params.headroom_x, meta) * SDR_WHITE_NITS;
    const sunPeak_nits = display.applyGainMap(0.95, 1.0, params.headroom_x, meta) * SDR_WHITE_NITS;
    return { weight_w, shadow_nits, midGray_nits, sunPeak_nits };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: false,
  },
};
