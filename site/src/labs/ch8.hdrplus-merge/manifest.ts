import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface HdrPlusParams {
  frames: number;
  wienerC: number;
  sigma: number;
  motion: boolean;
}

export interface HdrPlusReadouts {
  noiseDrop_x: number;
  drGain_EV: number;
  ghostReject_pct: number;
  tileCount: number;
}

export const manifest: LabManifest<HdrPlusParams, HdrPlusReadouts, I18nKey> = {
  id: 'ch8.hdrplus-merge',
  code: 'L8.1',
  chapter: 8,
  titleKey: 'lab.ch8.hdrplus.title',
  summaryKey: 'lab.ch8.hdrplus.summary',
  engines: ['c2d', 'px'],
  params: {
    frames: {
      type: 'number',
      labelKey: 'lab.ch8.hdrplus.param.frames',
      default: 8,
      min: 1,
      max: 8,
      step: 1,
      unit: 'none',
      detents: [1, 4, 8],
    },
    wienerC: {
      type: 'number',
      labelKey: 'lab.ch8.hdrplus.param.wienerC',
      default: 8,
      min: 0.5,
      max: 24,
      step: 0.5,
      unit: 'none',
      detents: [2, 8, 16],
    },
    sigma: {
      type: 'number',
      labelKey: 'lab.ch8.hdrplus.param.sigma',
      default: 0.03,
      min: 0.005,
      max: 0.08,
      step: 0.005,
      unit: 'none',
    },
    motion: {
      type: 'bool',
      labelKey: 'lab.ch8.hdrplus.param.motion',
      default: true,
    },
  },
  readouts: [
    {
      id: 'noiseDrop_x',
      labelKey: 'lab.ch8.hdrplus.readout.noiseDrop',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'display/hdrMerge#fuseFftBurst',
      cites: ['hasinoff-2016-hdrplus'],
    },
    {
      id: 'drGain_EV',
      labelKey: 'lab.ch8.hdrplus.readout.snrGain',
      unit: 'EV',
      format: (v) => `+${v.toFixed(2)} EV`,
      kernel: 'display/hdrMerge#fuseFftBurst',
      cites: ['hasinoff-2016-hdrplus'],
    },
    {
      id: 'ghostReject_pct',
      labelKey: 'lab.ch8.hdrplus.readout.ghostRej',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'display/hdrMerge#wienerShrinkage',
      cites: ['hasinoff-2016-hdrplus'],
    },
    {
      id: 'tileCount',
      labelKey: 'lab.ch8.hdrplus.readout.tiles',
      unit: 'none',
      format: (v) => `${Math.round(v)}`,
      kernel: 'display/hdrMerge#prepareFftBurst',
      cites: ['delbracio-2021'],
    },
  ],
  presets: [
    {
      id: 'single-noisy',
      labelKey: 'lab.ch8.hdrplus.preset.single',
      values: { frames: 1, wienerC: 8, sigma: 0.03, motion: false },
    },
    {
      id: 'burst-8x',
      labelKey: 'lab.ch8.hdrplus.preset.burst8',
      values: { frames: 8, wienerC: 8, sigma: 0.03, motion: false },
    },
    {
      id: 'wiener-deghost',
      labelKey: 'lab.ch8.hdrplus.preset.deghost',
      values: { frames: 8, wienerC: 8, sigma: 0.025, motion: true },
    },
  ],
  derive(params) {
    const n = Math.max(1, Math.round(params.frames));
    const noiseDrop_x = Math.sqrt(n);
    const drGain_EV = 0.5 * Math.log2(n);
    // Moving subject creates ~0.28 linear luminance difference vs static noise sigma
    const diffPower = params.motion ? 0.28 * 0.28 : params.sigma * params.sigma;
    const ghostReject_pct = display.wienerShrinkage(diffPower, params.sigma * params.sigma, params.wienerC);
    // Use @ptp/physics single source of truth for 16x16 half-overlapping tile grid (256x192 => 825, 192x144 => 475)
    const tileCount = display.computeHdrTileGrid(256, 192, 16).tileCount;
    return { noiseDrop_x, drGain_EV, ghostReject_pct, tileCount };
  },
  budget: {
    gpuBytes: 0,
    worker: true,
  },
};
