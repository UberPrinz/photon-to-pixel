import type { LabManifest } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface DoubleGaussParams {
  fNumber: number;
  field_deg: number;
  defocus_mm: number;
  spectrum: 'd-line' | 'rgb';
}

export interface DoubleGaussReadouts {
  efl_mm: number;
  lsa_um: number;
  chromaFc_um: number;
  vignetting_pct: number;
}

export const manifest: LabManifest<DoubleGaussParams, DoubleGaussReadouts, I18nKey> = {
  id: 'ch2.raytrace-double-gauss',
  code: 'L2.2',
  chapter: 2,
  titleKey: 'lab.ch2.dg.title',
  summaryKey: 'lab.ch2.dg.summary',
  engines: ['gl', 'c2d', 'px'],
  posters: {
    dark: 'posters/ch2.raytrace-double-gauss-dark.avif',
    light: 'posters/ch2.raytrace-double-gauss-light.avif',
  },
  params: {
    fNumber: {
      type: 'number',
      labelKey: 'lab.ch2.dg.param.fNumber',
      default: 2.0,
      min: 2.0,
      max: 16.0,
      step: 0.2,
      unit: 'none',
      detents: [2.0, 2.8, 5.6, 11],
    },
    field_deg: {
      type: 'number',
      labelKey: 'lab.ch2.dg.param.field',
      default: 0,
      min: 0,
      max: 20,
      step: 1,
      unit: 'deg',
      detents: [0, 10, 18],
    },
    defocus_mm: {
      type: 'number',
      labelKey: 'lab.ch2.dg.param.defocus',
      default: 0,
      min: -1.5,
      max: 1.5,
      step: 0.05,
      unit: 'mm',
      detents: [0],
    },
    spectrum: {
      type: 'enum',
      labelKey: 'lab.ch2.dg.param.spectrum',
      default: 'rgb',
      options: ['d-line', 'rgb'],
      optionKeys: {
        'd-line': 'lab.ch2.dg.spec.dline',
        rgb: 'lab.ch2.dg.spec.rgb',
      },
    },
  },
  readouts: [
    {
      id: 'efl_mm',
      labelKey: 'lab.ch2.dg.readout.efl',
      unit: 'mm',
      format: (v) => `${v.toFixed(2)} mm`,
      kernel: 'optics/doubleGauss#doubleGaussParaxial',
      cites: ['tronnier-1954', 'kolb-1995'],
    },
    {
      id: 'lsa_um',
      labelKey: 'lab.ch2.dg.readout.lsa',
      unit: 'um',
      format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)} µm`,
      kernel: 'optics/doubleGauss#doubleGaussAxial',
      cites: ['tronnier-1954', 'schott-2023'],
    },
    {
      id: 'chromaFc_um',
      labelKey: 'lab.ch2.dg.readout.chroma',
      unit: 'um',
      format: (v) => `${v.toFixed(1)} µm`,
      kernel: 'optics/doubleGauss#doubleGaussParaxial',
      cites: ['schott-2023'],
    },
    {
      id: 'vignetting_pct',
      labelKey: 'lab.ch2.dg.readout.vig',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'optics/doubleGauss#catEyeVignetting',
      cites: ['kolb-1995'],
    },
  ],
  presets: [
    {
      id: 'wide-open-f2',
      labelKey: 'lab.ch2.dg.preset.f2',
      values: { fNumber: 2.0, field_deg: 0, defocus_mm: 0, spectrum: 'rgb' },
    },
    {
      id: 'cat-eye-18',
      labelKey: 'lab.ch2.dg.preset.cateye',
      values: { fNumber: 2.0, field_deg: 18, defocus_mm: 0, spectrum: 'rgb' },
    },
    {
      id: 'stopped-f56',
      labelKey: 'lab.ch2.dg.preset.f56',
      values: { fNumber: 5.6, field_deg: 10, defocus_mm: 0, spectrum: 'rgb' },
    },
  ],
  derive(params) {
    const parD = optics.doubleGaussParaxial(data.FRAUNHOFER_nm.d);
    const parF = optics.doubleGaussParaxial(data.FRAUNHOFER_nm.F);
    const parC = optics.doubleGaussParaxial(data.FRAUNHOFER_nm.C);
    const marginalH = Math.min(12.0, (parD.EFL_mm / (2 * params.fNumber)));
    const axial = optics.doubleGaussAxial(marginalH, data.FRAUNHOFER_nm.d);
    const cos4 = optics.naturalVignetting(params.field_deg);
    const stopRatio = Math.min(1, 2.0 / params.fNumber);
    const catEye = optics.catEyeVignetting(params.field_deg, 32.04, 12.6 * stopRatio + 12.6 * (1 - stopRatio) * 0.2, 10.0 * stopRatio + 10.0 * (1 - stopRatio) * 0.2);
    return {
      efl_mm: parD.EFL_mm,
      lsa_um: (axial.LSA_mm ?? 0) * 1000,
      chromaFc_um: Math.abs(parC.BFL_mm - parF.BFL_mm) * 1000,
      vignetting_pct: cos4 * (params.fNumber <= 2.8 ? catEye : Math.min(1, catEye * (params.fNumber / 2.8))) * 100,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: true,
  },
};
