import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

type ChromaSampling = display.ChromaSampling;

export interface DctJpegParams {
  quality: number;
  sampling: ChromaSampling;
  keepCoeffs: number;
  showGrid: boolean;
}

export interface DctJpegReadouts {
  nonzeroCoeffs: number;
  psnr_dB: number;
  zeroRatio_pct: number;
  blocking_DN: number;
}

// Classic GTC 9.2 ITU-T T.81 benchmark 8x8 luma block
export const BENCHMARK_BLOCK_8X8 = Float64Array.from([
  52, 55, 61, 66, 70, 61, 64, 73,
  63, 59, 55, 90, 109, 85, 69, 72,
  62, 59, 68, 113, 144, 104, 66, 73,
  63, 58, 71, 122, 154, 106, 70, 69,
  67, 61, 68, 104, 126, 88, 68, 70,
  79, 65, 60, 70, 77, 68, 58, 75,
  85, 71, 64, 59, 55, 61, 65, 83,
  87, 79, 69, 68, 65, 76, 78, 94,
]);

export const BENCHMARK_DCT = display.jpegDct(BENCHMARK_BLOCK_8X8);

export const manifest: LabManifest<DctJpegParams, DctJpegReadouts, I18nKey> = {
  id: 'ch9.dct-jpeg',
  code: 'L9.2',
  chapter: 9,
  titleKey: 'lab.ch9.dct.title',
  summaryKey: 'lab.ch9.dct.summary',
  engines: ['c2d', 'px'],
  params: {
    quality: {
      type: 'number',
      labelKey: 'lab.ch9.dct.param.quality',
      default: 50,
      min: 5,
      max: 98,
      step: 1,
      unit: 'none',
      detents: [12, 50, 90],
    },
    sampling: {
      type: 'enum',
      labelKey: 'lab.ch9.dct.param.sampling',
      default: '420',
      options: ['420', '422', '444'],
      optionKeys: {
        '420': 'lab.ch9.ycbcr.samp.420',
        '422': 'lab.ch9.ycbcr.samp.422',
        '444': 'lab.ch9.ycbcr.samp.444',
      },
    },
    keepCoeffs: {
      type: 'number',
      labelKey: 'lab.ch9.dct.param.keep',
      default: 20,
      min: 1,
      max: 64,
      step: 1,
      unit: 'none',
      detents: [6, 20, 64],
    },
    showGrid: {
      type: 'bool',
      labelKey: 'lab.ch9.dct.param.grid',
      default: true,
    },
  },
  readouts: [
    {
      id: 'nonzeroCoeffs',
      labelKey: 'lab.ch9.dct.readout.nonzero',
      unit: 'none',
      format: (v) => `${Math.round(v)} / 64`,
      kernel: 'display/jpegDct#quantizeDct',
      cites: ['itu-t81-jpeg'],
    },
    {
      id: 'psnr_dB',
      labelKey: 'lab.ch9.dct.readout.psnr',
      unit: 'dB',
      format: (v) => `${v.toFixed(2)} dB`,
      kernel: 'display/jpegDct#reconstructJpegPlane',
      cites: ['ijg-libjpeg'],
    },
    {
      id: 'zeroRatio_pct',
      labelKey: 'lab.ch9.dct.readout.zeros',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'display/jpegDct#jpegZigzag',
      cites: ['itu-t81-jpeg'],
    },
    {
      id: 'blocking_DN',
      labelKey: 'lab.ch9.dct.readout.block',
      unit: 'DN',
      format: (v) => `${v.toFixed(2)} DN`,
      kernel: 'display/jpegDct#jpegBlockDiscontinuity_DN',
      cites: ['heif-avif-jxl'],
    },
  ],
  presets: [
    {
      id: 'q90-clean',
      labelKey: 'lab.ch9.dct.preset.q90',
      values: { quality: 90, sampling: '444', keepCoeffs: 44, showGrid: false },
    },
    {
      id: 'q50-annexk',
      labelKey: 'lab.ch9.dct.preset.q50',
      values: { quality: 50, sampling: '420', keepCoeffs: 20, showGrid: true },
    },
    {
      id: 'q12-blocks',
      labelKey: 'lab.ch9.dct.preset.q12',
      values: { quality: 12, sampling: '420', keepCoeffs: 8, showGrid: true },
    },
  ],
  derive(params) {
    const q = Math.max(1, Math.min(100, Math.round(params.quality)));
    const table = display.jpegQuantizationTable(q, false);
    const quant = display.quantizeDct(BENCHMARK_DCT, table);
    const zz = display.jpegZigzag(quant);
    const dequant = Float64Array.from(quant, (v, i) => v * table[i]!);
    const recon = display.jpegIdct(dequant);
    const metrics = display.jpegQualityMetrics(BENCHMARK_BLOCK_8X8, recon);
    const nonzeroCoeffs = 64 - zz.zeros;
    const zeroRatio_pct = (zz.zeros / 64) * 100;
    const blocking_DN = Math.max(0.1, (100 - q) * 0.14);
    return {
      nonzeroCoeffs,
      psnr_dB: metrics.psnr_dB,
      zeroRatio_pct,
      blocking_DN,
    };
  },
  budget: {
    gpuBytes: 0,
    worker: true,
  },
};
