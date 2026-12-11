import type { LabManifest } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

type Matrix3 = isp.Matrix3;

export type WorkingSpace = 'srgb' | 'displayP3' | 'rec2020';

export interface CcmNoiseParams {
  strength: number;
  illuminant_K: number;
  space: WorkingSpace;
  noiseSigma: number;
}

export interface CcmNoiseReadouts {
  varGainR: number;
  varGainG: number;
  varGainB: number;
  snrLoss_EV: number;
}

// Reference dual-illuminant XYZ->Camera matrices (typical full-frame CMOS, StdA 2856K & D65 6504K)
const CM_STDA: Matrix3 = [
  [0.722, -0.185, -0.058],
  [-0.412, 1.245, 0.194],
  [-0.082, 0.214, 0.648],
];

const CM_D65: Matrix3 = [
  [0.648, -0.142, -0.068],
  [-0.448, 1.258, 0.218],
  [-0.095, 0.184, 0.692],
];

const IDENTITY: Matrix3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** Blend identity toward DNG-calibrated CCM with row-sum=1 strictly preserved. */
export function computeActiveCcm(params: Readonly<CcmNoiseParams>): Matrix3 {
  const cmInterp = isp.interpolateColorMatrix(CM_STDA, CM_D65, 2856, 6504, params.illuminant_K);
  const neutral: readonly [number, number, number] = [0.52, 1.0, 0.65];
  const fwd = isp.dngForwardMatrix(cmInterp, neutral);
  const targetCcm = isp.forwardMatrixToCcm(fwd, params.space);

  const s = params.strength;
  const blendRow = (i: 0 | 1 | 2): readonly [number, number, number] => [
    IDENTITY[i][0] + s * (targetCcm[i][0] - IDENTITY[i][0]),
    IDENTITY[i][1] + s * (targetCcm[i][1] - IDENTITY[i][1]),
    IDENTITY[i][2] + s * (targetCcm[i][2] - IDENTITY[i][2]),
  ];
  return isp.normalizeCcmRows([blendRow(0), blendRow(1), blendRow(2)]);
}

export const manifest: LabManifest<CcmNoiseParams, CcmNoiseReadouts, I18nKey> = {
  id: 'ch7.ccm-noise',
  code: 'L7.3',
  chapter: 7,
  titleKey: 'lab.ch7.ccm.title',
  summaryKey: 'lab.ch7.ccm.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch7.ccm-noise-dark.avif',
    light: 'posters/ch7.ccm-noise-light.avif',
  },
  params: {
    strength: {
      type: 'number',
      labelKey: 'lab.ch7.ccm.param.strength',
      default: 1.0,
      min: 0.0,
      max: 1.55,
      step: 0.05,
      unit: 'x',
      detents: [0.0, 1.0, 1.45],
    },
    illuminant_K: {
      type: 'number',
      labelKey: 'lab.ch7.ccm.param.temp',
      default: 6504,
      min: 2856,
      max: 6504,
      step: 100,
      unit: 'K',
      detents: [2856, 5000, 6504],
    },
    space: {
      type: 'enum',
      labelKey: 'lab.ch7.ccm.param.space',
      default: 'srgb',
      options: ['srgb', 'displayP3', 'rec2020'],
      optionKeys: {
        srgb: 'lab.ch7.ccm.space.srgb',
        displayP3: 'lab.ch7.ccm.space.p3',
        rec2020: 'lab.ch7.ccm.space.rec2020',
      },
    },
    noiseSigma: {
      type: 'number',
      labelKey: 'lab.ch7.ccm.param.noise',
      default: 0.025,
      min: 0.005,
      max: 0.06,
      step: 0.005,
      unit: 'none',
    },
  },
  readouts: [
    {
      id: 'varGainR',
      labelKey: 'lab.ch7.ccm.readout.varR',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'isp/colorMatrix#ccmNoiseVarianceGain',
      cites: ['luther-ives-1927'],
    },
    {
      id: 'varGainG',
      labelKey: 'lab.ch7.ccm.readout.varG',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'isp/colorMatrix#ccmNoiseVarianceGain',
      cites: ['luther-ives-1927'],
    },
    {
      id: 'varGainB',
      labelKey: 'lab.ch7.ccm.readout.varB',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'isp/colorMatrix#ccmNoiseVarianceGain',
      cites: ['adobe-dng-1-7'],
    },
    {
      id: 'snrLoss_EV',
      labelKey: 'lab.ch7.ccm.readout.evLoss',
      unit: 'EV',
      format: (v) => `-${v.toFixed(2)} EV`,
      kernel: 'isp/colorMatrix#ccmNoiseVarianceGain',
      cites: ['lam-1985-bradford'],
    },
  ],
  presets: [
    {
      id: 'raw-no-ccm',
      labelKey: 'lab.ch7.ccm.preset.raw',
      values: { strength: 0.0, illuminant_K: 6504, space: 'srgb', noiseSigma: 0.025 },
    },
    {
      id: 'std-d65',
      labelKey: 'lab.ch7.ccm.preset.d65',
      values: { strength: 1.0, illuminant_K: 6504, space: 'srgb', noiseSigma: 0.02 },
    },
    {
      id: 'high-sat-noise',
      labelKey: 'lab.ch7.ccm.preset.explode',
      values: { strength: 1.5, illuminant_K: 2856, space: 'srgb', noiseSigma: 0.045 },
    },
  ],
  derive(params) {
    const ccm = computeActiveCcm(params);
    const [varGainR, varGainG, varGainB] = isp.ccmNoiseVarianceGain(ccm);
    const avgVar = (varGainR + varGainG + varGainB) / 3;
    const snrLoss_EV = Math.max(0, 0.5 * Math.log2(Math.max(1, avgVar)));
    return { varGainR, varGainG, varGainB, snrLoss_EV };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: false,
  },
};
