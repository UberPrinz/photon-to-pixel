import type { LabManifest } from '@ptp/lab-contract';
import { display, patterns } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

type ChromaSampling = display.ChromaSampling;

export type YcbcrTarget = 'redblue' | 'scenic';
export type YcbcrPlane = 'rgb' | 'y' | 'cb' | 'cr';

export interface YcbcrParams {
  sampling: ChromaSampling;
  target: YcbcrTarget;
  plane: YcbcrPlane;
  zoom: number;
}

export interface YcbcrReadouts {
  bandwidth_pct: number;
  samplesPerPx: number;
  chromaRmse_DN: number;
  redBlueDeltaY_DN: number;
}

const RMSE_CACHE = new Map<string, number>();

function measureSubsamplingRmse(sampling: ChromaSampling, target: YcbcrTarget): number {
  const key = `${sampling}:${target}`;
  const cached = RMSE_CACHE.get(key);
  if (cached !== undefined) return cached;

  const w = 64;
  const h = 48;
  const rgb =
    target === 'redblue'
      ? patterns.chroma420Target(w, h)
      : (() => {
          const buf = new Uint8Array(w * h * 3);
          for (let y = 0; y < h; y += 1) {
            for (let x = 0; x < w; x += 1) {
              const u = x / w;
              const v = y / h;
              const idx = (y * w + x) * 3;
              // Smooth natural sky + meadow + sunlit ridge
              if (v < 0.55) {
                buf[idx] = Math.round(70 + 130 * v);
                buf[idx + 1] = Math.round(120 + 95 * v);
                buf[idx + 2] = Math.round(215 - 35 * v);
              } else {
                buf[idx] = Math.round(62 + 45 * Math.sin(u * 6));
                buf[idx + 1] = Math.round(128 + 38 * Math.cos(u * 4));
                buf[idx + 2] = Math.round(58 + 20 * v);
              }
            }
          }
          return buf;
        })();

  const ycbcr = new Float64Array(w * h * 3);
  for (let i = 0; i < w * h; i += 1) {
    ycbcr.set(display.rgbToYcbcr_DN([rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!], 'bt601'), i * 3);
  }
  const sub = display.subsampleChroma(ycbcr, w, h, sampling);
  const restored = display.restoreChroma(sub, 'bilinear');
  let sq = 0;
  for (let i = 0; i < w * h; i += 1) {
    const out = display.ycbcrToRgb_DN([restored[i * 3]!, restored[i * 3 + 1]!, restored[i * 3 + 2]!], 'bt601');
    sq += (out[0] - rgb[i * 3]!) ** 2 + (out[1] - rgb[i * 3 + 1]!) ** 2 + (out[2] - rgb[i * 3 + 2]!) ** 2;
  }
  const rmse = Math.sqrt(sq / (w * h * 3));
  RMSE_CACHE.set(key, rmse);
  return rmse;
}

export const manifest: LabManifest<YcbcrParams, YcbcrReadouts, I18nKey> = {
  id: 'ch9.ycbcr-subsampling',
  code: 'L9.1',
  chapter: 9,
  titleKey: 'lab.ch9.ycbcr.title',
  summaryKey: 'lab.ch9.ycbcr.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch9.ycbcr-subsampling-dark.avif',
    light: 'posters/ch9.ycbcr-subsampling-light.avif',
  },
  params: {
    sampling: {
      type: 'enum',
      labelKey: 'lab.ch9.ycbcr.param.sampling',
      default: '420',
      options: ['444', '422', '420'],
      optionKeys: {
        '444': 'lab.ch9.ycbcr.samp.444',
        '422': 'lab.ch9.ycbcr.samp.422',
        '420': 'lab.ch9.ycbcr.samp.420',
      },
    },
    target: {
      type: 'enum',
      labelKey: 'lab.ch9.ycbcr.param.target',
      default: 'redblue',
      options: ['redblue', 'scenic'],
      optionKeys: {
        redblue: 'lab.ch9.ycbcr.target.redblue',
        scenic: 'lab.ch9.ycbcr.target.scenic',
      },
    },
    plane: {
      type: 'enum',
      labelKey: 'lab.ch9.ycbcr.param.plane',
      default: 'rgb',
      options: ['rgb', 'y', 'cb', 'cr'],
      optionKeys: {
        rgb: 'lab.ch9.ycbcr.plane.rgb',
        y: 'lab.ch9.ycbcr.plane.y',
        cb: 'lab.ch9.ycbcr.plane.cb',
        cr: 'lab.ch9.ycbcr.plane.cr',
      },
    },
    zoom: {
      type: 'number',
      labelKey: 'lab.ch9.ycbcr.param.zoom',
      default: 6,
      min: 1,
      max: 8,
      step: 1,
      unit: 'x',
      detents: [1, 4, 8],
    },
  },
  readouts: [
    {
      id: 'bandwidth_pct',
      labelKey: 'lab.ch9.ycbcr.readout.bw',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'display/ycbcrSubsample#subsampleChroma',
      cites: ['itu-t871-jfif'],
    },
    {
      id: 'samplesPerPx',
      labelKey: 'lab.ch9.ycbcr.readout.bpp',
      unit: 'none',
      format: (v) => `${v.toFixed(1)} ch/px`,
      kernel: 'display/ycbcrSubsample#subsampleChroma',
      cites: ['itu-t871-jfif'],
    },
    {
      id: 'chromaRmse_DN',
      labelKey: 'lab.ch9.ycbcr.readout.rmse',
      unit: 'DN',
      format: (v) => `${v.toFixed(2)} DN`,
      kernel: 'display/ycbcrSubsample#restoreChroma',
      cites: ['itu-t871-jfif'],
    },
    {
      id: 'redBlueDeltaY_DN',
      labelKey: 'lab.ch9.ycbcr.readout.yDelta',
      unit: 'DN',
      format: (v) => `${v.toFixed(1)} DN`,
      kernel: 'display/ycbcrSubsample#rgbToYcbcr_DN',
      cites: ['itu-t871-jfif'],
    },
  ],
  presets: [
    {
      id: 'sharp-444',
      labelKey: 'lab.ch9.ycbcr.preset.sharp444',
      values: { sampling: '444', target: 'redblue', plane: 'rgb', zoom: 6 },
    },
    {
      id: 'scenic-420',
      labelKey: 'lab.ch9.ycbcr.preset.scenic420',
      values: { sampling: '420', target: 'scenic', plane: 'rgb', zoom: 4 },
    },
    {
      id: 'redblue-420',
      labelKey: 'lab.ch9.ycbcr.preset.redblue420',
      values: { sampling: '420', target: 'redblue', plane: 'rgb', zoom: 8 },
    },
  ],
  derive(params) {
    const samplesPerPx = params.sampling === '444' ? 3.0 : params.sampling === '422' ? 2.0 : 1.5;
    const bandwidth_pct = (samplesPerPx / 3.0) * 100;
    const chromaRmse_DN = measureSubsamplingRmse(params.sampling, params.target);
    const yRed = display.rgbToYcbcr_DN([255, 0, 0], 'bt601')[0];
    const yBlue = display.rgbToYcbcr_DN([0, 0, 255], 'bt601')[0];
    return { bandwidth_pct, samplesPerPx, chromaRmse_DN, redBlueDeltaY_DN: yRed - yBlue };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: false,
  },
};
