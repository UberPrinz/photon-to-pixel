import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type GammaEncoding = 'linear' | 'srgb' | 'pq';

export interface GammaBitsParams {
  encoding: GammaEncoding;
  bitDepth: number;
  exposure_EV: number;
  showTicks: boolean;
}

export interface GammaBitsReadouts {
  midGrayCode: number;
  shadowCodes: number;
  encoded18_pct: number;
  pq203_pct: number;
}

export function encodePerceptual(linear: number, encoding: GammaEncoding): number {
  const x = Math.max(0, Math.min(1, linear));
  if (encoding === 'linear') return x;
  if (encoding === 'srgb') return display.srgbOetf(x);
  // PQ for 0..1 mapped to 0..1000 nits reference HDR monitor
  return display.pqOetf(x * 1000);
}

export function decodePerceptual(encoded: number, encoding: GammaEncoding): number {
  const v = Math.max(0, Math.min(1, encoded));
  if (encoding === 'linear') return v;
  if (encoding === 'srgb') return display.srgbEotf(v);
  return Math.min(1, display.pqEotf_nits(v) / 1000);
}

export const manifest: LabManifest<GammaBitsParams, GammaBitsReadouts, I18nKey> = {
  id: 'ch8.gamma-bits',
  code: 'L8.3',
  chapter: 8,
  titleKey: 'lab.ch8.gamma.title',
  summaryKey: 'lab.ch8.gamma.summary',
  engines: ['c2d'],
  params: {
    encoding: {
      type: 'enum',
      labelKey: 'lab.ch8.gamma.param.encoding',
      default: 'srgb',
      options: ['linear', 'srgb', 'pq'],
      optionKeys: {
        linear: 'lab.ch8.gamma.enc.linear',
        srgb: 'lab.ch8.gamma.enc.srgb',
        pq: 'lab.ch8.gamma.enc.pq',
      },
    },
    bitDepth: {
      type: 'number',
      labelKey: 'lab.ch8.gamma.param.bits',
      default: 5,
      min: 4,
      max: 8,
      step: 1,
      unit: 'none',
      detents: [4, 5, 6, 8],
    },
    exposure_EV: {
      type: 'number',
      labelKey: 'lab.ch8.gamma.param.exp',
      default: 0.0,
      min: -2.0,
      max: 2.0,
      step: 0.25,
      unit: 'EV',
    },
    showTicks: {
      type: 'bool',
      labelKey: 'lab.ch8.gamma.param.ticks',
      default: true,
    },
  },
  readouts: [
    {
      id: 'midGrayCode',
      labelKey: 'lab.ch8.gamma.readout.midCode',
      unit: 'DN',
      format: (v) => `${Math.round(v)} / 255`,
      kernel: 'display/toneMapping#srgbOetf',
      cites: ['stevens-1961'],
    },
    {
      id: 'shadowCodes',
      labelKey: 'lab.ch8.gamma.readout.shadowCodes',
      unit: 'none',
      format: (v) => `@i18n:lab.ch8.gamma.state.codes|${Math.round(v)}`,
      kernel: 'display/toneMapping#srgbOetf',
      cites: ['iec-61966-2-1'],
    },
    {
      id: 'encoded18_pct',
      labelKey: 'lab.ch8.gamma.readout.srgb18',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'display/toneMapping#srgbOetf',
      cites: ['stevens-1961'],
    },
    {
      id: 'pq203_pct',
      labelKey: 'lab.ch8.gamma.readout.pq203',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'display/toneMapping#pqOetf',
      cites: ['miller-2013-pq', 'itu-bt2100-2018'],
    },
  ],
  presets: [
    {
      id: 'linear-banding',
      labelKey: 'lab.ch8.gamma.preset.linear',
      values: { encoding: 'linear', bitDepth: 5, exposure_EV: 0, showTicks: true },
    },
    {
      id: 'srgb-gamma',
      labelKey: 'lab.ch8.gamma.preset.srgb',
      values: { encoding: 'srgb', bitDepth: 5, exposure_EV: 0, showTicks: true },
    },
    {
      id: 'midgray-18',
      labelKey: 'lab.ch8.gamma.preset.mid18',
      values: { encoding: 'srgb', bitDepth: 8, exposure_EV: 0, showTicks: true },
    },
  ],
  derive(params) {
    const levels = 2 ** Math.round(params.bitDepth) - 1;
    const midLin = Math.max(0, Math.min(1, 0.18 * 2 ** params.exposure_EV));
    const encoded18_pct = encodePerceptual(midLin, params.encoding);
    const midGrayCode = encoded18_pct * 255;
    // Bottom 4 stops of linear light [0, 1/16 = 0.0625]
    const shadowCodes = encodePerceptual(0.0625, params.encoding) * levels;
    const pq203_pct = display.pqOetf(203);
    return { midGrayCode, shadowCodes, encoded18_pct, pq203_pct };
  },
  budget: {
    gpuBytes: 0,
    worker: false,
  },
};
