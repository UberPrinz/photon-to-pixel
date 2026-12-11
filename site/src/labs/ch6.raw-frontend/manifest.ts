import type { LabManifest } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface RawFrontendParams {
  dpcOn: boolean;
  lscStrength_pct: number;
  grGbImbalance_pct: number;
  gicOn: boolean;
}

export interface RawFrontendReadouts {
  hotFixed: number;
  cornerGain: number;
  cornerSigmaBoost: number;
  mazeResidual_pct: number;
}

// Build a realistic 4-channel 17x13 LSC mesh with stronger corner luma falloff + chromatic (magenta/green) color shading
export function buildLscMesh(strengthFrac: number): isp.LscMesh {
  const cols = isp.LSC_COLS;
  const rows = isp.LSC_ROWS;
  const channels = [0, 1, 2, 3].map((ch) => {
    const arr = new Float64Array(cols * rows);
    // Slight chromatic channel divergence: R & B fall off faster than G at corners (classic CRA color shading!)
    const maxCornerGain = ch === 0 ? 2.45 : ch === 3 ? 2.25 : 1.95;
    for (let j = 0; j < rows; j++) {
      const ny = (j / (rows - 1)) * 2 - 1;
      for (let i = 0; i < cols; i++) {
        const nx = (i / (cols - 1)) * 2 - 1;
        const r2 = Math.min(1.5, (nx * nx + ny * ny) * 0.5);
        const fullGain = 1 + (maxCornerGain - 1) * (0.65 * r2 + 0.35 * r2 * r2);
        arr[j * cols + i] = 1 + (fullGain - 1) * strengthFrac;
      }
    }
    return arr;
  });
  return [channels[0]!, channels[1]!, channels[2]!, channels[3]!] as const;
}

export const manifest: LabManifest<RawFrontendParams, RawFrontendReadouts, I18nKey> = {
  id: 'ch6.raw-frontend',
  code: 'L6.2',
  chapter: 6,
  titleKey: 'lab.ch6.front.title',
  summaryKey: 'lab.ch6.front.summary',
  engines: ['gl', 'c2d', 'px'],
  posters: {
    dark: 'posters/ch6.raw-frontend-dark.avif',
    light: 'posters/ch6.raw-frontend-light.avif',
  },
  params: {
    dpcOn: {
      type: 'bool',
      labelKey: 'lab.ch6.front.param.dpc',
      default: true,
    },
    lscStrength_pct: {
      type: 'number',
      labelKey: 'lab.ch6.front.param.lsc',
      default: 100,
      min: 0,
      max: 100,
      step: 5,
      unit: 'pct',
      detents: [0, 50, 100],
    },
    grGbImbalance_pct: {
      type: 'number',
      labelKey: 'lab.ch6.front.param.imbalance',
      default: 5.0,
      min: 0,
      max: 8.0,
      step: 0.5,
      unit: 'pct',
      detents: [0, 3, 5, 8],
    },
    gicOn: {
      type: 'bool',
      labelKey: 'lab.ch6.front.param.gic',
      default: true,
    },
  },
  readouts: [
    {
      id: 'hotFixed',
      labelKey: 'lab.ch6.front.readout.defects',
      unit: 'none',
      format: (v) => `${Math.round(v)} / 6 px`,
      kernel: 'isp/dpc#correctDefects',
      cites: ['ramanath-2005'],
    },
    {
      id: 'cornerGain',
      labelKey: 'lab.ch6.front.readout.gain',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}×`,
      kernel: 'isp/lsc#meshGain',
      cites: ['adobe-dng-17'],
    },
    {
      id: 'cornerSigmaBoost',
      labelKey: 'lab.ch6.front.readout.sigma',
      unit: 'x',
      format: (v) => `${v.toFixed(2)}× σ`,
      kernel: 'isp/lsc#cornerNoiseSigma',
      cites: ['adobe-dng-17', 'karaimer-brown-2016'],
    },
    {
      id: 'mazeResidual_pct',
      labelKey: 'lab.ch6.front.readout.maze',
      unit: 'pct',
      format: (v) => `${v.toFixed(2)}%`,
      kernel: 'isp/gicAnscombe#correctGreenImbalance',
      cites: ['delbracio-2021'],
    },
  ],
  presets: [
    {
      id: 'hot-dpc',
      labelKey: 'lab.ch6.front.preset.dpc',
      values: { dpcOn: true, lscStrength_pct: 0, grGbImbalance_pct: 0, gicOn: false },
    },
    {
      id: 'lsc-mesh',
      labelKey: 'lab.ch6.front.preset.lsc',
      values: { dpcOn: true, lscStrength_pct: 100, grGbImbalance_pct: 0, gicOn: false },
    },
    {
      id: 'gic-maze',
      labelKey: 'lab.ch6.front.preset.gic',
      values: { dpcOn: true, lscStrength_pct: 40, grGbImbalance_pct: 5.0, gicOn: true },
    },
  ],
  derive(params) {
    const mesh = buildLscMesh(params.lscStrength_pct / 100);
    const cornerSigmas = isp.cornerNoiseSigma(mesh, [1, 1, 1, 1]);
    const cornerGain = cornerSigmas[0]![0]!; // R channel TL corner gain
    const cornerSigmaBoost = cornerGain;

    // Evaluate real GIC reduction on a synthetic 8x8 flat gray Bayer patch with Gr/Gb mismatch
    const imb = params.grGbImbalance_pct / 100;
    const patch = new Float64Array(64);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const ch = isp.bayerChannel(x, y);
        patch[y * 8 + x] = ch === 1 ? 0.45 * (1 + imb) : ch === 2 ? 0.45 * (1 - imb) : 0.45;
      }
    }
    const afterGic = params.gicOn ? isp.correctGreenImbalance(patch, 8, 8, 0.08) : patch;
    const grVal = afterGic[2 * 8 + 3]!;
    const gbVal = afterGic[3 * 8 + 2]!;
    const mazeResidual_pct = (Math.abs(grVal - gbVal) / 0.45) * 100;

    return {
      hotFixed: params.dpcOn ? 6 : 0,
      cornerGain,
      cornerSigmaBoost,
      mazeResidual_pct,
    };
  },
  budget: {
    gpuBytes: 3 << 20,
    worker: true,
  },
};
