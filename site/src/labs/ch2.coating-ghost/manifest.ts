import type { LabManifest } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface CoatingParams {
  coating: 'none' | 'mgf2' | 'qhq';
  thickness_nm: number;
  interfaces: number;
  sunAngle_deg: number;
}

export interface CoatingReadouts {
  r550_pct: number;
  totalTransmission_pct: number;
  ghostPaths: number;
  veilingLoss_ev: number;
}

export function coatingLayersFor(coating: CoatingParams['coating'], thickness_nm: number) {
  if (coating === 'none') return [];
  if (coating === 'mgf2') return [{ n: 1.38, thickness_nm }];
  // Classic 3-layer QHQ broadband AR scaled gently if user tweaks thickness
  const scale = thickness_nm / 99.64;
  return optics.QHQ_550NM.map((l) => ({ n: l.n, thickness_nm: l.thickness_nm * scale }));
}

export const manifest: LabManifest<CoatingParams, CoatingReadouts, I18nKey> = {
  id: 'ch2.coating-ghost',
  code: 'L2.4',
  chapter: 2,
  titleKey: 'lab.ch2.coat.title',
  summaryKey: 'lab.ch2.coat.summary',
  engines: ['c2d', 'gl'],
  posters: {
    dark: 'posters/ch2.coating-ghost-dark.avif',
    light: 'posters/ch2.coating-ghost-light.avif',
  },
  params: {
    coating: {
      type: 'enum',
      labelKey: 'lab.ch2.coat.param.coating',
      default: 'mgf2',
      options: ['none', 'mgf2', 'qhq'],
      optionKeys: {
        none: 'lab.ch2.coat.coat.none',
        mgf2: 'lab.ch2.coat.coat.mgf2',
        qhq: 'lab.ch2.coat.coat.qhq',
      },
    },
    thickness_nm: {
      type: 'number',
      labelKey: 'lab.ch2.coat.param.thickness',
      default: 99.6,
      min: 0,
      max: 200,
      step: 2,
      unit: 'nm',
      detents: [99.6],
    },
    interfaces: {
      type: 'number',
      labelKey: 'lab.ch2.coat.param.interfaces',
      default: 12,
      min: 2,
      max: 20,
      step: 2,
      unit: 'none',
      detents: [8, 12, 20],
    },
    sunAngle_deg: {
      type: 'number',
      labelKey: 'lab.ch2.coat.param.sun',
      default: 14,
      min: -25,
      max: 25,
      step: 1,
      unit: 'deg',
    },
  },
  readouts: [
    {
      id: 'r550_pct',
      labelKey: 'lab.ch2.coat.readout.r550',
      unit: 'pct',
      format: (v) => `${v.toFixed(2)}%`,
      kernel: 'optics/thinFilm#thinFilm',
      cites: ['born-wolf-1999', 'macleod-2018'],
    },
    {
      id: 'totalTransmission_pct',
      labelKey: 'lab.ch2.coat.readout.trans',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'optics/thinFilm#lensTransmission',
      cites: ['macleod-2018'],
    },
    {
      id: 'ghostPaths',
      labelKey: 'lab.ch2.coat.readout.ghosts',
      unit: 'none',
      format: (v) => `${Math.round(v)}`,
      kernel: 'optics/thinFilm#twoReflectionGhosts',
      cites: ['macleod-2018'],
    },
    {
      id: 'veilingLoss_ev',
      labelKey: 'lab.ch2.coat.readout.loss',
      unit: 'EV',
      format: (v) => `-${v.toFixed(2)} EV`,
      kernel: 'optics/thinFilm#lensTransmission',
      cites: ['macleod-2018'],
    },
  ],
  presets: [
    {
      id: 'uncoated-12',
      labelKey: 'lab.ch2.coat.preset.uncoated',
      values: { coating: 'none', thickness_nm: 0, interfaces: 12, sunAngle_deg: 16 },
    },
    {
      id: 'single-mgf2',
      labelKey: 'lab.ch2.coat.preset.mgf2',
      values: { coating: 'mgf2', thickness_nm: 99.6, interfaces: 12, sunAngle_deg: 14 },
    },
    {
      id: 'broadband-qhq',
      labelKey: 'lab.ch2.coat.preset.qhq',
      values: { coating: 'qhq', thickness_nm: 99.6, interfaces: 20, sunAngle_deg: 14 },
    },
  ],
  derive(params) {
    const nSub = data.OPTICAL_GLASS['N-BK7'].nd;
    const layers = coatingLayersFor(params.coating, params.thickness_nm);
    const tf = optics.thinFilm(550, 0, 1.0, nSub, layers);
    const trans = optics.lensTransmission(tf.Ravg, params.interfaces);
    const ghostPaths = (params.interfaces * (params.interfaces - 1)) / 2;
    const veilingLoss_ev = Math.max(0, -Math.log2(Math.max(1e-4, trans)));
    return {
      r550_pct: tf.Ravg * 100,
      totalTransmission_pct: trans * 100,
      ghostPaths,
      veilingLoss_ev,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
