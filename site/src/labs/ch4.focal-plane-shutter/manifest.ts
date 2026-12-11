import type { LabManifest } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type ShutterMode = 'mech' | 'efcs' | 'leaf';
export type FlashMode = 'off' | 'single' | 'hss';

export interface ShutterParams {
  shutterMode: ShutterMode;
  exposure_ms: number;
  fNumber: number;
  flashMode: FlashMode;
  replayPhase: number;
}

export interface ShutterReadouts {
  slitWidth_mm: number;
  curtainSpeed_m_s: number;
  fullyOpen_ms: number;
  efcsClipPct: number;
}

export const TRANSIT_MS = 3.5;
export const FLASH_PULSE_MS = 0.5;
export const CURTAIN_OFFSET_MM = 3.0; // z_shutter gap between sensor silicon and rear mechanical curtain

export const manifest: LabManifest<ShutterParams, ShutterReadouts, I18nKey> = {
  id: 'ch4.focal-plane-shutter',
  code: 'L4.2',
  chapter: 4,
  titleKey: 'lab.ch4.shutter.title',
  summaryKey: 'lab.ch4.shutter.summary',
  engines: ['iso', 'c2d'],
  params: {
    shutterMode: {
      type: 'enum',
      labelKey: 'lab.ch4.shutter.param.mode',
      default: 'mech',
      options: ['mech', 'efcs', 'leaf'],
      optionKeys: {
        mech: 'lab.ch4.shutter.mode.mech',
        efcs: 'lab.ch4.shutter.mode.efcs',
        leaf: 'lab.ch4.shutter.mode.leaf',
      },
    },
    exposure_ms: {
      type: 'number',
      labelKey: 'lab.ch4.shutter.param.exposure',
      default: 4.0,
      min: 0.25,
      max: 10.0,
      step: 0.25,
      unit: 'ms',
      detents: [0.25, 1.0, 4.0, 8.0],
    },
    fNumber: {
      type: 'number',
      labelKey: 'lab.ch4.shutter.param.fNumber',
      default: 1.4,
      min: 1.2,
      max: 8.0,
      step: 0.2,
      unit: 'none',
      detents: [1.4, 2.0, 4.0, 8.0],
    },
    flashMode: {
      type: 'enum',
      labelKey: 'lab.ch4.shutter.param.flash',
      default: 'single',
      options: ['off', 'single', 'hss'],
      optionKeys: {
        off: 'lab.ch4.shutter.flash.off',
        single: 'lab.ch4.shutter.flash.single',
        hss: 'lab.ch4.shutter.flash.hss',
      },
    },
    replayPhase: {
      type: 'number',
      labelKey: 'lab.ch4.shutter.param.phase',
      default: 0.5,
      min: 0.05,
      max: 0.95,
      step: 0.01,
      unit: 'none',
    },
  },
  readouts: [
    {
      id: 'slitWidth_mm',
      labelKey: 'lab.ch4.shutter.readout.slit',
      unit: 'mm',
      format: (v) => `${v.toFixed(2)} mm`,
      kernel: 'camera/shutterKinematics#focalPlaneShutter',
      cites: ['ray-2002'],
    },
    {
      id: 'curtainSpeed_m_s',
      labelKey: 'lab.ch4.shutter.readout.speed',
      unit: 'none',
      format: (v) => `${v.toFixed(2)} m/s`,
      kernel: 'camera/shutterKinematics#focalPlaneShutter',
      cites: ['ray-2002'],
    },
    {
      id: 'fullyOpen_ms',
      labelKey: 'lab.ch4.shutter.readout.open',
      unit: 'ms',
      format: (v) => (v > 0 ? `${v.toFixed(2)} ms` : '@i18n:lab.ch4.shutter.state.slitOnly'),
      kernel: 'camera/shutterKinematics#focalPlaneShutter',
      cites: ['ray-2002'],
    },
    {
      id: 'efcsClipPct',
      labelKey: 'lab.ch4.shutter.readout.efcs',
      unit: 'pct',
      format: (v) => `${v.toFixed(0)}%`,
      kernel: 'camera/shutterKinematics#efcsRayTransmission',
      cites: ['ray-2002'],
    },
  ],
  presets: [
    {
      id: 'safe-125',
      labelKey: 'lab.ch4.shutter.preset.safe125',
      values: { shutterMode: 'mech', exposure_ms: 8.0, fNumber: 2.0, flashMode: 'single', replayPhase: 0.5 },
    },
    {
      id: 'xsync-250',
      labelKey: 'lab.ch4.shutter.preset.xsync250',
      values: { shutterMode: 'mech', exposure_ms: 4.0, fNumber: 2.0, flashMode: 'single', replayPhase: 0.5 },
    },
    {
      id: 'slit-4000',
      labelKey: 'lab.ch4.shutter.preset.slit4000',
      values: { shutterMode: 'efcs', exposure_ms: 0.25, fNumber: 1.4, flashMode: 'single', replayPhase: 0.48 },
      tour: {
        loops: 2,
        steps: [
          { atMs: 250, values: { replayPhase: 0.16 } },
          { atMs: 700, values: { replayPhase: 0.38 } },
          { atMs: 1150, values: { replayPhase: 0.62 } },
          { atMs: 1600, values: { replayPhase: 0.84 } },
          { atMs: 2050, values: { replayPhase: 0.50 } },
        ],
      },
    },
  ],
  derive(params) {
    const H = REFERENCE_SHOT.sensorHeight_mm; // 24 mm
    const fp = camera.focalPlaneShutter(H, TRANSIT_MS, params.exposure_ms, FLASH_PULSE_MS);
    const slitWidth_mm = params.shutterMode === 'leaf' ? H : fp.slitWidth_mm;
    const fullyOpen_ms = params.shutterMode === 'leaf' ? params.exposure_ms : fp.fullyOpen_ms;

    // Quantify EFCS bokeh clipping across the marginal ray cone (-1/(2N) .. +1/(2N))
    let efcsClipPct = 0;
    if (params.shutterMode === 'efcs') {
      const halfSlope = 0.5 / params.fNumber;
      const samples = 24;
      let lost = 0;
      for (let i = 0; i < samples; i++) {
        const slope = -halfSlope + (i / (samples - 1)) * 2 * halfSlope;
        const tx = Math.min(1, camera.efcsRayTransmission(fp.slitWidth_mm, CURTAIN_OFFSET_MM, slope));
        lost += 1 - tx;
      }
      efcsClipPct = (lost / samples) * 100;
    }

    return {
      slitWidth_mm,
      curtainSpeed_m_s: fp.curtainSpeed_m_s,
      fullyOpen_ms,
      efcsClipPct,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: false,
  },
};
