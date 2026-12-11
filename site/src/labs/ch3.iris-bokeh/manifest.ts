import type { LabManifest } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface IrisBokehParams {
  blades: number;
  fNumber: number;
  roundness: number;
  spherical: number;
}

export interface IrisBokehReadouts {
  spikesCount: number;
  dof_m: number;
  tStop: number;
  hyperfocal_m: number;
}

export const manifest: LabManifest<IrisBokehParams, IrisBokehReadouts, I18nKey> = {
  id: 'ch3.iris-bokeh',
  code: 'L3.1',
  chapter: 3,
  titleKey: 'lab.ch3.iris.title',
  summaryKey: 'lab.ch3.iris.summary',
  engines: ['iso', 'gl', 'px'],
  posters: {
    dark: 'posters/ch3.iris-bokeh-dark.avif',
    light: 'posters/ch3.iris-bokeh-light.avif',
  },
  params: {
    blades: {
      type: 'number',
      labelKey: 'lab.ch3.iris.param.blades',
      default: 9,
      min: 5,
      max: 11,
      step: 1,
      unit: 'none',
      detents: [6, 8, 9],
    },
    fNumber: {
      type: 'number',
      labelKey: 'lab.ch3.iris.param.fNumber',
      default: 2.0,
      min: 1.4,
      max: 16.0,
      step: 0.2,
      unit: 'none',
      detents: [1.4, 2.0, 8.0, 16.0],
    },
    roundness: {
      type: 'number',
      labelKey: 'lab.ch3.iris.param.roundness',
      default: 0.35,
      min: 0,
      max: 1,
      step: 0.05,
      unit: 'none',
      detents: [0, 0.35, 0.9],
    },
    spherical: {
      type: 'number',
      labelKey: 'lab.ch3.iris.param.spherical',
      default: -0.5,
      min: -1.0,
      max: 1.0,
      step: 0.1,
      unit: 'none',
      detents: [-0.8, 0, 0.8],
    },
  },
  readouts: [
    {
      id: 'spikesCount',
      labelKey: 'lab.ch3.iris.readout.spikes',
      unit: 'none',
      format: (v) => `${Math.round(v)}`,
      kernel: 'camera/apertureDof#starburstCount',
      cites: ['ray-2002', 'goodman-2017'],
    },
    {
      id: 'dof_m',
      labelKey: 'lab.ch3.iris.readout.dof',
      unit: 'm',
      format: (v) => (!Number.isFinite(v) ? '∞' : `${v.toFixed(2)} m`),
      kernel: 'camera/apertureDof#depthOfField_mm',
      cites: ['ray-2002'],
    },
    {
      id: 'tStop',
      labelKey: 'lab.ch3.iris.readout.tstop',
      unit: 'none',
      format: (v) => `T${v.toFixed(2)}`,
      kernel: 'camera/apertureDof#tStop',
      cites: ['ray-2002'],
    },
    {
      id: 'hyperfocal_m',
      labelKey: 'lab.ch3.iris.readout.hyper',
      unit: 'm',
      format: (v) => `${v.toFixed(1)} m`,
      kernel: 'camera/apertureDof#hyperfocal_mm',
      cites: ['ray-2002'],
    },
  ],
  presets: [
    {
      id: 'odd-9-18',
      labelKey: 'lab.ch3.iris.preset.odd9',
      values: { blades: 9, fNumber: 11.0, roundness: 0.05, spherical: 0.0 },
    },
    {
      id: 'even-8-8',
      labelKey: 'lab.ch3.iris.preset.even8',
      values: { blades: 8, fNumber: 11.0, roundness: 0.05, spherical: 0.0 },
    },
    {
      id: 'bubble-bokeh',
      labelKey: 'lab.ch3.iris.preset.bubble',
      values: { blades: 9, fNumber: 1.4, roundness: 0.85, spherical: 0.9 },
    },
  ],
  derive(params) {
    const coc = camera.circleOfConfusion_mm(REFERENCE_SHOT.sensorWidth_mm, REFERENCE_SHOT.sensorHeight_mm, 1500);
    const dof = camera.depthOfField_mm(REFERENCE_SHOT.focalLength_mm, params.fNumber, coc, 3000);
    const spikesCount = camera.starburstCount(Math.round(params.blades));
    const tStopVal = camera.tStop(params.fNumber, 0.86);
    return {
      spikesCount,
      dof_m: Number.isFinite(dof.DoF_mm) ? dof.DoF_mm / 1000 : Infinity,
      tStop: tStopVal,
      hyperfocal_m: dof.H_mm / 1000,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: true,
  },
};
