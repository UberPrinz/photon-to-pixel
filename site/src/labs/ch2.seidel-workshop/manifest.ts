import type { LabManifest } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface SeidelParams {
  spherical_um: number;
  coma_um: number;
  astigmatism_um: number;
  asphere: boolean;
  glassPair: 'achromat' | 'apo';
}

export interface SeidelReadouts {
  wavefrontRms_waves: number;
  strehlRatio: number;
  secondarySpectrum_um: number;
  asphereSag_um: number;
}

export const manifest: LabManifest<SeidelParams, SeidelReadouts, I18nKey> = {
  id: 'ch2.seidel-workshop',
  code: 'L2.3',
  chapter: 2,
  titleKey: 'lab.ch2.seidel.title',
  summaryKey: 'lab.ch2.seidel.summary',
  engines: ['gl'],
  posters: {
    dark: 'posters/ch2.seidel-workshop-dark.avif',
    light: 'posters/ch2.seidel-workshop-light.avif',
  },
  params: {
    spherical_um: {
      type: 'number',
      labelKey: 'lab.ch2.seidel.param.spherical',
      default: 0.9,
      min: 0,
      max: 2.4,
      step: 0.05,
      unit: 'um',
      detents: [0, 0.9, 1.8],
    },
    coma_um: {
      type: 'number',
      labelKey: 'lab.ch2.seidel.param.coma',
      default: 0.0,
      min: 0,
      max: 2.4,
      step: 0.05,
      unit: 'um',
      detents: [0, 1.4],
    },
    astigmatism_um: {
      type: 'number',
      labelKey: 'lab.ch2.seidel.param.astig',
      default: 0.0,
      min: 0,
      max: 2.4,
      step: 0.05,
      unit: 'um',
    },
    asphere: {
      type: 'bool',
      labelKey: 'lab.ch2.seidel.param.asphere',
      default: false,
    },
    glassPair: {
      type: 'enum',
      labelKey: 'lab.ch2.seidel.param.glass',
      default: 'achromat',
      options: ['achromat', 'apo'],
      optionKeys: {
        achromat: 'lab.ch2.seidel.glass.ach',
        apo: 'lab.ch2.seidel.glass.apo',
      },
    },
  },
  readouts: [
    {
      id: 'wavefrontRms_waves',
      labelKey: 'lab.ch2.seidel.readout.rms',
      unit: 'none',
      format: (v) => `${v.toFixed(2)} λ`,
      kernel: 'optics/seidel#seidelRms_um',
      cites: ['smith-2008'],
    },
    {
      id: 'strehlRatio',
      labelKey: 'lab.ch2.seidel.readout.strehl',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'optics/seidel#seidelRms_um',
      cites: ['born-wolf-1999'],
    },
    {
      id: 'secondarySpectrum_um',
      labelKey: 'lab.ch2.seidel.readout.sec',
      unit: 'um',
      format: (v) => `${v.toFixed(1)} µm`,
      kernel: 'optics/seidel#chromaticDoubletFocus_mm',
      cites: ['malitson-1963', 'smith-2008'],
    },
    {
      id: 'asphereSag_um',
      labelKey: 'lab.ch2.seidel.readout.sag',
      unit: 'um',
      format: (v) => `${v.toFixed(1)} µm`,
      kernel: 'optics/seidel#asphereSag_mm',
      cites: ['smith-2008'],
    },
  ],
  presets: [
    {
      id: 'spherical',
      labelKey: 'lab.ch2.seidel.preset.sph',
      values: { spherical_um: 1.6, coma_um: 0.0, astigmatism_um: 0.0, asphere: false, glassPair: 'achromat' },
    },
    {
      id: 'coma-seagull',
      labelKey: 'lab.ch2.seidel.preset.coma',
      values: { spherical_um: 0.15, coma_um: 1.8, astigmatism_um: 0.35, asphere: false, glassPair: 'achromat' },
    },
    {
      id: 'asphere-apo',
      labelKey: 'lab.ch2.seidel.preset.apo',
      values: { spherical_um: 0.6, coma_um: 0.1, astigmatism_um: 0.05, asphere: true, glassPair: 'apo' },
    },
  ],
  derive(params) {
    const effSph = params.asphere ? params.spherical_um * 0.12 : params.spherical_um;
    const rms_um = optics.seidelRms_um(0.8, {
      spherical_um: effSph,
      coma_um: params.coma_um,
      astigmatism_um: params.astigmatism_um,
      fieldCurvature_um: 0,
      distortion_um: 0,
    });
    const wavefrontRms_waves = rms_um / 0.55;
    // Maréchal approximation for Strehl ratio S ≈ exp(-(2π σ_λ)^2)
    const strehlRatio = Math.exp(-((2 * Math.PI * wavefrontRms_waves) ** 2));

    // Compare 50 mm Achromat (N-BK7 + N-F2) vs Fluorite APO (CaF2 + N-BAF10 + N-SF5) at g-line (435.8 nm) vs F-line
    const focusG = params.glassPair === 'apo'
      ? optics.chromaticTripletFocus_mm(50, data.FLUORITE_APO_50MM.glasses, data.FRAUNHOFER_nm.g)
      : optics.chromaticDoubletFocus_mm(50, data.ACHROMAT_50MM.positive, data.ACHROMAT_50MM.negative, data.FRAUNHOFER_nm.g);
    const focusF = params.glassPair === 'apo'
      ? optics.chromaticTripletFocus_mm(50, data.FLUORITE_APO_50MM.glasses, data.FRAUNHOFER_nm.F)
      : optics.chromaticDoubletFocus_mm(50, data.ACHROMAT_50MM.positive, data.ACHROMAT_50MM.negative, data.FRAUNHOFER_nm.F);
    const secondarySpectrum_um = Math.abs(focusG - focusF) * 1000;

    // Edge asphere departure at r = 12 mm for a 50 mm front element
    const sphereSag = optics.asphereSag_mm(12, 29.475);
    const asphSag = optics.asphereSag_mm(12, 29.475, { conic: -0.65, A4_mm3_inv: -2.2e-6 });
    const asphereSag_um = params.asphere ? Math.abs(asphSag - sphereSag) * 1000 : 0;

    return {
      wavefrontRms_waves,
      strehlRatio,
      secondarySpectrum_um,
      asphereSag_um,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
