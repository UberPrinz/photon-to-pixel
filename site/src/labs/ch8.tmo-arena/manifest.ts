import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type TmoOperator = 'linear' | 'reinhard' | 'hable' | 'aces' | 'agx';
export type TmoScene = 'neon' | 'sunset';

export interface TmoArenaParams {
  operator: TmoOperator;
  exposure_x: number;
  scene: TmoScene;
}

export interface TmoArenaReadouts {
  midGrayOut: number;
  redCoreGreenLift: number;
  blueCoreRedLift: number;
  highlightRoll_pct: number;
}

export function evalTmoScalar(x: number, op: TmoOperator): number {
  if (op === 'linear') return Math.max(0, Math.min(1, x));
  if (op === 'reinhard') return display.reinhardWhite(x, 4);
  if (op === 'hable') return Math.max(0, Math.min(1, display.hable(x, 2, 11.2)));
  if (op === 'aces') return display.acesFilmic(x);
  return display.agxTonemap([x, x, x])[0];
}

export function evalTmoRgb(rgb: readonly [number, number, number], op: TmoOperator): readonly [number, number, number] {
  if (op === 'agx') return display.agxTonemap(rgb);
  return [evalTmoScalar(rgb[0], op), evalTmoScalar(rgb[1], op), evalTmoScalar(rgb[2], op)];
}

export const manifest: LabManifest<TmoArenaParams, TmoArenaReadouts, I18nKey> = {
  id: 'ch8.tmo-arena',
  code: 'L8.4',
  chapter: 8,
  titleKey: 'lab.ch8.tmo.title',
  summaryKey: 'lab.ch8.tmo.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch8.tmo-arena-dark.avif',
    light: 'posters/ch8.tmo-arena-light.avif',
  },
  params: {
    operator: {
      type: 'enum',
      labelKey: 'lab.ch8.tmo.param.op',
      default: 'agx',
      options: ['linear', 'reinhard', 'hable', 'aces', 'agx'],
      optionKeys: {
        linear: 'lab.ch8.tmo.op.linear',
        reinhard: 'lab.ch8.tmo.op.reinhard',
        hable: 'lab.ch8.tmo.op.hable',
        aces: 'lab.ch8.tmo.op.aces',
        agx: 'lab.ch8.tmo.op.agx',
      },
    },
    exposure_x: {
      type: 'number',
      labelKey: 'lab.ch8.tmo.param.exposure',
      default: 2.0,
      min: 0.25,
      max: 16.0,
      step: 0.25,
      unit: 'x',
      detents: [1.0, 2.0, 6.0, 12.0],
    },
    scene: {
      type: 'enum',
      labelKey: 'lab.ch8.tmo.param.scene',
      default: 'neon',
      options: ['neon', 'sunset'],
      optionKeys: {
        neon: 'lab.ch8.tmo.scene.neon',
        sunset: 'lab.ch8.tmo.scene.sunset',
      },
    },
  },
  readouts: [
    {
      id: 'midGrayOut',
      labelKey: 'lab.ch8.tmo.readout.mid',
      unit: 'none',
      format: (v) => v.toFixed(3),
      kernel: 'display/toneMapping#agxTonemap',
      cites: ['sobotka-agx-2023'],
    },
    {
      id: 'redCoreGreenLift',
      labelKey: 'lab.ch8.tmo.readout.redCore',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'display/toneMapping#agxTonemap',
      cites: ['sobotka-agx-2023', 'narkowicz-2015-aces'],
    },
    {
      id: 'blueCoreRedLift',
      labelKey: 'lab.ch8.tmo.readout.blueCore',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'display/toneMapping#acesFilmic',
      cites: ['narkowicz-2015-aces'],
    },
    {
      id: 'highlightRoll_pct',
      labelKey: 'lab.ch8.tmo.readout.roll',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'display/toneMapping#hable',
      cites: ['reinhard-2002', 'hable-2010'],
    },
  ],
  presets: [
    {
      id: 'linear-clip',
      labelKey: 'lab.ch8.tmo.preset.linear',
      values: { operator: 'linear', exposure_x: 3.0, scene: 'neon' },
    },
    {
      id: 'aces-neon',
      labelKey: 'lab.ch8.tmo.preset.aces',
      values: { operator: 'aces', exposure_x: 3.5, scene: 'neon' },
    },
    {
      id: 'agx-filmic',
      labelKey: 'lab.ch8.tmo.preset.agx',
      values: { operator: 'agx', exposure_x: 3.5, scene: 'neon' },
    },
  ],
  derive(params) {
    const midGrayOut = evalTmoScalar(0.18 * (params.exposure_x / 2), params.operator);
    const pureRed = evalTmoRgb([5.0 * params.exposure_x, 0.0, 0.0], params.operator);
    const pureBlue = evalTmoRgb([0.0, 0.0, 5.0 * params.exposure_x], params.operator);
    const redCoreGreenLift = pureRed[1];
    const blueCoreRedLift = pureBlue[0];
    const highlightRoll_pct = 0.5 * (redCoreGreenLift + blueCoreRedLift);
    return { midGrayOut, redCoreGreenLift, blueCoreRedLift, highlightRoll_pct };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: false,
  },
};
