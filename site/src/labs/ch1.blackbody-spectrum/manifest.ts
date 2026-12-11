import type { LabManifest } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface BlackbodyParams {
  temperature_K: number;
  source: 'blackbody' | 'd65' | 'led';
  material: 'apple' | 'leaf' | 'skin' | 'gray18';
  angle_deg: number;
  polarizer: boolean;
}

export interface BlackbodyReadouts {
  wienPeak_nm: number;
  peakPhoton_eV: number;
  fresnelRp_pct: number;
  fresnelRs_pct: number;
}

export function illuminantSpectrum(source: BlackbodyParams['source'], temp_K: number, nm: number): number {
  if (source === 'd65') {
    return data.spectralSample_nm(data.CIE_D65, nm) / 100;
  }
  if (source === 'led') {
    // Realistic phosphor white LED: narrow 450 nm InGaN blue spike, 480 nm cyan gap, 575 nm YAG phosphor hump
    const blue = 1.05 * Math.exp(-0.5 * ((nm - 450) / 10) ** 2);
    const phosphor = 0.72 * Math.exp(-0.5 * ((nm - 572) / 52) ** 2);
    const redDrop = nm > 630 ? Math.exp(-(((nm - 630) / 36) ** 2)) : 1;
    const warmTilt = (5500 / Math.max(1800, temp_K)) ** 0.35;
    return blue * (1 / warmTilt) + phosphor * redDrop * warmTilt;
  }
  const peak = optics.wienPeak_nm(temp_K);
  const refNm = Math.min(780, Math.max(380, peak));
  const raw = optics.blackbodyRadiance_W_sr_m2_nm(nm, temp_K);
  const norm = Math.max(1e-12, optics.blackbodyRadiance_W_sr_m2_nm(refNm, temp_K));
  return raw / norm;
}

export function materialReflectance(material: BlackbodyParams['material'], nm: number): number {
  if (material === 'gray18') return 0.18;
  // Use Macbeth ColorChecker spectral reflectances from @ptp/physics!
  // Patch 14 (Red), Patch 13 (Green), Patch 1 (Light Skin)
  const patchIndex = material === 'apple' ? 14 : material === 'leaf' ? 13 : 1;
  const samples = data.MACBETH_REFLECTANCE[patchIndex]!;
  const clampedNm = Math.min(730, Math.max(380, nm));
  return data.spectralSample_nm({ start_nm: 380, step_nm: 10, channels: 1, samples }, clampedNm);
}

export const manifest: LabManifest<BlackbodyParams, BlackbodyReadouts, I18nKey> = {
  id: 'ch1.blackbody-spectrum',
  code: 'L1.1',
  chapter: 1,
  titleKey: 'lab.ch1.bb.title',
  summaryKey: 'lab.ch1.bb.summary',
  engines: ['c2d'],
  params: {
    temperature_K: {
      type: 'number',
      labelKey: 'lab.ch1.bb.param.temp',
      default: 5500,
      min: 1800,
      max: 10000,
      step: 50,
      unit: 'K',
      detents: [1850, 2856, 5500, 6504, 10000],
    },
    source: {
      type: 'enum',
      labelKey: 'lab.ch1.bb.param.source',
      default: 'blackbody',
      options: ['blackbody', 'd65', 'led'],
      optionKeys: {
        blackbody: 'lab.ch1.bb.source.blackbody',
        d65: 'lab.ch1.bb.source.d65',
        led: 'lab.ch1.bb.source.led',
      },
    },
    material: {
      type: 'enum',
      labelKey: 'lab.ch1.bb.param.material',
      default: 'apple',
      options: ['apple', 'leaf', 'skin', 'gray18'],
      optionKeys: {
        apple: 'lab.ch1.bb.mat.apple',
        leaf: 'lab.ch1.bb.mat.leaf',
        skin: 'lab.ch1.bb.mat.skin',
        gray18: 'lab.ch1.bb.mat.gray18',
      },
    },
    angle_deg: {
      type: 'number',
      labelKey: 'lab.ch1.bb.param.angle',
      default: 56.6,
      min: 0,
      max: 85,
      step: 0.2,
      unit: 'deg',
      detents: [0, 45, 56.6, 75],
    },
    polarizer: {
      type: 'bool',
      labelKey: 'lab.ch1.bb.param.polarizer',
      default: false,
    },
  },
  readouts: [
    {
      id: 'wienPeak_nm',
      labelKey: 'lab.ch1.bb.readout.peak',
      unit: 'nm',
      format: (v) => `${v.toFixed(0)} nm`,
      kernel: 'optics/blackbody#wienPeak_nm',
      cites: ['codata-2018'],
    },
    {
      id: 'peakPhoton_eV',
      labelKey: 'lab.ch1.bb.readout.ev',
      unit: 'eV',
      format: (v) => `${v.toFixed(2)} eV`,
      kernel: 'optics/blackbody#photonEnergy_eV',
      cites: ['codata-2018'],
    },
    {
      id: 'fresnelRp_pct',
      labelKey: 'lab.ch1.bb.readout.rp',
      unit: 'pct',
      format: (v) => `${v.toFixed(2)}%`,
      kernel: 'optics/fresnel#fresnelDielectric',
      cites: ['born-wolf-1999'],
    },
    {
      id: 'fresnelRs_pct',
      labelKey: 'lab.ch1.bb.readout.rs',
      unit: 'pct',
      format: (v) => `${v.toFixed(2)}%`,
      kernel: 'optics/fresnel#fresnelDielectric',
      cites: ['born-wolf-1999'],
    },
  ],
  presets: [
    {
      id: 'candle-1850',
      labelKey: 'lab.ch1.bb.preset.candle',
      values: { temperature_K: 1850, source: 'blackbody', material: 'apple', angle_deg: 25, polarizer: false },
    },
    {
      id: 'noon-d65',
      labelKey: 'lab.ch1.bb.preset.d65',
      values: { temperature_K: 6504, source: 'd65', material: 'skin', angle_deg: 45, polarizer: false },
    },
    {
      id: 'sky-brewster',
      labelKey: 'lab.ch1.bb.preset.sky',
      values: { temperature_K: 10000, source: 'blackbody', material: 'leaf', angle_deg: 56.6, polarizer: true },
    },
  ],
  derive(params) {
    const temp = params.source === 'd65' ? 6504 : params.temperature_K;
    const wienPeak_nm = optics.wienPeak_nm(temp);
    const refNm = Math.min(780, Math.max(380, wienPeak_nm));
    const peakPhoton_eV = optics.photonEnergy_eV(refNm);
    const fr = optics.fresnelDielectric(params.angle_deg, 1.0, data.OPTICAL_GLASS['N-BK7'].nd);
    const effRs = params.polarizer ? fr.Rs * 0.02 : fr.Rs;
    return {
      wienPeak_nm,
      peakPhoton_eV,
      fresnelRp_pct: fr.Rp * 100,
      fresnelRs_pct: effRs * 100,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: false,
  },
};
