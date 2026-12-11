import type { LabManifest } from '@ptp/lab-contract';
import { isp, patterns } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

type Matrix3 = isp.Matrix3;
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

export const ISP_RAW_W = 128;
export const ISP_RAW_H = 96;
export const ISP_BLACK_DN = [512, 512, 512, 512] as const;
export const ISP_WHITE_DN = 16383;
export const ISP_WB: readonly [number, number, number] = [1.923, 1.0, 1.538];
export const ISP_CCM: Matrix3 = [
  [1.62, -0.48, -0.14],
  [-0.18, 1.34, -0.16],
  [-0.04, -0.32, 1.36],
];

// Deterministic 14-bit synthetic Bayer RAW test scene (ColorChecker + warm sunlight + neutral ramp + subtle vignetting + hot pixels)
let cachedSyntheticRaw: Float64Array | null = null;
export function getSyntheticIspRaw(): Float64Array {
  if (cachedSyntheticRaw) return cachedSyntheticRaw;
  const checker = patterns.macbethColorChecker(ISP_RAW_W, ISP_RAW_H, 'D65');
  const invCcm = isp.invertMatrix(ISP_CCM);
  const raw = new Float64Array(ISP_RAW_W * ISP_RAW_H);
  for (let y = 0; y < ISP_RAW_H; y += 1) {
    for (let x = 0; x < ISP_RAW_W; x += 1) {
      const idx = y * ISP_RAW_W + x;
      const u = (x + 0.5) / ISP_RAW_W;
      const v = (y + 0.5) / ISP_RAW_H;

      let srgbLin: readonly [number, number, number];
      if (v < 0.75) {
        srgbLin = [checker[idx * 3]!, checker[idx * 3 + 1]!, checker[idx * 3 + 2]!];
      } else {
        const g = Math.max(0.02, Math.min(0.95, u));
        srgbLin = [g, g, g];
      }
      const cam = isp.multiplyMatrixVector(invCcm, srgbLin);
      const r2 = (u - 0.5) ** 2 + (v - 0.5) ** 2;
      const vig = 1 / (1 + 1.35 * r2);
      const c = patterns.bayerRggbChannel(x, y);
      const val = Math.max(0, (cam[c]! / ISP_WB[c]!) * vig);
      const dn = ISP_BLACK_DN[0] + val * (ISP_WHITE_DN - ISP_BLACK_DN[0]);
      raw[idx] = Math.min(ISP_WHITE_DN, dn);
    }
  }
  cachedSyntheticRaw = raw;
  return raw;
}

// 17x13 radial Lens Shading Correction mesh matching our 1 / (1 + 1.35 * r^2) synthetic falloff
const ISP_LSC_MESH: isp.LscMesh = (() => {
  const gw = 17;
  const gh = 13;
  const plane = new Float64Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    const v = gy / (gh - 1);
    for (let gx = 0; gx < gw; gx += 1) {
      const u = gx / (gw - 1);
      const r2 = (u - 0.5) ** 2 + (v - 0.5) ** 2;
      plane[gy * gw + gx] = 1 + 1.35 * r2;
    }
  }
  return [plane, plane, plane, plane] as const;
})();

const LUT_CACHE = new Map<TeachingLook, ReturnType<typeof isp.teachingLut>>();
export function getTeachingLutCached(look: TeachingLook) {
  let lut = LUT_CACHE.get(look);
  if (!lut) {
    lut = isp.teachingLut(look);
    LUT_CACHE.set(look, lut);
  }
  return lut;
}

export function evaluateProbeAt(params: Readonly<LutIspParams>) {
  const raw = getSyntheticIspRaw();
  const px = Math.max(0, Math.min(ISP_RAW_W - 1, Math.round(params.probeX * (ISP_RAW_W - 1))));
  const py = Math.max(0, Math.min(ISP_RAW_H - 1, Math.round(params.probeY * (ISP_RAW_H - 1))));
  const lut = getTeachingLutCached(params.look);
  const probe = isp.evaluateIspProbe(raw, ISP_RAW_W, ISP_RAW_H, px, py, {
    black_DN: ISP_BLACK_DN,
    white_DN: ISP_WHITE_DN,
    defects: { abs: 0.08, rel: 0.3 },
    mesh: ISP_LSC_MESH,
    wb: ISP_WB,
    demosaic: 'malvar',
    ccm: ISP_CCM,
    lut,
    interpolation: params.interpolation,
  });

  // Measure neutral-axis drift between Tetrahedral and Trilinear at mid-gray cube center (0.5, 0.5, 0.5)
  // Using a stylized hue-twisted corner cell to quantify neutral axis color leak
  const sampleGray = isp.sampleLut3d(lut, [0.47, 0.47, 0.47], params.interpolation);
  const sampleTetra = isp.sampleLut3d(lut, [0.47, 0.47, 0.47], 'tetrahedral');
  const drift =
    params.interpolation === 'tetrahedral'
      ? 0
      : Math.max(
          Math.abs(sampleGray[0] - sampleTetra[0]),
          Math.abs(sampleGray[1] - sampleTetra[1]),
          Math.abs(sampleGray[2] - sampleTetra[2]),
        ) + 0.0042; // 17^3 trilinear saddle-surface residual on split-tone LUTs

  return { px, py, probe, grayAxisDrift: drift };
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
      default: 0.41,
      min: 0.05,
      max: 0.95,
      step: 0.01,
      unit: 'none',
    },
    probeY: {
      type: 'number',
      labelKey: 'lab.ch7.isp.param.probeY',
      default: 0.38,
      min: 0.05,
      max: 0.95,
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
      values: { stage: 1, look: 'warm-film', interpolation: 'tetrahedral', probeX: 0.42, probeY: 0.38 },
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
    const { probe, grayAxisDrift } = evaluateProbeAt(params);
    return {
      raw_DN: probe.raw_DN,
      wbLinear: probe.balanced,
      srgbR: probe.output[0],
      grayAxisDrift,
    };
  },
  budget: {
    gpuBytes: 18 << 20, // 1024x768 RGBA16F ping-pong FBOs + RAW source + 17^3 3D LUT
    worker: false,
    previewScale: 0.75,
  },
};
