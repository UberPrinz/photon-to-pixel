import type { LabManifest } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface IbisParams {
  focal_mm: number;
  magnification: number;
  pitch_deg: number;
  shift_mm: number;
  ibisOn: boolean;
}

export interface IbisReadouts {
  blurPx: number;
  rotBlur_um: number;
  transBlur_um: number;
  safeShutter: number;
}

const IBIS_CIPA_STOPS = 5.0;

export const manifest: LabManifest<IbisParams, IbisReadouts, I18nKey> = {
  id: 'ch3.ibis-stage',
  code: 'L3.3',
  chapter: 3,
  titleKey: 'lab.ch3.ibis.title',
  summaryKey: 'lab.ch3.ibis.summary',
  engines: ['iso', 'gl'],
  posters: {
    dark: 'posters/ch3.ibis-stage-dark.avif',
    light: 'posters/ch3.ibis-stage-light.avif',
  },
  params: {
    focal_mm: {
      type: 'number',
      labelKey: 'lab.ch3.ibis.param.focal',
      default: 200,
      min: 24,
      max: 300,
      step: 2,
      unit: 'mm',
      detents: [24, 50, 200],
    },
    magnification: {
      type: 'number',
      labelKey: 'lab.ch3.ibis.param.mag',
      default: 0.02,
      min: 0.01,
      max: 1.0,
      step: 0.01,
      unit: 'x',
      detents: [0.02, 0.25, 1.0],
    },
    pitch_deg: {
      type: 'number',
      labelKey: 'lab.ch3.ibis.param.pitch',
      default: 0.12,
      min: 0,
      max: 0.40,
      step: 0.01,
      unit: 'deg',
    },
    shift_mm: {
      type: 'number',
      labelKey: 'lab.ch3.ibis.param.shift',
      default: 0.10,
      min: 0,
      max: 0.80,
      step: 0.02,
      unit: 'mm',
    },
    ibisOn: {
      type: 'bool',
      labelKey: 'lab.ch3.ibis.param.ibis',
      default: true,
    },
  },
  readouts: [
    {
      id: 'blurPx',
      labelKey: 'lab.ch3.ibis.readout.blurPx',
      unit: 'none',
      format: (v) => `${v.toFixed(1)} px`,
      kernel: 'camera/ibisOis#projectFiveAxisShake_um',
      cites: ['cipa-dc011-2015'],
    },
    {
      id: 'rotBlur_um',
      labelKey: 'lab.ch3.ibis.readout.rot',
      unit: 'um',
      format: (v) => `${v.toFixed(0)} µm`,
      kernel: 'camera/ibisOis#angularShake_um',
      cites: ['cipa-dc011-2015'],
    },
    {
      id: 'transBlur_um',
      labelKey: 'lab.ch3.ibis.readout.trans',
      unit: 'um',
      format: (v) => `${v.toFixed(0)} µm`,
      kernel: 'camera/ibisOis#translationShake_um',
      cites: ['cipa-dc011-2015'],
    },
    {
      id: 'safeShutter',
      labelKey: 'lab.ch3.ibis.readout.shutter',
      unit: 's',
      format: (v) => (v < 0.5 ? `1/${Math.max(1, Math.round(1 / v))} s` : `${v.toFixed(2)} s`),
      kernel: 'camera/ibisOis#stabilizedExposure_s',
      cites: ['cipa-dc011-2015'],
    },
  ],
  presets: [
    {
      id: 'tele-200',
      labelKey: 'lab.ch3.ibis.preset.tele',
      values: { focal_mm: 200, magnification: 0.02, pitch_deg: 0.15, shift_mm: 0.10, ibisOn: false },
    },
    {
      id: 'macro-1x',
      labelKey: 'lab.ch3.ibis.preset.macro',
      values: { focal_mm: 90, magnification: 1.0, pitch_deg: 0.02, shift_mm: 0.50, ibisOn: false },
    },
    {
      id: 'ibis-5stops',
      labelKey: 'lab.ch3.ibis.preset.ibis5',
      values: { focal_mm: 200, magnification: 0.02, pitch_deg: 0.15, shift_mm: 0.25, ibisOn: true },
    },
  ],
  derive(params) {
    const rotBlur_um = camera.angularShake_um(params.pitch_deg, params.focal_mm, params.magnification);
    const transBlur_um = camera.translationShake_um(params.shift_mm, params.magnification);
    const attenuation = params.ibisOn ? 1 / (2 ** IBIS_CIPA_STOPS) : 1.0;
    const residual_um = (rotBlur_um + transBlur_um) * attenuation;
    const blurPx = residual_um / REFERENCE_SHOT.pixelPitch_um;
    const tOff = 1 / Math.max(24, params.focal_mm);
    const safeShutter = params.ibisOn ? camera.stabilizedExposure_s(tOff, IBIS_CIPA_STOPS) : tOff;
    return {
      blurPx,
      rotBlur_um,
      transBlur_um,
      safeShutter,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
