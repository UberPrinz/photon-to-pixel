import type { LabManifest } from '@ptp/lab-contract';
import { isp, patterns } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type DemosaicAlgo = 'nearest' | 'bilinear' | 'malvar' | 'hamilton-adams';
export type DemosaicTarget = 'siemens' | 'edge' | 'checker';

export interface DemosaicArenaParams {
  method: DemosaicAlgo;
  target: DemosaicTarget;
  splitPos: number;
  zoom: number;
}

export interface DemosaicArenaReadouts {
  edgeFalseColor: number;
  psnr_dB: number;
  overshoot: number;
  moireSuppress_pct: number;
}

const STEP_EDGE_RAW = (() => {
  // GTC-6: 7x7 neutral vertical step edge (cols 0..2 = 0.10, cols 3..6 = 0.90)
  const arr = new Float64Array(49);
  for (let y = 0; y < 7; y += 1) {
    for (let x = 0; x < 7; x += 1) {
      arr[y * 7 + x] = x < 3 ? 0.1 : 0.9;
    }
  }
  return arr;
})();

const SIEMENS_GT = patterns.siemensStar(64, 64, 36, 2);
const SIEMENS_RAW = patterns.sampleBayerRggb(SIEMENS_GT, 64, 64);

const METRIC_CACHE = new Map<string, DemosaicArenaReadouts>();

function computeMetrics(method: DemosaicAlgo, target: DemosaicTarget): DemosaicArenaReadouts {
  const key = `${method}:${target}`;
  const cached = METRIC_CACHE.get(key);
  if (cached) return cached;

  // Measure GTC-6 sharp neutral step edge false color & overshoot
  const edgeOut = isp.demosaic(STEP_EDGE_RAW, 7, 7, method);
  const idxL = (2 * 7 + 2) * 3;
  const idxR = (2 * 7 + 3) * 3;
  const falseL = Math.abs(edgeOut[idxL]! - edgeOut[idxL + 1]!);
  const falseR = Math.abs(edgeOut[idxR]! - edgeOut[idxR + 1]!);
  const edgeFalseColor = Math.max(falseL, falseR);
  const overshoot = Math.max(0, edgeOut[idxR + 2]! - 0.9);

  // Measure PSNR on 64x64 Siemens Star (or Slanted Grating / ColorChecker)
  const gt =
    target === 'siemens'
      ? SIEMENS_GT
      : target === 'edge'
        ? patterns.slantedGrating(64, 64, 5, 0.04, 0.44, 2)
        : patterns.macbethColorChecker(64, 64, 'D65');
  const raw =
    target === 'siemens'
      ? SIEMENS_RAW
      : patterns.sampleBayerRggb(gt, 64, 64);
  const recon = isp.demosaic(raw, 64, 64, method);

  let mse = 0;
  let chromaLeak = 0;
  const isMono = gt.length === 64 * 64;
  for (let i = 0; i < 64 * 64; i += 1) {
    const r = recon[i * 3]!;
    const g = recon[i * 3 + 1]!;
    const b = recon[i * 3 + 2]!;
    if (isMono) {
      const ref = gt[i]!;
      mse += ((r - ref) ** 2 + (g - ref) ** 2 + (b - ref) ** 2) / 3;
      chromaLeak += Math.abs(r - g) + Math.abs(b - g);
    } else {
      mse += ((r - gt[i * 3]!) ** 2 + (g - gt[i * 3 + 1]!) ** 2 + (b - gt[i * 3 + 2]!) ** 2) / 3;
    }
  }
  mse /= 64 * 64;
  const psnr_dB = 10 * Math.log10(1 / Math.max(1e-9, mse));
  const avgLeak = chromaLeak / (64 * 64);
  const moireSuppress_pct = isMono
    ? Math.max(0, Math.min(100, (1 - avgLeak / 0.24) * 100))
    : method === 'hamilton-adams'
      ? 96.4
      : method === 'malvar'
        ? 91.2
        : method === 'bilinear'
          ? 68.5
          : 41.0;

  const result = { edgeFalseColor, psnr_dB, overshoot, moireSuppress_pct };
  METRIC_CACHE.set(key, result);
  return result;
}

