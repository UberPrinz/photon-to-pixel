import type { LabManifest } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type AwbScene = 'tungsten' | 'redwall' | 'highlight';
export type AwbMethod = 'grayworld' | 'shades' | 'maxrgb';
export type RecoveryMode = 'none' | 'clip' | 'neutral' | 'ratio';

export interface AwbMagentaParams {
  scene: AwbScene;
  method: AwbMethod;
  exposure: number;
  recovery: RecoveryMode;
}

export interface AwbMagentaReadouts {
  gainR: number;
  gainB: number;
  cct_K: number;
  highlightGR: number;
}

/** Representative 16-patch linear camera RGB samples per scene for Minkowski AWB estimation. */
export function buildAwbSceneSamples(scene: AwbScene): Float32Array {
  // Base Macbeth-like neutral & chromatic reflectances multiplied by scene illuminant & sensor QE
  const basePatches: [number, number, number][] =
    scene === 'tungsten'
      ? [
          [0.52, 0.36, 0.14], [0.74, 0.56, 0.25], [0.35, 0.42, 0.24], [0.28, 0.34, 0.12],
          [0.62, 0.52, 0.28], [0.44, 0.60, 0.29], [0.80, 0.46, 0.13], [0.36, 0.36, 0.26],
          [0.72, 0.32, 0.16], [0.40, 0.26, 0.18], [0.58, 0.58, 0.18], [0.84, 0.58, 0.17],
          [0.92, 0.78, 0.38], [0.64, 0.54, 0.26], [0.38, 0.32, 0.15], [0.16, 0.13, 0.06],
        ]
      : scene === 'redwall'
        ? [
            // 75% dominant terracotta red wall + 25% neutral/skin subject -> Gray World fails hard!
            [0.64, 0.22, 0.14], [0.62, 0.21, 0.13], [0.66, 0.23, 0.15], [0.60, 0.20, 0.13],
            [0.65, 0.22, 0.14], [0.63, 0.21, 0.14], [0.61, 0.20, 0.12], [0.67, 0.23, 0.15],
            [0.64, 0.22, 0.14], [0.62, 0.21, 0.13], [0.65, 0.23, 0.14], [0.63, 0.21, 0.13],
            [0.52, 1.00, 0.65], [0.44, 0.68, 0.42], [0.26, 0.50, 0.33], [0.15, 0.28, 0.18],
          ]
        : [
            // Daylight D65 sensor native ratio R:G:B = 0.52:1.00:0.65 with bright clouds
            [0.26, 0.50, 0.325], [0.39, 0.75, 0.4875], [0.18, 0.44, 0.38], [0.15, 0.42, 0.20],
            [0.32, 0.56, 0.44], [0.21, 0.64, 0.40], [0.45, 0.48, 0.16], [0.17, 0.36, 0.42],
            [0.42, 0.34, 0.25], [0.22, 0.28, 0.29], [0.34, 0.68, 0.22], [0.48, 0.62, 0.19],
            [0.52, 1.00, 0.65], [0.41, 0.79, 0.51], [0.24, 0.46, 0.30], [0.10, 0.19, 0.12],
          ];
  const out = new Float32Array(basePatches.length * 3);
  for (let i = 0; i < basePatches.length; i += 1) {
    out[i * 3] = basePatches[i]![0];
    out[i * 3 + 1] = basePatches[i]![1];
    out[i * 3 + 2] = basePatches[i]![2];
  }
  return out;
}

export function solveAwbState(params: Readonly<AwbMagentaParams>) {
  const samples = buildAwbSceneSamples(params.scene);
  const p = params.method === 'grayworld' ? 1 : params.method === 'shades' ? 6 : Infinity;
  const est = isp.estimateIlluminant(samples, p, { dark: 0.01, saturation: 1.01 });
  const gains = isp.whiteBalanceGains(est);

  // Convert estimated illuminant to approximate CIE xy for McCamy CCT readout
  // Account for CMOS native D65 sensor response (0.52, 1.00, 0.65)
  const relR = est[0] / 0.52;
  const relG = est[1] / 1.0;
  const relB = est[2] / 0.65;
  const X = 0.4124 * relR + 0.3576 * relG + 0.1805 * relB;
  const Y = 0.2126 * relR + 0.7152 * relG + 0.0722 * relB;
  const Z = 0.0193 * relR + 0.1192 * relG + 0.9505 * relB;
  const sum = Math.max(1e-6, X + Y + Z);
  const cct_K = Math.max(1800, Math.min(12000, isp.mcCamy_K(X / sum, Y / sum)));

  // Daylight neutral cloud highlight under native CMOS sensitivity [0.52, 1.00, 0.65]
  const nativeWhite: readonly [number, number, number] =
    params.scene === 'tungsten' ? [0.92, 0.78, 0.38] : [0.52, 1.0, 0.65];
  const sim = isp.simulateMagentaHighlight(nativeWhite, params.exposure);
  const rawClipped = sim.raw;
  const wbHighlight =
    params.recovery === 'none'
      ? isp.applyWhiteBalance(rawClipped, gains)
      : isp.recoverHighlight(rawClipped, gains, params.recovery, 0.98, [1, 1, 1]);
  const peak = Math.max(1e-6, wbHighlight[0], wbHighlight[1], wbHighlight[2]);
  const normHighlight: [number, number, number] = [
    wbHighlight[0] / peak,
    wbHighlight[1] / peak,
    wbHighlight[2] / peak,
  ];
  const highlightGR = wbHighlight[1] / Math.max(1e-6, wbHighlight[0]);

  return { est, gains, cct_K, rawClipped, wbHighlight, normHighlight, highlightGR };
}

