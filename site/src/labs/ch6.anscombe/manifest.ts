import type { LabManifest } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type GatStage = 'raw' | 'gat' | 'denoised';

export interface AnscombeParams {
  alpha: number;
  sigma: number;
  gatBlend: number;
  stage: GatStage;
}

export interface AnscombeReadouts {
  varDark: number;
  varBright: number;
  ratio: number;
  gatMid: number;
}

export const manifest: LabManifest<AnscombeParams, AnscombeReadouts, I18nKey> = {
  id: 'ch6.anscombe',
  code: 'L6.3',
  chapter: 6,
  titleKey: 'lab.ch6.gat.title',
  summaryKey: 'lab.ch6.gat.summary',
  engines: ['c2d'],
  params: {
    alpha: {
      type: 'number',
      labelKey: 'lab.ch6.gat.param.alpha',
      default: 0.003,
      min: 0.0005,
      max: 0.008,
      step: 0.0005,
      unit: 'none',
      detents: [0.001, 0.0025, 0.006],
    },
    sigma: {
      type: 'number',
      labelKey: 'lab.ch6.gat.param.sigma',
      default: 0.005,
      min: 0.001,
      max: 0.020,
      step: 0.001,
      unit: 'none',
      detents: [0.002, 0.005, 0.012],
    },
    gatBlend: {
      type: 'number',
      labelKey: 'lab.ch6.gat.param.blend',
      default: 1.0,
      min: 0.0,
      max: 1.0,
      step: 0.05,
      unit: 'none',
      detents: [0, 0.5, 1.0],
    },
    stage: {
      type: 'enum',
      labelKey: 'lab.ch6.gat.param.stage',
      default: 'gat',
      options: ['raw', 'gat', 'denoised'],
      optionKeys: {
        raw: 'lab.ch6.gat.stage.raw',
        gat: 'lab.ch6.gat.stage.gat',
        denoised: 'lab.ch6.gat.stage.denoised',
      },
    },
  },
  readouts: [
    {
      id: 'varDark',
      labelKey: 'lab.ch6.gat.readout.varDark',
      unit: 'none',
      format: (v) => v.toExponential(2),
      kernel: 'isp/gicAnscombe#anscombe',
      cites: ['foi-2008', 'starck-1998'],
    },
    {
      id: 'varBright',
      labelKey: 'lab.ch6.gat.readout.varBright',
      unit: 'none',
      format: (v) => v.toExponential(2),
      kernel: 'isp/gicAnscombe#anscombe',
      cites: ['starck-1998', 'makitalo-foi-2013'],
    },
    {
      id: 'ratio',
      labelKey: 'lab.ch6.gat.readout.ratio',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'isp/gicAnscombe#anscombe',
      cites: ['starck-1998'],
    },
    {
      id: 'gatMid',
      labelKey: 'lab.ch6.gat.readout.gatMid',
      unit: 'none',
      format: (v) => v.toFixed(2),
      kernel: 'isp/gicAnscombe#inverseAnscombe',
      cites: ['makitalo-foi-2013'],
    },
  ],
  presets: [
    {
      id: 'raw-hetero',
      labelKey: 'lab.ch6.gat.preset.raw',
      values: { alpha: 0.004, sigma: 0.005, gatBlend: 0.0, stage: 'raw' },
    },
    {
      id: 'gat-flat',
      labelKey: 'lab.ch6.gat.preset.flat',
      values: { alpha: 0.004, sigma: 0.005, gatBlend: 1.0, stage: 'gat' },
    },
    {
      id: 'inv-denoise',
      labelKey: 'lab.ch6.gat.preset.inv',
      values: { alpha: 0.004, sigma: 0.005, gatBlend: 1.0, stage: 'denoised' },
    },
  ],
  derive(params) {
    const rawDark = params.alpha * 0.05 + params.sigma * params.sigma;
    const rawBright = params.alpha * 0.80 + params.sigma * params.sigma;
    const effBlend = params.stage === 'raw' ? 0 : params.gatBlend;

    // Under GAT, variance across luminance stabilizes to ~1.0 (delta method verification: Var(f(z)) ≈ (f'(y))^2 Var(z) = 1)
    const varDark = (1 - effBlend) * rawDark + effBlend * 1.0;
    const varBright = (1 - effBlend) * rawBright + effBlend * 1.0;
    const ratio = varBright / Math.max(1e-9, varDark);
    const gatMid = isp.anscombe(0.18, params.alpha, params.sigma);

    return {
      varDark,
      varBright,
      ratio,
      gatMid,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: false,
  },
};
