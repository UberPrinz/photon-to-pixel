import type { GoldenRegistry } from './golden-registry.ts';
import * as isp from '../src/isp/index.ts';
import * as display from '../src/display/index.ts';

export const goldenB: GoldenRegistry = {
  'isp/blc#subtractBlackLevel': inputs => {
    const raw = isp.subtractBlackLevel(inputs.samples_DN as number[], 2, 2, inputs.black_DN as isp.BayerLevels,
      inputs.white_DN as number);
    return { unclamped: raw, clamped: raw.map(value => isp.clamp(value)) };
  },
  'isp/dpc#repairDefect': inputs => {
    const cases = inputs.cases as { center: number; neighbors: number[] }[];
    return cases.map(({ center, neighbors }) =>
      isp.repairDefect(center, neighbors, inputs.thresholdAbs as number, inputs.thresholdRel as number));
  },
  'isp/lsc#meshGain': inputs => {
    const { x_px, y_px, w_px, h_px } = inputs as Record<'x_px' | 'y_px' | 'w_px' | 'h_px', number>;
    const mesh = new Float64Array(isp.LSC_ROWS * isp.LSC_COLS);
    const [a, b, c, d] = inputs.corners as isp.BayerLevels;
    mesh.set([a, b], 0);
    mesh.set([c, d], isp.LSC_COLS);
    return { ...isp.meshCoordinates(x_px, y_px, w_px, h_px), gain: isp.meshGain(mesh, x_px, y_px, w_px, h_px) };
  },
  'isp/gicAnscombe#anscombe': inputs => {
    const { alpha, sigma } = inputs as Record<'alpha' | 'sigma', number>;
    return (inputs.samples as number[]).map(value => {
      const t = isp.anscombe(value, alpha, sigma);
      return [t, isp.inverseAnscombe(t, alpha, sigma)];
    });
  },
  'isp/awb#estimateIlluminant': inputs => {
    const samples = (inputs.samples as isp.Rgb[]).flat();
    const estimates = (inputs.powers as (number | 'max')[]).map(p => {
      const e = isp.estimateIlluminant(samples, p === 'max' ? Infinity : p);
      return { e, gains: isp.whiteBalanceGains(e) };
    });
    const magenta = isp.simulateMagentaHighlight(inputs.illuminant as isp.Rgb, inputs.exposure as number);
    const cct_K = (inputs.whiteXy as [number, number][]).map(([x, y]) => isp.mcCamy_K(x, y));
    return { estimates, magenta, cct_K };
  },
  'isp/demosaic#demosaic': inputs => {
    const { w_px, h_px, edge_px, dark, light } = inputs as Record<'w_px' | 'h_px' | 'edge_px' | 'dark' | 'light', number>;
    const samples = Float64Array.from({ length: w_px * h_px }, (_, i) => i % w_px < edge_px ? dark : light);
    const methods = ['bilinear', 'malvar', 'hamilton-adams'] as const;
    const [bilinear, malvar, hamilton] = methods.map(method => isp.demosaic(samples, w_px, h_px, method));
    return (inputs.positions_px as [number, number][]).map(([row, column]) => {
      const i = 3 * (row * w_px + column);
      return { bilinear: bilinear!.slice(i, i + 3), malvar: malvar!.slice(i, i + 3), green: hamilton![i + 1] };
    });
  },
  'isp/colorMatrix#dngForwardMatrix': inputs => {
    const { first_K, second_K, target_K } = inputs as Record<'first_K' | 'second_K' | 'target_K', number>;
    const weight = isp.dngIlluminantWeight(first_K, second_K, target_K);
    const colorMatrix = inputs.xyzToCamera as isp.Matrix3;
    const cameraWhite = isp.multiplyMatrixVector(colorMatrix, isp.xyToXyz(inputs.whiteXy as [number, number]));
    const asShotNeutral = isp.mapRgb(cameraWhite, value => value / cameraWhite[1]);
    const gains = isp.whiteBalanceGains(asShotNeutral);
    const forward = isp.dngForwardMatrix(colorMatrix, asShotNeutral);
    const ccm = isp.forwardMatrixToCcm(forward);
    const camWb = isp.mapRgb(isp.applyWhiteBalance(inputs.raw as isp.Rgb, gains), value => value / cameraWhite[1]);
    const linear = isp.multiplyMatrixVector(ccm, camWb);
    const encoded = isp.mapRgb(linear, display.srgbOetf);
    return { weights: [weight, 1 - weight], asShotNeutral, gains, forward, ccm, varianceGain: isp.ccmNoiseVarianceGain(ccm),
      camWb, linear, encoded, bytes: Uint8ClampedArray.from(encoded, value => Math.round(255 * value)) };
  },
  'isp/lut3d#sampleLut3d': inputs => {
    const data = Float64Array.from((inputs.corners as isp.Rgb[]).flat());
    return (inputs.points as isp.Rgb[]).map(rgb => ({
      trilinear: isp.sampleLut3d({ size: 2, data }, rgb, 'trilinear'),
      tetrahedral: isp.sampleLut3d({ size: 2, data }, rgb, 'tetrahedral'),
    }));
  },
  'display/hdrMerge#wienerShrinkage': inputs => (inputs.ratios as number[]).map(ratio => {
    const shrinkage = display.wienerShrinkage(ratio ** 2, 1, inputs.c as number);
    return [shrinkage, 1 - shrinkage];
  }),
  'display/denoiseSharpen#unsharpMask': inputs => {
    const signal = inputs.signal as number[];
    const { radius_px, sigmaSpatial_px, sigmaRange, amount, threshold } =
      inputs as Record<'radius_px' | 'sigmaSpatial_px' | 'sigmaRange' | 'amount' | 'threshold', number>;
    const gaussian = display.gaussianFilter(signal, signal.length, 1, radius_px, sigmaSpatial_px);
    const bilateral = display.bilateralFilter(signal, signal.length, 1, radius_px, sigmaSpatial_px, sigmaRange);
    const usm = display.unsharpMask(signal, gaussian, amount, threshold);
    return { gaussian, bilateral, usm };
  },
  'display/toneMapping#agxTonemap': inputs => {
    const gray = (inputs.gray as number[]).map(value => {
      const rgb = [value, value, value] as const;
      return [display.reinhard(value), display.reinhardWhite(value), display.hable(value),
        display.acesFilmic(value), display.agxTonemap(rgb)[0], display.agxEncoded(rgb)[0]];
    });
    const highlights = (inputs.highlights as isp.Rgb[]).map(rgb => ({
      aces: isp.mapRgb(rgb, display.acesFilmic), agxEncoded: display.agxEncoded(rgb), agxLinear: display.agxTonemap(rgb),
    }));
    const srgb = (inputs.srgb as number[]).map(value => {
      const encoded = display.srgbOetf(value);
      return [encoded, encoded * 255, display.srgbEotf(encoded)];
    });
    const pq = (inputs.pq_nits as number[]).map(value => {
      const encoded = display.pqOetf(value);
      return [encoded, encoded * 1023, display.pqEotf_nits(encoded)];
    });
    const hlg = (inputs.hlg as number[]).map(value => {
      const encoded = display.hlgOetf(value);
      const rgb = [encoded, encoded, encoded] as const;
      return [encoded, encoded * 1023, display.hlgEotf_nits(rgb, 1000)[0],
        display.hlgEotf_nits(rgb, 400)[0], display.inverseHlgOetf(encoded)];
    });
    return { gray, highlights, srgb, pq, hlg };
  },
  'display/ycbcrSubsample#rgbToYcbcr_DN': inputs =>
    (inputs.colors_DN as isp.Rgb[]).map(rgb => (['bt601', 'bt709'] as const).map(standard => {
      const ycbcr = display.rgbToYcbcr_DN(rgb, standard);
      return { ycbcr, roundTrip: display.ycbcrToRgb_DN(ycbcr, standard) };
    })),
  'display/jpegDct#jpegDct': inputs => {
    const source = inputs.source_DN as number[];
    const coefficients = display.jpegDct(source);
    const quality = (inputs.qualities as number[]).map(q => {
      const table = display.jpegQuantizationTable(q);
      const quantized = display.quantizeDct(coefficients, table);
      const zigzag = display.jpegZigzag(quantized);
      const reconstructed = display.reconstructJpegPlane(source, 8, 8, q);
      const stats = {
        scale: display.jpegQualityScale(q), steps: [table[0], table[63]], nonzero: 64 - zigzag.zeros,
        eob: zigzag.eob, center_DN: reconstructed.pixels[28], rmse_DN: reconstructed.rmse_DN, psnr_dB: reconstructed.psnr_dB,
      };
      return q === 50 ? { ...stats, quantized, zigzag: zigzag.sequence.slice(0, zigzag.eob + 1) } : stats;
    });
    return { coefficients: [coefficients[0], coefficients[1], coefficients[8], coefficients[63]], quality };
  },
  'display/gainMap#applyGainMap': inputs => {
    const metadata = inputs.metadata as display.GainMapMetadata;
    const patches = inputs.patches as [number, number][];
    return (inputs.headroom as number[]).map(headroom => {
      const weight = display.gainMapWeight(headroom, metadata.baseHeadroom_stops, metadata.alternateHeadroom_stops);
      const result = patches.map(([base, gain]) => display.applyGainMap(base, gain, headroom, metadata));
      return { weight, result, luminance_nits: result.map(value => value * (inputs.referenceWhite_nits as number)) };
    });
  },
};