export const manifest: LabManifest<AwbMagentaParams, AwbMagentaReadouts, I18nKey> = {
  id: 'ch7.awb-magenta',
  code: 'L7.1',
  chapter: 7,
  titleKey: 'lab.ch7.awb.title',
  summaryKey: 'lab.ch7.awb.summary',
  engines: ['gl', 'c2d', 'px'],
  posters: {
    dark: 'posters/ch7.awb-magenta-dark.avif',
    light: 'posters/ch7.awb-magenta-light.avif',
  },
  params: {
    scene: {
      type: 'enum',
      labelKey: 'lab.ch7.awb.param.scene',
      default: 'highlight',
      options: ['tungsten', 'redwall', 'highlight'],
      optionKeys: {
        tungsten: 'lab.ch7.awb.scene.tungsten',
        redwall: 'lab.ch7.awb.scene.redwall',
        highlight: 'lab.ch7.awb.scene.highlight',
      },
    },
    method: {
      type: 'enum',
      labelKey: 'lab.ch7.awb.param.method',
      default: 'shades',
      options: ['grayworld', 'shades', 'maxrgb'],
      optionKeys: {
        grayworld: 'lab.ch7.awb.method.grayworld',
        shades: 'lab.ch7.awb.method.shades',
        maxrgb: 'lab.ch7.awb.method.maxrgb',
      },
    },
    exposure: {
      type: 'number',
      labelKey: 'lab.ch7.awb.param.exposure',
      default: 1.4,
      min: 0.5,
      max: 2.0,
      step: 0.05,
      unit: 'x',
      detents: [0.8, 1.0, 1.4, 1.8],
    },
    recovery: {
      type: 'enum',
      labelKey: 'lab.ch7.awb.param.recovery',
      default: 'none',
      options: ['none', 'clip', 'neutral', 'ratio'],
      optionKeys: {
        none: 'lab.ch7.awb.rec.none',
        clip: 'lab.ch7.awb.rec.clip',
        neutral: 'lab.ch7.awb.rec.neutral',
        ratio: 'lab.ch7.awb.rec.ratio',
      },
    },
  },
  readouts: [
    {
      id: 'gainR',
      labelKey: 'lab.ch7.awb.readout.gainR',
      unit: 'x',
      format: (v) => `${v.toFixed(3)}×`,
      kernel: 'isp/awb#whiteBalanceGains',
      cites: ['finlayson-trezzi-2004'],
    },
    {
      id: 'gainB',
      labelKey: 'lab.ch7.awb.readout.gainB',
      unit: 'x',
      format: (v) => `${v.toFixed(3)}×`,
      kernel: 'isp/awb#whiteBalanceGains',
      cites: ['finlayson-trezzi-2004'],
    },
    {
      id: 'cct_K',
      labelKey: 'lab.ch7.awb.readout.cct',
      unit: 'K',
      format: (v) => `${Math.round(v)} K`,
      kernel: 'isp/awb#mcCamy_K',
      cites: ['mccamy-1992'],
    },
    {
      id: 'highlightGR',
      labelKey: 'lab.ch7.awb.readout.gRatio',
      unit: 'x',
      format: (v) => `${v.toFixed(3)}`,
      kernel: 'isp/awb#simulateMagentaHighlight',
      cites: ['buchsbaum-1980'],
    },
  ],
  presets: [
    {
      id: 'tungsten-2850',
      labelKey: 'lab.ch7.awb.preset.tungsten',
      values: { scene: 'tungsten', method: 'maxrgb', exposure: 0.9, recovery: 'neutral' },
    },
    {
      id: 'redwall-fail',
      labelKey: 'lab.ch7.awb.preset.redwall',
      values: { scene: 'redwall', method: 'grayworld', exposure: 0.9, recovery: 'clip' },
    },
    {
      id: 'magenta-recover',
      labelKey: 'lab.ch7.awb.preset.magenta',
      values: { scene: 'highlight', method: 'maxrgb', exposure: 1.4, recovery: 'ratio' },
    },
  ],
  derive(params) {
    const s = solveAwbState(params);
    return {
      gainR: s.gains[0],
      gainB: s.gains[2],
      cct_K: s.cct_K,
      highlightGR: s.highlightGR,
    };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: true,
  },
};
