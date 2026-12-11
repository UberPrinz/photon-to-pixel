import type { LabManifest } from '@ptp/lab-contract';
import { optics, REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface AiryMtfParams {
  fNumber: number;
  wavelength_nm: number;
  pitch_um: number;
  mode: 'airy' | 'pair';
}

export interface AiryMtfReadouts {
  airyRadius_um: number;
  cutoff_lpmm: number;
  mtf30_pct: number;
  diskToPixel: number;
  photonEnergy_eV: number;
}

export const manifest: LabManifest<AiryMtfParams, AiryMtfReadouts, I18nKey> = {
  id: 'ch2.airy-mtf',
  code: 'L2.5',
  chapter: 2,
  titleKey: 'lab.ch2.airy.title',
  summaryKey: 'lab.ch2.airy.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch2.airy-mtf-dark.avif',
    light: 'posters/ch2.airy-mtf-light.avif',
  },
  params: {
    fNumber: {
      type: 'number',
      labelKey: 'lab.ch2.airy.param.fNumber',
      default: REFERENCE_SHOT.fNumber,
      min: 1.4,
      max: 22,
      step: 0.2,
      unit: 'none',
      detents: [1.4, 2.0, 5.6, 11, 22],
    },
    wavelength_nm: {
      type: 'number',
      labelKey: 'lab.ch2.airy.param.wavelength',
      default: 550,
      min: 400,
      max: 700,
      step: 5,
      unit: 'nm',
      detents: [450, 550, 650],
    },
    pitch_um: {
      type: 'number',
      labelKey: 'lab.ch2.airy.param.pitch',
      default: REFERENCE_SHOT.pixelPitch_um,
      min: 1.2,
      max: 6.0,
      step: 0.1,
      unit: 'um',
      detents: [1.2, 4.3],
    },
    mode: {
      type: 'enum',
      labelKey: 'lab.ch2.airy.param.mode',
      default: 'airy',
      options: ['airy', 'pair'],
      optionKeys: {
        airy: 'lab.ch2.airy.mode.airy',
        pair: 'lab.ch2.airy.mode.pair',
      },
    },
  },
  readouts: [
    {
      id: 'airyRadius_um',
      labelKey: 'lab.ch2.airy.readout.r1',
      unit: 'um',
      format: (v) => `${v.toFixed(2)} µm`,
      kernel: 'optics/diffractionMtf#airyRadius_um',
      cites: ['rayleigh-1879'],
    },
    {
      id: 'cutoff_lpmm',
      labelKey: 'lab.ch2.airy.readout.cutoff',
      unit: 'lp/mm',
      format: (v) => `${v.toFixed(1)} lp/mm`,
      kernel: 'optics/diffractionMtf#diffractionCutoff_lp_mm',
      cites: ['goodman-2017'],
    },
    {
      id: 'mtf30_pct',
      labelKey: 'lab.ch2.airy.readout.mtf30',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'optics/diffractionMtf#diffractionMtf',
      cites: ['goodman-2017', 'nasse-2008'],
    },
    {
      id: 'diskToPixel',
      labelKey: 'lab.ch2.airy.readout.ratio',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'optics/diffractionMtf#airyRadius_um',
      cites: ['rayleigh-1879'],
    },
  ],
  presets: [
    {
      id: 'wide-f14',
      labelKey: 'lab.ch2.airy.preset.f14',
      values: { fNumber: 1.4, wavelength_nm: 550, pitch_um: 4.3, mode: 'airy' },
    },
    {
      id: 'sweet-f56',
      labelKey: 'lab.ch2.airy.preset.f56',
      values: { fNumber: 5.6, wavelength_nm: 550, pitch_um: 4.3, mode: 'airy' },
    },
    {
      id: 'diffraction-f22',
      labelKey: 'lab.ch2.airy.preset.f22',
      values: { fNumber: 22, wavelength_nm: 550, pitch_um: 4.3, mode: 'pair' },
    },
  ],
  derive(params) {
    const pitch_um = params.pitch_um ?? REFERENCE_SHOT.pixelPitch_um;
    const airyRadius_um = optics.airyRadius_um(params.wavelength_nm, params.fNumber);
    const cutoff_lpmm = optics.diffractionCutoff_lp_mm(params.wavelength_nm, params.fNumber);
    const mtf30_pct = optics.diffractionMtf(30, params.wavelength_nm, params.fNumber);
    const diskToPixel = (2 * airyRadius_um) / pitch_um;
    const photonEnergy_eV = optics.photonEnergy_eV(params.wavelength_nm);
    return {
      airyRadius_um,
      cutoff_lpmm,
      mtf30_pct,
      diskToPixel,
      photonEnergy_eV,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
