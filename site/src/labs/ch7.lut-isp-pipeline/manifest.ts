import type { LabManifest } from '@ptp/lab-contract';
import { isp } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type TeachingLook = isp.TeachingLook;

export interface LutIspParams {
  stage: number;
  look: TeachingLook;
  interpolation: 'tetrahedral' | 'trilinear';
  probeX: number;
  probeY: number;
}

export interface LutIspReadouts {
  raw_DN: number;
  wbLinear: number;
  srgbR: number;
  grayAxisDrift: number;
}

// P3 LOCKED FULL RESOLUTION: 1024x768 across desktop & mobile (DRS scales [0.5, 1.0] dynamically)
export const ISP_PIPE_W = 1024;
export const ISP_PIPE_H = 768;
export const ISP_LUT_SIZE = 33;

export const ISP_RAW_W = ISP_PIPE_W;
export const ISP_RAW_H = ISP_PIPE_H;
export const ISP_BLACK_DN = isp.SYNTHETIC_ISP_PARAMS.black_DN;
export const ISP_WHITE_DN = isp.SYNTHETIC_ISP_PARAMS.white_DN;
export const ISP_WB = isp.SYNTHETIC_ISP_PARAMS.wb;
export const ISP_CCM = isp.SYNTHETIC_ISP_PARAMS.ccm;

type SyntheticRawAsset = ReturnType<typeof isp.createSyntheticIspRaw>;
const RAW_CACHE = new Map<string, SyntheticRawAsset>();
const FULL_RAW_KEY = `${ISP_PIPE_W}x${ISP_PIPE_H}`;

let activeIspPipeW = ISP_PIPE_W;
let activeIspPipeH = ISP_PIPE_H;

/** Sync the active GPU ISP working dimensions so manifest readouts share the exact Bayer phase & RAW raster. */
export function setActiveIspPipeDims(w_px: number, h_px: number): void {
  activeIspPipeW = Math.max(2, Math.round(w_px) & ~1);
  activeIspPipeH = Math.max(2, Math.round(h_px) & ~1);
}

export function resetActiveIspPipeDims(): void {
  activeIspPipeW = ISP_PIPE_W;
  activeIspPipeH = ISP_PIPE_H;
}

export function getActiveIspPipeDims(): { w_px: number; h_px: number } {
  return { w_px: activeIspPipeW, h_px: activeIspPipeH };
}

/** Shared unified 14-bit Bayer RAW generator (identical raster for GPU R32F upload & CPU Float64 probe). */
export function getSyntheticIspRaw(w_px: number = ISP_PIPE_W, h_px: number = ISP_PIPE_H): SyntheticRawAsset {
  const key = `${w_px}x${h_px}`;
  let cached = RAW_CACHE.get(key);
  if (!cached) {
    // Keep cache bounded to at most 4 DRS sizes while pinning full 1024x768 so pointer-up settle has 0 CPU rebuild lag
    if (RAW_CACHE.size >= 4) {
      for (const k of RAW_CACHE.keys()) {
        if (k !== FULL_RAW_KEY) {
          RAW_CACHE.delete(k);
          break;
        }
      }
    }
    cached = isp.createSyntheticIspRaw(w_px, h_px);
    RAW_CACHE.set(key, cached);
  }
  return cached;
}

const LUT_CACHE = new Map<TeachingLook, ReturnType<typeof isp.teachingLut>>();
export function getTeachingLutCached(look: TeachingLook) {
  let lut = LUT_CACHE.get(look);
  if (!lut) {
    lut = isp.teachingLut(look, ISP_LUT_SIZE);
    LUT_CACHE.set(look, lut);
  }
  return lut;
}

/** Measure true neutral-axis deviation between trilinear and tetrahedral interpolation on the 33^3 LUT (zero magic constants). */
export function measureGrayAxisDrift(lut: isp.Lut3d, interpolation: 'tetrahedral' | 'trilinear'): number {
  if (interpolation === 'tetrahedral') return 0;
  let maxDiff = 0;
  for (let i = 1; i < 100; i += 1) {
    const g = i / 100;
    const tetra = isp.sampleLut3d(lut, [g, g, g], 'tetrahedral');
    const tri = isp.sampleLut3d(lut, [g, g, g], 'trilinear');
    const d = Math.max(
      Math.abs(tri[0] - tetra[0]),
      Math.abs(tri[1] - tetra[1]),
      Math.abs(tri[2] - tetra[2]),
    );
    if (d > maxDiff) maxDiff = d;
  }
  return maxDiff;
}

