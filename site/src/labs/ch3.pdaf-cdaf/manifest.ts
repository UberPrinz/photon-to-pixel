import type { LabManifest } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface PdafParams {
  defocus_mm: number;
  afMode: 'pdaf' | 'cdaf';
  noise: number;
}

export interface PdafReadouts {
  disparity_um: number;
  disparity_px: number;
  tenengrad: number;
  motorSteps: number;
}

const N_AF = 5.6;

export const manifest: LabManifest<PdafParams, PdafReadouts, I18nKey> = {
  id: 'ch3.pdaf-cdaf',
  code: 'L3.2',
  chapter: 3,
  titleKey: 'lab.ch3.af.title',
  summaryKey: 'lab.ch3.af.summary',
  engines: ['iso', 'gl', 'c2d'],
  posters: {
    dark: 'posters/ch3.pdaf-cdaf-dark.avif',
    light: 'posters/ch3.pdaf-cdaf-light.avif',
  },
  params: {
    defocus_mm: {
      type: 'number',
      labelKey: 'lab.ch3.af.param.defocus',
      default: -0.18,
      min: -0.40,
      max: 0.40,
      step: 0.01,
      unit: 'mm',
      detents: [-0.22, 0, 0.22],
    },
    afMode: {
      type: 'enum',
      labelKey: 'lab.ch3.af.param.mode',
      default: 'pdaf',
      options: ['pdaf', 'cdaf'],
      optionKeys: {
        pdaf: 'lab.ch3.af.mode.pdaf',
        cdaf: 'lab.ch3.af.mode.cdaf',
      },
    },
    noise: {
      type: 'number',
      labelKey: 'lab.ch3.af.param.noise',
      default: 0.10,
      min: 0,
      max: 1.0,
      step: 0.05,
      unit: 'none',
    },
  },
  readouts: [
    {
      id: 'disparity_um',
      labelKey: 'lab.ch3.af.readout.dispUm',
      unit: 'um',
      format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)} µm`,
      kernel: 'camera/afPdafCdaf#pdafDisparity_um',
      cites: ['canon-dpaf-2013'],
    },
    {
      id: 'disparity_px',
      labelKey: 'lab.ch3.af.readout.dispPx',
      unit: 'none',
      format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} px`,
      kernel: 'camera/afPdafCdaf#pdafDisparity_um',
      cites: ['canon-dpaf-2013'],
    },
    {
      id: 'tenengrad',
      labelKey: 'lab.ch3.af.readout.tenengrad',
      unit: 'none',
      format: (v) => `${v.toFixed(0)}`,
      kernel: 'camera/afPdafCdaf#cdafFocusScores',
      cites: ['pertuz-2013'],
    },
    {
      id: 'motorSteps',
      labelKey: 'lab.ch3.af.readout.dir',
      unit: 'none',
      format: (v) => (v === 1 ? '@i18n:lab.ch3.pdaf.state.oneShot' : `@i18n:lab.ch3.pdaf.state.steps|${Math.round(v)}`),
      kernel: 'camera/afPdafCdaf#cdafHillStep',
      cites: ['pertuz-2013', 'canon-dpaf-2013'],
    },
  ],
  presets: [
    {
      id: 'front-focus',
      labelKey: 'lab.ch3.af.preset.front',
      values: { defocus_mm: -0.22, afMode: 'pdaf', noise: 0.05 },
    },
    {
      id: 'locked-zero',
      labelKey: 'lab.ch3.af.preset.locked',
      values: { defocus_mm: 0.0, afMode: 'pdaf', noise: 0.05 },
    },
    {
      id: 'cdaf-hunt',
      labelKey: 'lab.ch3.af.preset.hunt',
      values: { defocus_mm: -0.26, afMode: 'cdaf', noise: 0.35 },
      tour: {
        loops: 2,
        steps: [
          { atMs: 350, values: { defocus_mm: -0.14 } },
          { atMs: 750, values: { defocus_mm: -0.02 } },
          { atMs: 1150, values: { defocus_mm: 0.12 } },
          { atMs: 1550, values: { defocus_mm: 0.04 } },
          { atMs: 1950, values: { defocus_mm: 0.0 } },
        ],
      },
    },
  ],
  derive(params) {
    const disparity_um = camera.pdafDisparity_um(params.defocus_mm, N_AF);
    const disparity_px = disparity_um / REFERENCE_SHOT.pixelPitch_um;

    // Evaluate real Tenengrad focus sharpness on a synthetic 24x24 defocused edge patch
    const N = 24;
    const sigma = 0.7 + Math.abs(params.defocus_mm) * 16.0;
    const luma = new Float64Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const edge = 0.5 + 0.5 * Math.tanh((x - N / 2) / Math.max(0.4, sigma));
        const pseudoNoise = params.noise * 0.08 * Math.sin(x * 12.9898 + y * 78.233);
        luma[y * N + x] = edge + pseudoNoise;
      }
    }
    const scores = camera.cdafFocusScores(luma, N, N);
    const motorSteps = params.afMode === 'pdaf'
      ? 1
      : Math.max(4, Math.round(5 + Math.abs(params.defocus_mm) * 14 + params.noise * 8));

    return {
      disparity_um,
      disparity_px,
      tenengrad: scores.tenengrad,
      motorSteps,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
