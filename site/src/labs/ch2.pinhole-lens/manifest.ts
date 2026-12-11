import type { LabManifest } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface PinholeParams {
  mode: 'pinhole' | 'lens';
  diameter_mm: number;
  focal_mm: number;
  wavelength_nm: number;
}

export interface PinholeReadouts {
  geoBlur_um: number;
  diffBlur_um: number;
  optDiameter_mm: number;
  lightGain_stops: number;
}

export const manifest: LabManifest<PinholeParams, PinholeReadouts, I18nKey> = {
  id: 'ch2.pinhole-lens',
  code: 'L2.1',
  chapter: 2,
  titleKey: 'lab.ch2.pinhole.title',
  summaryKey: 'lab.ch2.pinhole.summary',
  engines: ['iso', 'c2d'],
  params: {
    mode: {
      type: 'enum',
      labelKey: 'lab.ch2.pinhole.param.mode',
      default: 'pinhole',
      options: ['pinhole', 'lens'],
      optionKeys: {
        pinhole: 'lab.ch2.pinhole.mode.pinhole',
        lens: 'lab.ch2.pinhole.mode.lens',
      },
    },
    diameter_mm: {
      type: 'number',
      labelKey: 'lab.ch2.pinhole.param.diameter',
      default: 0.32,
      min: 0.08,
      max: 2.0,
      step: 0.02,
      unit: 'mm',
      detents: [0.12, 0.32, 1.2],
    },
    focal_mm: {
      type: 'number',
      labelKey: 'lab.ch2.pinhole.param.focal',
      default: 50,
      min: 24,
      max: 100,
      step: 1,
      unit: 'mm',
      detents: [35, 50, 85],
    },
    wavelength_nm: {
      type: 'number',
      labelKey: 'lab.ch2.pinhole.param.wavelength',
      default: 550,
      min: 450,
      max: 650,
      step: 10,
      unit: 'nm',
      detents: [450, 550, 650],
    },
  },
  readouts: [
    {
      id: 'geoBlur_um',
      labelKey: 'lab.ch2.pinhole.readout.geo',
      unit: 'um',
      format: (v) => `${v.toFixed(0)} µm`,
      kernel: 'optics/pinhole#pinholeBlur_mm',
      cites: ['rayleigh-1891'],
    },
    {
      id: 'diffBlur_um',
      labelKey: 'lab.ch2.pinhole.readout.diff',
      unit: 'um',
      format: (v) => `${v.toFixed(1)} µm`,
      kernel: 'optics/pinhole#pinholeBlur_mm',
      cites: ['rayleigh-1891'],
    },
    {
      id: 'optDiameter_mm',
      labelKey: 'lab.ch2.pinhole.readout.opt',
      unit: 'mm',
      format: (v) => `${v.toFixed(3)} mm`,
      kernel: 'optics/pinhole#rayleighPinholeDiameter_mm',
      cites: ['rayleigh-1891'],
    },
    {
      id: 'lightGain_stops',
      labelKey: 'lab.ch2.pinhole.readout.gain',
      unit: 'stops',
      format: (v) => (Math.abs(v) < 0.05 ? '0.0 EV (f/2)' : `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`),
      kernel: 'optics/pinhole#pinholeBlur_mm',
      cites: ['rayleigh-1891'],
    },
  ],
  presets: [
    {
      id: 'too-wide',
      labelKey: 'lab.ch2.pinhole.preset.wide',
      values: { mode: 'pinhole', diameter_mm: 1.4, focal_mm: 50, wavelength_nm: 550 },
    },
    {
      id: 'too-tiny',
      labelKey: 'lab.ch2.pinhole.preset.tiny',
      values: { mode: 'pinhole', diameter_mm: 0.10, focal_mm: 50, wavelength_nm: 550 },
    },
    {
      id: 'rayleigh-opt',
      labelKey: 'lab.ch2.pinhole.preset.opt',
      values: { mode: 'pinhole', diameter_mm: 0.32, focal_mm: 50, wavelength_nm: 550 },
    },
  ],
  derive(params) {
    const optDiameter_mm = optics.rayleighPinholeDiameter_mm(params.focal_mm, params.wavelength_nm);
    if (params.mode === 'lens') {
      // f/2 glass lens at focal_mm: aperture diameter = focal_mm / 2
      const lensAiryDiameter_um = 2 * optics.airyRadius_um(params.wavelength_nm, 2.0);
      return {
        geoBlur_um: 0,
        diffBlur_um: lensAiryDiameter_um,
        optDiameter_mm,
        lightGain_stops: 0,
      };
    }
    const blur = optics.pinholeBlur_mm(params.diameter_mm, params.focal_mm, params.wavelength_nm);
    const fStopPinhole = params.focal_mm / params.diameter_mm;
    const lightGain_stops = -2 * Math.log2(fStopPinhole / 2.0);
    return {
      geoBlur_um: blur.geometric_mm * 1000,
      diffBlur_um: blur.diffraction_mm * 1000,
      optDiameter_mm,
      lightGain_stops,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: false,
  },
};