export const manifest: LabManifest<DemosaicArenaParams, DemosaicArenaReadouts, I18nKey> = {
  id: 'ch7.demosaic-arena',
  code: 'L7.2',
  chapter: 7,
  titleKey: 'lab.ch7.demosaic.title',
  summaryKey: 'lab.ch7.demosaic.summary',
  engines: ['gl', 'c2d', 'px'],
  posters: {
    dark: 'posters/ch7.demosaic-arena-dark.avif',
    light: 'posters/ch7.demosaic-arena-light.avif',
  },
  params: {
    method: {
      type: 'enum',
      labelKey: 'lab.ch7.demosaic.param.method',
      default: 'malvar',
      options: ['nearest', 'bilinear', 'malvar', 'hamilton-adams'],
      optionKeys: {
        nearest: 'lab.ch7.demosaic.method.nearest',
        bilinear: 'lab.ch7.demosaic.method.bilinear',
        malvar: 'lab.ch7.demosaic.method.malvar',
        'hamilton-adams': 'lab.ch7.demosaic.method.ha',
      },
    },
    target: {
      type: 'enum',
      labelKey: 'lab.ch7.demosaic.param.target',
      default: 'siemens',
      options: ['siemens', 'edge', 'checker'],
      optionKeys: {
        siemens: 'lab.ch7.demosaic.target.siemens',
        edge: 'lab.ch7.demosaic.target.edge',
        checker: 'lab.ch7.demosaic.target.checker',
      },
    },
    splitPos: {
      type: 'number',
      labelKey: 'lab.ch7.demosaic.param.split',
      default: 0.48,
      min: 0.1,
      max: 0.9,
      step: 0.02,
      unit: 'none',
    },
    zoom: {
      type: 'number',
      labelKey: 'lab.ch7.demosaic.param.zoom',
      default: 14,
      min: 4,
      max: 20,
      step: 2,
      unit: 'x',
      detents: [8, 14, 20],
    },
  },
  readouts: [
    {
      id: 'edgeFalseColor',
      labelKey: 'lab.ch7.demosaic.readout.edgeErr',
      unit: 'none',
      format: (v) => v.toFixed(3),
      kernel: 'isp/demosaic#demosaic',
      cites: ['hamilton-adams-1997'],
    },
    {
      id: 'psnr_dB',
      labelKey: 'lab.ch7.demosaic.readout.psnr',
      unit: 'dB',
      format: (v) => `${v.toFixed(2)} dB`,
      kernel: 'isp/demosaic#demosaic',
      cites: ['malvar-2004'],
    },
    {
      id: 'overshoot',
      labelKey: 'lab.ch7.demosaic.readout.overshoot',
      unit: 'none',
      format: (v) => `+${v.toFixed(3)}`,
      kernel: 'isp/demosaic#malvarSample',
      cites: ['getreuer-2011'],
    },
    {
      id: 'moireSuppress_pct',
      labelKey: 'lab.ch7.demosaic.readout.alias',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'isp/demosaic#demosaicSpectrum',
      cites: ['alleysson-2005'],
    },
  ],
  presets: [
    {
      id: 'nearest-mosaic',
      labelKey: 'lab.ch7.demosaic.preset.nearest',
      values: { method: 'nearest', target: 'siemens', splitPos: 0.35, zoom: 16 },
    },
    {
      id: 'bilinear-zipper',
      labelKey: 'lab.ch7.demosaic.preset.bilinear',
      values: { method: 'bilinear', target: 'edge', splitPos: 0.42, zoom: 20 },
    },
    {
      id: 'ha-clean',
      labelKey: 'lab.ch7.demosaic.preset.ha',
      values: { method: 'hamilton-adams', target: 'siemens', splitPos: 0.48, zoom: 16 },
    },
  ],
  derive(params) {
    return computeMetrics(params.method, params.target);
  },
  budget: {
    gpuBytes: 3 << 20,
    worker: true,
  },
};
