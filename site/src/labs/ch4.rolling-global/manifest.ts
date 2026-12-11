import type { LabManifest } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type SensorReadoutMode = 'nonstacked' | 'stacked' | 'global';
export type FlickerSource = 'off' | 'ac50' | 'pwm';

export interface RollingParams {
  sensorType: SensorReadoutMode;
  motionSpeed_mm_s: number;
  exposure_ms: number;
  flickerMode: FlickerSource;
}

export interface RollingReadouts {
  readout_ms: number;
  skewAngle_deg: number;
  flickerBands: number;
  skew_mm: number;
}

export const READOUT_MS: Record<SensorReadoutMode, number> = {
  nonstacked: 67.0,
  stacked: 3.7,
  global: 0.0,
};

export const manifest: LabManifest<RollingParams, RollingReadouts, I18nKey> = {
  id: 'ch4.rolling-global',
  code: 'L4.3',
  chapter: 4,
  titleKey: 'lab.ch4.rolling.title',
  summaryKey: 'lab.ch4.rolling.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch4.rolling-global-dark.avif',
    light: 'posters/ch4.rolling-global-light.avif',
  },
  params: {
    sensorType: {
      type: 'enum',
      labelKey: 'lab.ch4.rolling.param.sensor',
      default: 'nonstacked',
      options: ['nonstacked', 'stacked', 'global'],
      optionKeys: {
        nonstacked: 'lab.ch4.rolling.sensor.nonstacked',
        stacked: 'lab.ch4.rolling.sensor.stacked',
        global: 'lab.ch4.rolling.sensor.global',
      },
    },
    motionSpeed_mm_s: {
      type: 'number',
      labelKey: 'lab.ch4.rolling.param.speed',
      default: 120,
      min: 0,
      max: 240,
      step: 10,
      unit: 'none',
      detents: [0, 120, 200],
    },
    exposure_ms: {
      type: 'number',
      labelKey: 'lab.ch4.rolling.param.exposure',
      default: 1.0,
      min: 0.5,
      max: 12.0,
      step: 0.5,
      unit: 'ms',
      detents: [1.0, 4.0, 10.0],
    },
    flickerMode: {
      type: 'enum',
      labelKey: 'lab.ch4.rolling.param.flicker',
      default: 'ac50',
      options: ['off', 'ac50', 'pwm'],
      optionKeys: {
        off: 'lab.ch4.rolling.flicker.off',
        ac50: 'lab.ch4.rolling.flicker.ac50',
        pwm: 'lab.ch4.rolling.flicker.pwm',
      },
    },
  },
  readouts: [
    {
      id: 'readout_ms',
      labelKey: 'lab.ch4.rolling.readout.readout',
      unit: 'ms',
      format: (v) => `${v.toFixed(1)} ms`,
      kernel: 'camera/shutterKinematics#rollingShutterSkew',
      cites: ['kasson-rolling-2023', 'sakakibara-2018'],
    },
    {
      id: 'skewAngle_deg',
      labelKey: 'lab.ch4.rolling.readout.angle',
      unit: 'deg',
      format: (v) => `${v.toFixed(1)}°`,
      kernel: 'camera/shutterKinematics#rollingShutterSkew',
      cites: ['kasson-rolling-2023'],
    },
    {
      id: 'flickerBands',
      labelKey: 'lab.ch4.rolling.readout.bands',
      unit: 'none',
      format: (v) => `@i18n:lab.ch4.rolling.state.bands|${v.toFixed(2)}`,
      kernel: 'camera/shutterKinematics#flickerBands',
      cites: ['kasson-rolling-2023'],
    },
    {
      id: 'skew_mm',
      labelKey: 'lab.ch4.rolling.readout.skew',
      unit: 'mm',
      format: (v) => `${v.toFixed(2)} mm`,
      kernel: 'camera/shutterKinematics#rollingShutterSkew',
      cites: ['kasson-rolling-2023'],
    },
  ],
  presets: [
    {
      id: 'jello-prop',
      labelKey: 'lab.ch4.rolling.preset.jello',
      values: { sensorType: 'nonstacked', motionSpeed_mm_s: 150, exposure_ms: 1.0, flickerMode: 'off' },
    },
    {
      id: 'led-banding',
      labelKey: 'lab.ch4.rolling.preset.banding',
      values: { sensorType: 'nonstacked', motionSpeed_mm_s: 40, exposure_ms: 1.0, flickerMode: 'ac50' },
    },
    {
      id: 'global-freeze',
      labelKey: 'lab.ch4.rolling.preset.global',
      values: { sensorType: 'global', motionSpeed_mm_s: 150, exposure_ms: 1.0, flickerMode: 'ac50' },
    },
  ],
  derive(params) {
    const H = REFERENCE_SHOT.sensorHeight_mm;
    const readout_ms = READOUT_MS[params.sensorType];
    const scan_s = readout_ms / 1000;
    const skew = camera.rollingShutterSkew(H, params.motionSpeed_mm_s, scan_s);
    const freqHz = params.flickerMode === 'ac50'
      ? camera.mainsFlicker_Hz(50)
      : params.flickerMode === 'pwm'
        ? 240
        : 0;
    const bands = freqHz > 0 ? camera.flickerBands(H, scan_s, freqHz).periods : 0;

    return {
      readout_ms,
      skewAngle_deg: skew.angle_deg,
      flickerBands: bands,
      skew_mm: skew.skew_mm,
    };
  },
  budget: {
    gpuBytes: 3 << 20,
    worker: false,
  },
};