export function evaluateProbeAt(
  params: Readonly<LutIspParams>,
  w_px: number = ISP_PIPE_W,
  h_px: number = ISP_PIPE_H,
) {
  const raw = getSyntheticIspRaw(w_px, h_px);
  const { x_px: px, y_px: py } = isp.ispProbePixel(params.probeX, params.probeY, w_px, h_px);
  const lut = getTeachingLutCached(params.look);
  const probe = isp.evaluateIspProbe(raw.raw_DN, w_px, h_px, px, py, {
    ...isp.SYNTHETIC_ISP_PARAMS,
    lut,
    interpolation: params.interpolation,
  });
  const grayAxisDrift = measureGrayAxisDrift(lut, params.interpolation);
  return { px, py, w_px, h_px, probe, grayAxisDrift };
}

export const manifest: LabManifest<LutIspParams, LutIspReadouts, I18nKey> = {
  id: 'ch7.lut-isp-pipeline',
  code: 'L7.4',
  chapter: 7,
  titleKey: 'lab.ch7.isp.title',
  summaryKey: 'lab.ch7.isp.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch7.lut-isp-pipeline-dark.avif',
    light: 'posters/ch7.lut-isp-pipeline-light.avif',
  },
  params: {
    stage: {
      type: 'number',
      labelKey: 'lab.ch7.isp.param.stage',
      default: 8,
      min: 1,
      max: 8,
      step: 1,
      unit: 'none',
      detents: [1, 4, 5, 6, 7, 8],
    },
    look: {
      type: 'enum',
      labelKey: 'lab.ch7.isp.param.look',
      default: 'warm-film',
      options: ['warm-film', 'teal-orange', 'contrast-mono'],
      optionKeys: {
        'warm-film': 'lab.ch7.isp.look.warm',
        'teal-orange': 'lab.ch7.isp.look.teal',
        'contrast-mono': 'lab.ch7.isp.look.mono',
      },
    },
    interpolation: {
      type: 'enum',
      labelKey: 'lab.ch7.isp.param.interp',
      default: 'tetrahedral',
      options: ['tetrahedral', 'trilinear'],
      optionKeys: {
        tetrahedral: 'lab.ch7.isp.interp.tetra',
        trilinear: 'lab.ch7.isp.interp.tri',
      },
    },
    probeX: {
      type: 'number',
      labelKey: 'lab.ch7.isp.param.probeX',
      default: 0.42,
      min: 0,
      max: 1,
      step: 0.01,
      unit: 'none',
    },
    probeY: {
      type: 'number',
      labelKey: 'lab.ch7.isp.param.probeY',
      default: 0.38,
      min: 0,
      max: 1,
      step: 0.01,
      unit: 'none',
    },
  },
  readouts: [
    {
      id: 'raw_DN',
      labelKey: 'lab.ch7.isp.readout.rawDn',
      unit: 'DN',
      format: (v) => `${Math.round(v)} DN`,
      kernel: 'isp/ispPipeline#evaluateIspProbe',
      cites: ['karaimer-brown-2016'],
    },
    {
      id: 'wbLinear',
      labelKey: 'lab.ch7.isp.readout.wbVal',
      unit: 'none',
      format: (v) => v.toFixed(4),
      kernel: 'isp/ispPipeline#evaluateIspProbe',
      cites: ['ramanath-2005'],
    },
    {
      id: 'srgbR',
      labelKey: 'lab.ch7.isp.readout.outRgb',
      unit: 'none',
      format: (v) => `${Math.round(v * 255)} / 255`,
      kernel: 'isp/ispPipeline#evaluateIspProbe',
      cites: ['iec-61966-2-1'],
    },
    {
      id: 'grayAxisDrift',
      labelKey: 'lab.ch7.isp.readout.grayDrift',
      unit: 'none',
      format: (v) => `Δ${v.toFixed(4)}`,
      kernel: 'isp/lut3d#sampleLut3d',
      cites: ['sakamoto-1981-lut'],
    },
  ],
  presets: [
    {
      id: 'stage-raw',
      labelKey: 'lab.ch7.isp.preset.raw',
      values: { stage: 1, look: 'warm-film', interpolation: 'tetrahedral', probeX: 0.25, probeY: 0.30 },
    },
    {
      id: 'stage-film-tetra',
      labelKey: 'lab.ch7.isp.preset.film',
      values: { stage: 8, look: 'warm-film', interpolation: 'tetrahedral', probeX: 0.42, probeY: 0.38 },
    },
    {
      id: 'trilinear-drift',
      labelKey: 'lab.ch7.isp.preset.drift',
      values: { stage: 8, look: 'teal-orange', interpolation: 'trilinear', probeX: 0.50, probeY: 0.86 },
    },
  ],
  derive(params) {
    const { probe, grayAxisDrift } = evaluateProbeAt(params, activeIspPipeW, activeIspPipeH);
    return {
      raw_DN: probe.raw_DN,
      wbLinear: probe.balanced,
      srgbR: probe.output[0],
      grayAxisDrift,
    };
  },
  budget: {
    gpuBytes: 20 << 20, // 1024x768 RGBA16F ping-pong FBOs + R32F RAW + 17x13 LSC + 33^3 RGB32F 3D LUT
    worker: false,
    previewScale: 0.75,
  },
};
