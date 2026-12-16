import type { LabManifest } from '@ptp/lab-contract';
import { camera, data } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type PixelArch = 'bsi' | 'fsi' | 'stacked';

export interface PixelStackParams {
  wavelength_nm: number;
  imageHeight_mm: number;
  arch: PixelArch;
  cdsEnabled: boolean;
}

export interface PixelStackReadouts {
  absDepth_um: number;
  absorbed3um_pct: number;
  craShift_nm: number;
  resetNoise_e: number;
}

const EXIT_PUPIL_MM = 45.0;
const STACK_HEIGHT_UM = 2.0;
const STACK_INDEX = 1.5;
const SI_THICKNESS_UM = 3.0;
const FD_CAP_FF = 2.0;
const TEMP_K = 300.0;

export const manifest: LabManifest<PixelStackParams, PixelStackReadouts, I18nKey> = {
  id: 'ch5.pixel-stack-cds',
  code: 'L5.1',
  chapter: 5,
  titleKey: 'lab.ch5.cmos.title',
  summaryKey: 'lab.ch5.cmos.summary',
  engines: ['iso', 'gl', 'c2d'],
  posters: {
    dark: 'posters/ch5.pixel-stack-cds-dark.avif',
    light: 'posters/ch5.pixel-stack-cds-light.avif',
  },
  params: {
    wavelength_nm: {
      type: 'number',
      labelKey: 'lab.ch5.cmos.param.wavelength',
      default: 550,
      min: 420,
      max: 680,
      step: 10,
      unit: 'nm',
      detents: [450, 550, 650],
    },
    imageHeight_mm: {
      type: 'number',
      labelKey: 'lab.ch5.cmos.param.imageH',
      default: 0,
      min: 0,
      max: 21.6,
      step: 0.6,
      unit: 'mm',
      detents: [0, 12.0, 21.6],
    },
    arch: {
      type: 'enum',
      labelKey: 'lab.ch5.cmos.param.arch',
      default: 'bsi',
      options: ['bsi', 'fsi', 'stacked'],
      optionKeys: {
        bsi: 'lab.ch5.cmos.arch.bsi',
        fsi: 'lab.ch5.cmos.arch.fsi',
        stacked: 'lab.ch5.cmos.arch.stacked',
      },
    },
    cdsEnabled: {
      type: 'bool',
      labelKey: 'lab.ch5.cmos.param.cds',
      default: true,
    },
  },
  readouts: [
    {
      id: 'absDepth_um',
      labelKey: 'lab.ch5.cmos.readout.depth',
      unit: 'um',
      format: (v) => `${v.toFixed(2)} µm`,
      kernel: 'camera/cmosPixel#siliconAbsorptionDepth_um',
      cites: ['green-2008'],
    },
    {
      id: 'absorbed3um_pct',
      labelKey: 'lab.ch5.cmos.readout.abs3',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'camera/cmosPixel#siliconAbsorbedFraction',
      cites: ['green-2008'],
    },
    {
      id: 'craShift_nm',
      labelKey: 'lab.ch5.cmos.readout.shift',
      unit: 'nm',
      format: (v) => `${v.toFixed(0)} nm`,
      kernel: 'camera/cmosPixel#microlensShift',
      cites: ['nakamura-2005'],
    },
    {
      id: 'resetNoise_e',
      labelKey: 'lab.ch5.cmos.readout.ktc',
      unit: 'e-',
      format: (v) => `${v.toFixed(1)} e⁻`,
      kernel: 'camera/cmosPixel#fourTransistorReadout',
      cites: ['fossum-hondongwa-2014'],
    },
  ],
  presets: [
    {
      id: 'blue-450',
      labelKey: 'lab.ch5.cmos.preset.blue',
      values: { wavelength_nm: 450, imageHeight_mm: 0, arch: 'bsi', cdsEnabled: true },
    },
    {
      id: 'red-650',
      labelKey: 'lab.ch5.cmos.preset.red',
      values: { wavelength_nm: 650, imageHeight_mm: 21.6, arch: 'stacked', cdsEnabled: true },
    },
    {
      id: 'cds-off',
      labelKey: 'lab.ch5.cmos.preset.cdsOff',
      values: { wavelength_nm: 550, imageHeight_mm: 0, arch: 'bsi', cdsEnabled: false },
    },
  ],
  derive(params) {
    const alpha = data.siliconAbsorptionCoefficient_cm_inv(params.wavelength_nm);
    const absDepth_um = camera.siliconAbsorptionDepth_um(alpha);
    const fsiPenalty = params.arch === 'fsi' ? 0.68 : params.arch === 'stacked' ? 1.0 : 0.96;
    const absorbed3um_pct = camera.siliconAbsorbedFraction(alpha, SI_THICKNESS_UM) * 100 * fsiPenalty;

    const ml = camera.microlensShift(params.imageHeight_mm, EXIT_PUPIL_MM, STACK_HEIGHT_UM, STACK_INDEX);

    // 4T-APS kTC reset noise on 2 fF FD node: sqrt(kT/C) / CG ~ 18.0 e-; CDS cancels kTC completely leaving ~1.1 e- SF noise
    const ktc_V = camera.resetNoise_V(TEMP_K, FD_CAP_FF);
    const cg_V_per_e = camera.conversionGain_uV_per_e(FD_CAP_FF) * 1e-6;
    const ktc_e = ktc_V / cg_V_per_e;
    const readout = camera.fourTransistorReadout(100, FD_CAP_FF, 2.8, 0.05, ktc_V, 0.00008, -0.00004);
    const cdsResidual_e = Math.abs(readout.cds_V - 100 * cg_V_per_e) / cg_V_per_e;
    const resetNoise_e = params.cdsEnabled ? Math.max(1.1, cdsResidual_e) : ktc_e;

    return {
      absDepth_um,
      absorbed3um_pct,
      craShift_nm: ml.shift_exact_nm,
      resetNoise_e,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
