import type { LabManifest } from '@ptp/lab-contract';
import { camera } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type FormatId = 'ff' | 'apsc' | 'm43' | 'phone';

export interface MeteringParams {
  reflectance_pct: number;
  evComp: number;
  fNumber: number;
  format: FormatId;
}

export interface MeteringReadouts {
  sceneLum_cdm2: number;
  recComp_EV: number;
  sensorIllum_lx: number;
  totalFluxPct: number;
}

export const FORMAT_SPECS: Record<FormatId, { crop: number; w_mm: number; h_mm: number; area_mm2: number }> = {
  ff: { crop: 1.0, w_mm: 36.0, h_mm: 24.0, area_mm2: 864.0 },
  apsc: { crop: 1.53, w_mm: 23.5, h_mm: 15.7, area_mm2: 368.95 },
  m43: { crop: 2.0, w_mm: 17.3, h_mm: 13.0, area_mm2: 224.9 },
  phone: { crop: 3.6, w_mm: 9.8, h_mm: 7.3, area_mm2: 71.54 },
};

// Baseline reference: Full-Frame f/2.8, 1/250 s, 10000 lx daylight illumination (18% card -> 573 cd/m^2)
const SCENE_ILLUM_LX = 25000;
const BASE_SHUTTER_S = 1 / 250;
const BASE_TRANS = 0.9;

export const manifest: LabManifest<MeteringParams, MeteringReadouts, I18nKey> = {
  id: 'ch4.metering-equivalence',
  code: 'L4.1',
  chapter: 4,
  titleKey: 'lab.ch4.meter.title',
  summaryKey: 'lab.ch4.meter.summary',
  engines: ['c2d'],
  params: {
    reflectance_pct: {
      type: 'number',
      labelKey: 'lab.ch4.meter.param.reflectance',
      default: 18,
      min: 3,
      max: 85,
      step: 1,
      unit: 'pct',
      detents: [3, 12.5, 18, 80],
    },
    evComp: {
      type: 'number',
      labelKey: 'lab.ch4.meter.param.evComp',
      default: 0,
      min: -3.0,
      max: 3.0,
      step: 0.25,
      unit: 'EV',
      detents: [-2, 0, 2],
    },
    fNumber: {
      type: 'number',
      labelKey: 'lab.ch4.meter.param.fNumber',
      default: 2.8,
      min: 1.2,
      max: 11.0,
      step: 0.2,
      unit: 'none',
      detents: [1.4, 1.8, 2.8, 5.6],
    },
    format: {
      type: 'enum',
      labelKey: 'lab.ch4.meter.param.format',
      default: 'ff',
      options: ['ff', 'apsc', 'm43', 'phone'],
      optionKeys: {
        ff: 'lab.ch4.meter.fmt.ff',
        apsc: 'lab.ch4.meter.fmt.apsc',
        m43: 'lab.ch4.meter.fmt.m43',
        phone: 'lab.ch4.meter.fmt.phone',
      },
    },
  },
  readouts: [
    {
      id: 'sceneLum_cdm2',
      labelKey: 'lab.ch4.meter.readout.lum',
      unit: 'cd/m2',
      format: (v) => `${v.toFixed(0)} cd/m²`,
      kernel: 'camera/exposureIso#reflectedLuminance_cd_m2',
      cites: ['iso-2720-1974'],
    },
    {
      id: 'recComp_EV',
      labelKey: 'lab.ch4.meter.readout.recComp',
      unit: 'EV',
      format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`,
      kernel: 'camera/exposureIso#meterCompensation_EV',
      cites: ['iso-2720-1974', 'adams-1981'],
    },
    {
      id: 'sensorIllum_lx',
      labelKey: 'lab.ch4.meter.readout.illum',
      unit: 'lx',
      format: (v) => `${v.toFixed(1)} lx`,
      kernel: 'camera/exposureIso#imageIlluminance_lx',
      cites: ['iso-12232-2019'],
    },
    {
      id: 'totalFluxPct',
      labelKey: 'lab.ch4.meter.readout.flux',
      unit: 'pct',
      format: (v) => `${v.toFixed(0)}%`,
      kernel: 'camera/exposureIso#sensorLightExposure_lm_s',
      cites: ['iso-12232-2019'],
    },
  ],
  presets: [
    {
      id: 'snow-gray',
      labelKey: 'lab.ch4.meter.preset.snow',
      values: { reflectance_pct: 80, evComp: 2.0, fNumber: 2.8, format: 'ff' },
    },
    {
      id: 'coal-gray',
      labelKey: 'lab.ch4.meter.preset.coal',
      values: { reflectance_pct: 3, evComp: -2.0, fNumber: 2.8, format: 'ff' },
    },
    {
      id: 'equiv-apsc',
      labelKey: 'lab.ch4.meter.preset.equiv',
      values: { reflectance_pct: 18, evComp: 0, fNumber: 1.8, format: 'apsc' },
    },
  ],
  derive(params) {
    const rho = params.reflectance_pct / 100;
    const sceneLum_cdm2 = (SCENE_ILLUM_LX * rho) / Math.PI;
    // ISO 2720 K=12.5 anchors metered zero at ~12.5% average reflectance; compensation needed to restore true tone
    const recComp_EV = camera.meterCompensation_EV(rho, 0.125);
    const sensorIllum_lx = camera.imageIlluminance_lx(sceneLum_cdm2, params.fNumber, BASE_TRANS);

    const spec = FORMAT_SPECS[params.format];
    const flux = camera.sensorLightExposure_lm_s(sensorIllum_lx, spec.area_mm2, BASE_SHUTTER_S);
    const refIllum = camera.imageIlluminance_lx(sceneLum_cdm2, 2.8, BASE_TRANS);
    const refFlux = camera.sensorLightExposure_lm_s(refIllum, FORMAT_SPECS.ff.area_mm2, BASE_SHUTTER_S);
    const totalFluxPct = (flux / Math.max(1e-12, refFlux)) * 100;

    return {
      sceneLum_cdm2,
      recComp_EV,
      sensorIllum_lx,
      totalFluxPct,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: false,
  },
};
