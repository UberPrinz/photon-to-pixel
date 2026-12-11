import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type FilterMode = 'gaussian' | 'bilateral' | 'usm';

export interface BilateralUsmParams {
  mode: FilterMode;
  sigmaSpatial: number;
  sigmaRange: number;
  usmAmount: number;
  noise: number;
}

export interface BilateralUsmReadouts {
  edgePreserved_pct: number;
  overshoot_pct: number;
  undershoot_pct: number;
  flatNoiseRms: number;
}

// GTC 8.2 1D step edge [0.10 x 16, 0.90 x 16] with deterministic noise
export function evaluateStepProfile(params: Readonly<BilateralUsmParams>) {
  const n = 32;
  const clean = new Float64Array(n);
  const noisy = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    clean[i] = i < 16 ? 0.1 : 0.9;
    // Deterministic bipolar micro-noise
    const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const u = (s - Math.floor(s)) * 2 - 1;
    noisy[i] = Math.max(0, Math.min(1, clean[i]! + u * params.noise));
  }
  const radius = Math.max(1, Math.min(5, Math.round(params.sigmaSpatial * 2)));
  const gauss = display.gaussianFilter(noisy, n, 1, radius, params.sigmaSpatial);
  const bilat = display.bilateralFilter(noisy, n, 1, radius, params.sigmaSpatial, params.sigmaRange);
  const usm = display.unsharpMask(noisy, gauss, params.usmAmount, 0.01);
  const active = params.mode === 'gaussian' ? gauss : params.mode === 'bilateral' ? bilat : usm;

  // Step jump across indices 15 -> 16 (true jump = 0.80)
  const stepJump = active[16]! - active[15]!;
  const edgePreserved_pct = Math.max(0, Math.min(100, (stepJump / 0.8) * 100));
  const overshoot_pct = Math.max(0, (Math.max(...active) - 0.9) * 100);
  const undershoot_pct = Math.max(0, (0.1 - Math.min(...active)) * 100);

  let sq = 0;
  for (let i = 2; i < 10; i += 1) {
    sq += (active[i]! - 0.1) ** 2;
  }
  const flatNoiseRms = Math.sqrt(sq / 8);
  return { clean, noisy, gauss, bilat, usm, active, edgePreserved_pct, overshoot_pct, undershoot_pct, flatNoiseRms };
}

export const manifest: LabManifest<BilateralUsmParams, BilateralUsmReadouts, I18nKey> = {
  id: 'ch8.bilateral-usm',
  code: 'L8.2',
  chapter: 8,
  titleKey: 'lab.ch8.bilat.title',
  summaryKey: 'lab.ch8.bilat.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch8.bilateral-usm-dark.avif',
    light: 'posters/ch8.bilateral-usm-light.avif',
  },
  params: {
    mode: {
      type: 'enum',
      labelKey: 'lab.ch8.bilat.param.mode',
      default: 'bilateral',
      options: ['gaussian', 'bilateral', 'usm'],
      optionKeys: {
        gaussian: 'lab.ch8.bilat.mode.gaussian',
        bilateral: 'lab.ch8.bilat.mode.bilateral',
        usm: 'lab.ch8.bilat.mode.usm',
      },
    },
    sigmaSpatial: {
      type: 'number',
      labelKey: 'lab.ch8.bilat.param.sigmaS',
      default: 1.6,
      min: 0.6,
      max: 3.6,
      step: 0.2,
      unit: 'none',
    },
    sigmaRange: {
      type: 'number',
      labelKey: 'lab.ch8.bilat.param.sigmaR',
      default: 0.12,
      min: 0.03,
      max: 0.45,
      step: 0.02,
      unit: 'none',
    },
    usmAmount: {
      type: 'number',
      labelKey: 'lab.ch8.bilat.param.amount',
      default: 1.5,
      min: 0.0,
      max: 2.5,
      step: 0.1,
      unit: 'x',
    },
    noise: {
      type: 'number',
      labelKey: 'lab.ch8.bilat.param.noise',
      default: 0.06,
      min: 0.0,
      max: 0.14,
      step: 0.01,
      unit: 'none',
    },
  },
  readouts: [
    {
      id: 'edgePreserved_pct',
      labelKey: 'lab.ch8.bilat.readout.edge',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'display/denoiseSharpen#bilateralFilter',
      cites: ['tomasi-manduchi-1998'],
    },
    {
      id: 'overshoot_pct',
      labelKey: 'lab.ch8.bilat.readout.over',
      unit: 'pct',
      format: (v) => `+${v.toFixed(1)}%`,
      kernel: 'display/denoiseSharpen#unsharpMask',
      cites: ['buades-2005-nlm'],
    },
    {
      id: 'undershoot_pct',
      labelKey: 'lab.ch8.bilat.readout.under',
      unit: 'pct',
      format: (v) => `-${v.toFixed(1)}%`,
      kernel: 'display/denoiseSharpen#unsharpMask',
      cites: ['buades-2005-nlm'],
    },
    {
      id: 'flatNoiseRms',
      labelKey: 'lab.ch8.bilat.readout.flat',
      unit: 'none',
      format: (v) => v.toFixed(4),
      kernel: 'display/denoiseSharpen#gaussianFilter',
      cites: ['tomasi-manduchi-1998'],
    },
  ],
  presets: [
    {
      id: 'gauss-blur',
      labelKey: 'lab.ch8.bilat.preset.gauss',
      values: { mode: 'gaussian', sigmaSpatial: 2.2, sigmaRange: 0.12, usmAmount: 1.5, noise: 0.07 },
    },
    {
      id: 'bilat-clean',
      labelKey: 'lab.ch8.bilat.preset.bilat',
      values: { mode: 'bilateral', sigmaSpatial: 2.2, sigmaRange: 0.10, usmAmount: 1.5, noise: 0.07 },
    },
    {
      id: 'usm-halo',
      labelKey: 'lab.ch8.bilat.preset.usm',
      values: { mode: 'usm', sigmaSpatial: 2.4, sigmaRange: 0.12, usmAmount: 2.2, noise: 0.02 },
    },
  ],
  derive(params) {
    const r = evaluateStepProfile(params);
    return {
      edgePreserved_pct: r.edgePreserved_pct,
      overshoot_pct: r.overshoot_pct,
      undershoot_pct: r.undershoot_pct,
      flatNoiseRms: r.flatNoiseRms,
    };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: false,
  },
};
