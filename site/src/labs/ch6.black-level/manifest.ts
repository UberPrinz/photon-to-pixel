import type { LabManifest } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface BlackLevelParams {
  pedestal_DN: number;
  subtract_DN: number;
  readNoise_DN: number;
  frames: number;
}

export interface BlackLevelReadouts {
  meanResidual_DN: number;
  clippedBias_DN: number;
  clippedPct: number;
  shadowCastRatio: number;
}

// Deterministic pseudo-Gaussian zero-light sample generator for SSR & Worker bursts
export function deterministicGauss(index: number): number {
  const u1 = (((Math.sin(index * 12.9898 + 78.233) * 43758.5453) % 1) + 1) % 1;
  const u2 = (((Math.sin(index * 93.9898 + 67.345) * 24634.6345) % 1) + 1) % 1;
  return Math.sqrt(-2 * Math.log(Math.max(1e-6, u1))) * Math.cos(2 * Math.PI * u2);
}

export const manifest: LabManifest<BlackLevelParams, BlackLevelReadouts, I18nKey> = {
  id: 'ch6.black-level',
  code: 'L6.1',
  chapter: 6,
  titleKey: 'lab.ch6.blc.title',
  summaryKey: 'lab.ch6.blc.summary',
  engines: ['c2d', 'px'],
  params: {
    pedestal_DN: {
      type: 'number',
      labelKey: 'lab.ch6.blc.param.pedestal',
      default: 512,
      min: 0,
      max: 2048,
      step: 64,
      unit: 'DN',
      detents: [0, 64, 512, 2048],
    },
    subtract_DN: {
      type: 'number',
      labelKey: 'lab.ch6.blc.param.subtract',
      default: 512,
      min: 0,
      max: 2048,
      step: 64,
      unit: 'DN',
      detents: [0, 512, 576, 2048],
    },
    readNoise_DN: {
      type: 'number',
      labelKey: 'lab.ch6.blc.param.sigma',
      default: 6,
      min: 1,
      max: 20,
      step: 1,
      unit: 'DN',
      detents: [2, 6, 12],
    },
    frames: {
      type: 'number',
      labelKey: 'lab.ch6.blc.param.frames',
      default: 100,
      min: 1,
      max: 100,
      step: 1,
      unit: 'none',
      detents: [1, 16, 100],
    },
  },
  readouts: [
    {
      id: 'meanResidual_DN',
      labelKey: 'lab.ch6.blc.readout.mean',
      unit: 'DN',
      format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} DN`,
      kernel: 'isp/blc#averageBlackFrames_DN',
      cites: ['foi-2008', 'adobe-dng-17'],
    },
    {
      id: 'clippedBias_DN',
      labelKey: 'lab.ch6.blc.readout.bias',
      unit: 'DN',
      format: (v) => `+${v.toFixed(2)} DN`,
      kernel: 'isp/blc#gaussianClippingBias',
      cites: ['foi-2008'],
    },
    {
      id: 'clippedPct',
      labelKey: 'lab.ch6.blc.readout.clip',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'isp/blc#zeroLightClippingBias',
      cites: ['foi-2008'],
    },
    {
      id: 'shadowCastRatio',
      labelKey: 'lab.ch6.blc.readout.cast',
      unit: 'x',
      format: (v) => (v > 1.05 ? `@i18n:lab.ch6.blc.state.magenta|${v.toFixed(2)}` : '@i18n:lab.ch6.blc.state.neutral|1.00'),
      kernel: 'isp/blc#normalizeBlackLevel',
      cites: ['karaimer-brown-2016'],
    },
  ],
  presets: [
    {
      id: 'clip-zero',
      labelKey: 'lab.ch6.blc.preset.zero',
      values: { pedestal_DN: 0, subtract_DN: 0, readNoise_DN: 10, frames: 100 },
    },
    {
      id: 'pedestal-512',
      labelKey: 'lab.ch6.blc.preset.ok512',
      values: { pedestal_DN: 512, subtract_DN: 512, readNoise_DN: 6, frames: 100 },
    },
    {
      id: 'over-sub',
      labelKey: 'lab.ch6.blc.preset.oversub',
      values: { pedestal_DN: 512, subtract_DN: 576, readNoise_DN: 6, frames: 100 },
    },
  ],
  derive(params) {
    // Evaluate exact analytic zero-floor clipping bias when ADC clamps negative codes at 0
    const N = 256;
    const rawClamped = new Float64Array(N);
    let clippedCount = 0;
    for (let i = 0; i < N; i++) {
      const sample = params.pedestal_DN + params.readNoise_DN * deterministicGauss(i + 17);
      if (sample < 0) clippedCount++;
      rawClamped[i] = Math.max(0, sample);
    }
    const meanAdc = rawClamped.reduce((s, v) => s + v, 0) / N;
    const meanResidual_DN = meanAdc - params.subtract_DN;
    const clippedBias_DN = params.pedestal_DN === 0
      ? isp.gaussianClippingBias(params.readNoise_DN)
      : Math.max(0, meanAdc - params.pedestal_DN);
    const clippedPct = (clippedCount / N) * 100;

    // Post-WB (gR = 1.92, gG = 1.0, gB = 1.54) shadow color cast when positive residual bias exists
    const posBias = Math.max(0, meanResidual_DN);
    const shadowCastRatio = posBias > 0.35 ? (1.92 * posBias + 1) / (1.0 * posBias + 1) : 1.0;

    return {
      meanResidual_DN,
      clippedBias_DN,
      clippedPct,
      shadowCastRatio,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: true,
  },
};
