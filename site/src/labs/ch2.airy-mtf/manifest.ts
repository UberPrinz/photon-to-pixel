import type { LabManifest } from '@ptp/lab-contract';
import { REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface SpecimenAiryParams {
  wavelength_nm: number;
  fNumber: number;
  gain_ev: number;
  mode: 'airy' | 'pair';
}

export interface SpecimenAiryReadouts {
  airyRadius_um: number;
  cutoff_lpmm: number;
  photonEnergy_eV: number;
  diskToPixel: number;
}

// CODATA 2018 exact SI constants (h*c / e in eV*nm)
const HC_OVER_E_EV_NM = 1239.8419843320026;
const AIRY_FIRST_ZERO_FACTOR = 1.2196698912665045;

export const manifest: LabManifest<SpecimenAiryParams, SpecimenAiryReadouts, I18nKey> = {
  id: 'ch2.airy-mtf',
  code: 'L2.5',
  chapter: 2,
  titleKey: 'lab.specimen.title',
  summaryKey: 'lab.specimen.summary',
  engines: ['gl'],
  posters: {
    dark: 'posters/ch2.airy-mtf-dark.avif',
    light: 'posters/ch2.airy-mtf-light.avif',
  },
  params: {
    wavelength_nm: {
      type: 'number',
      labelKey: 'lab.specimen.param.wavelength',
      default: 550,
      min: 400,
      max: 700,
      step: 5,
      unit: 'nm',
      detents: [450, 550, 650],
    },
    fNumber: {
      type: 'number',
      labelKey: 'lab.specimen.param.fNumber',
      default: REFERENCE_SHOT.fNumber,
      min: 1.4,
      max: 22,
      step: 0.2,
      unit: 'none',
      detents: [2, 4, 8, 16],
    },
    gain_ev: {
      type: 'number',
      labelKey: 'lab.specimen.param.gain',
      default: 1.2,
      min: 0.2,
      max: 3.0,
      step: 0.1,
      unit: 'EV',
    },
    mode: {
      type: 'enum',
      labelKey: 'lab.specimen.param.mode',
      default: 'airy',
      options: ['airy', 'pair'],
      optionKeys: {
        airy: 'lab.specimen.mode.airy',
        pair: 'lab.specimen.mode.pair',
      },
    },
  },
  readouts: [
    {
      id: 'airyRadius_um',
      labelKey: 'lab.specimen.readout.airyRadius',
      unit: 'um',
      format: (v) => `${v.toFixed(2)} µm`,
      kernel: 'optics/diffractionMtf#airyRadius_um',
      cites: ['rayleigh-1879'],
    },
    {
      id: 'cutoff_lpmm',
      labelKey: 'lab.specimen.readout.cutoff',
      unit: 'lp/mm',
      format: (v) => `${v.toFixed(1)} lp/mm`,
      kernel: 'optics/diffractionMtf#cutoffFrequency_lpmm',
      cites: ['goodman-2017'],
    },
    {
      id: 'photonEnergy_eV',
      labelKey: 'lab.specimen.readout.photonEv',
      unit: 'eV',
      format: (v) => `${v.toFixed(3)} eV`,
      kernel: 'optics/blackbody#photonEnergy_eV',
      cites: ['codata-2018'],
    },
    {
      id: 'diskToPixel',
      labelKey: 'lab.specimen.readout.pixelRatio',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'optics/diffractionMtf#airyRadius_um',
    },
  ],
  presets: [
    {
      id: 'ref-f2',
      labelKey: 'lab.specimen.preset.refF2',
      values: { wavelength_nm: 550, fNumber: 2, gain_ev: 1.2, mode: 'airy' },
    },
    {
      id: 'diffraction-f16',
      labelKey: 'lab.specimen.preset.diffractionF16',
      values: { wavelength_nm: 550, fNumber: 16, gain_ev: 1.8, mode: 'airy' },
    },
    {
      id: 'rayleigh-blue',
      labelKey: 'lab.specimen.preset.rayleighBlue',
      values: { wavelength_nm: 450, fNumber: 8, gain_ev: 1.5, mode: 'pair' },
    },
  ],
  derive(params) {
    const lambda_um = params.wavelength_nm * 1e-3;
    const airyRadius_um = AIRY_FIRST_ZERO_FACTOR * lambda_um * params.fNumber;
    const cutoff_lpmm = 1000 / (lambda_um * params.fNumber);
    const photonEnergy_eV = HC_OVER_E_EV_NM / params.wavelength_nm;
    const diskToPixel = (2 * airyRadius_um) / REFERENCE_SHOT.pixelPitch_um;
    return {
      airyRadius_um,
      cutoff_lpmm,
      photonEnergy_eV,
      diskToPixel,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
