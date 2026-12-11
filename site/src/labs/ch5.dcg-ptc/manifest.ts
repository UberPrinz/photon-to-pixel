import type { LabManifest } from '@ptp/lab-contract';
import { camera, data } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface DcgPtcParams {
  iso: number;
  photons: number;
  temp_C: number;
  exposure_s: number;
}

export interface DcgPtcReadouts {
  cg_uV_e: number;
  readNoise_e: number;
  dr_stops: number;
  dark_e: number;
}

export const DCG_SWITCH_ISO = 640;
export const BASE_QE = 0.65;

export function buildEmvaSensor(params: DcgPtcParams) {
  const high = params.iso >= DCG_SWITCH_ISO;
  const dcg = camera.dualConversionGain(params.iso, DCG_SWITCH_ISO, 2.0, 6.0, 1.0, 70, 35);
  const modeBase = high ? data.DCG_EMVA_MODES.high : data.DCG_EMVA_MODES.low;
  const darkRate_e_s = camera.darkCurrent_e_s(0.05, 20, params.temp_C, 7.0);
  const gainScale = params.iso / (high ? DCG_SWITCH_ISO : 100);
  const sensor = {
    quantumEfficiency: BASE_QE,
    saturation_e: modeBase.saturation_e,
    readNoise_e: modeBase.readNoise_e,
    gain_DN_per_e: modeBase.gain_DN_per_e * Math.sqrt(Math.max(1, gainScale)),
    darkCurrent_e_s: darkRate_e_s,
    blackLevel_DN: 512,
    prnu: 0.006,
  } as const;
  return { high, dcg, darkRate_e_s, sensor };
}

export const manifest: LabManifest<DcgPtcParams, DcgPtcReadouts, I18nKey> = {
  id: 'ch5.dcg-ptc',
  code: 'L5.2',
  chapter: 5,
  titleKey: 'lab.ch5.ptc.title',
  summaryKey: 'lab.ch5.ptc.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch5.dcg-ptc-dark.avif',
    light: 'posters/ch5.dcg-ptc-light.avif',
  },
  params: {
    iso: {
      type: 'number',
      labelKey: 'lab.ch5.ptc.param.iso',
      default: 100,
      min: 100,
      max: 6400,
      step: 100,
      unit: 'none',
      detents: [100, 500, 640, 800, 3200],
    },
    photons: {
      type: 'number',
      labelKey: 'lab.ch5.ptc.param.photons',
      default: 400,
      min: 10,
      max: 20000,
      step: 50,
      unit: 'none',
      detents: [40, 400, 4000, 15000],
    },
    temp_C: {
      type: 'number',
      labelKey: 'lab.ch5.ptc.param.temp',
      default: 20,
      min: -10,
      max: 50,
      step: 1,
      unit: 'none',
      detents: [-10, 20, 45],
    },
    exposure_s: {
      type: 'number',
      labelKey: 'lab.ch5.ptc.param.exp',
      default: 0.5,
      min: 0.1,
      max: 30.0,
      step: 0.5,
      unit: 's',
      detents: [0.5, 5.0, 30.0],
    },
  },
  readouts: [
    {
      id: 'cg_uV_e',
      labelKey: 'lab.ch5.ptc.readout.cg',
      unit: 'none',
      format: (v) => `${v.toFixed(1)} µV/e⁻`,
      kernel: 'camera/emva1288#dualConversionGain',
      cites: ['solhusvik-2013', 'claff-p2p-2024'],
    },
    {
      id: 'readNoise_e',
      labelKey: 'lab.ch5.ptc.readout.rn',
      unit: 'e-',
      format: (v) => `${v.toFixed(2)} e⁻`,
      kernel: 'camera/emva1288#dualConversionGain',
      cites: ['claff-p2p-2024'],
    },
    {
      id: 'dr_stops',
      labelKey: 'lab.ch5.ptc.readout.dr',
      unit: 'stops',
      format: (v) => `${v.toFixed(2)} EV`,
      kernel: 'camera/emva1288#emva1288',
      cites: ['emva-1288-2016', 'emva-1288-2021'],
    },
    {
      id: 'dark_e',
      labelKey: 'lab.ch5.ptc.readout.dark',
      unit: 'e-',
      format: (v) => `${v.toFixed(2)} e⁻`,
      kernel: 'camera/emva1288#darkCurrent_e_s',
      cites: ['janesick-2007'],
    },
  ],
  presets: [
    {
      id: 'lcg-100',
      labelKey: 'lab.ch5.ptc.preset.lcg',
      values: { iso: 100, photons: 800, temp_C: 20, exposure_s: 0.5 },
    },
    {
      id: 'hcg-800',
      labelKey: 'lab.ch5.ptc.preset.hcg',
      values: { iso: 800, photons: 40, temp_C: 20, exposure_s: 0.5 },
    },
    {
      id: 'hot-45c',
      labelKey: 'lab.ch5.ptc.preset.hot',
      values: { iso: 800, photons: 40, temp_C: 45, exposure_s: 30.0 },
    },
  ],
  derive(params) {
    const { dcg, darkRate_e_s, sensor } = buildEmvaSensor(params);
    const ev = camera.emva1288(sensor, params.photons, params.exposure_s);
    return {
      cg_uV_e: dcg.gain_uV_per_e,
      readNoise_e: sensor.readNoise_e,
      dr_stops: ev.dynamicRange_stops,
      dark_e: darkRate_e_s * params.exposure_s,
    };
  },
  budget: {
    gpuBytes: 3 << 20,
    worker: false,
  },
};
