import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest, LabModule } from './registry';

function pairLoader(
  loadManifest: () => Promise<{ manifest: unknown }>,
  loadView: () => Promise<{ createView: unknown }>,
): () => Promise<LabModule> {
  return async () => {
    const [m, v] = await Promise.all([loadManifest(), loadView()]);
    return {
      manifest: m.manifest as AnyLabManifest,
      createView: v.createView as LabModule['createView'],
    };
  };
}

/** M4 lazy lab loaders (Ch.7–Ch.9: 12 physics-driven labs). */
export const LOADERS_M4: Partial<Record<LabId, () => Promise<LabModule>>> = {
  'ch7.awb-magenta': pairLoader(
    () => import('./ch7.awb-magenta/manifest'),
    () => import('./ch7.awb-magenta/view'),
  ),
  'ch7.demosaic-arena': pairLoader(
    () => import('./ch7.demosaic-arena/manifest'),
    () => import('./ch7.demosaic-arena/view'),
  ),
  'ch7.ccm-noise': pairLoader(
    () => import('./ch7.ccm-noise/manifest'),
    () => import('./ch7.ccm-noise/view'),
  ),
  'ch7.lut-isp-pipeline': pairLoader(
    () => import('./ch7.lut-isp-pipeline/manifest'),
    () => import('./ch7.lut-isp-pipeline/view'),
  ),
  'ch8.hdrplus-merge': pairLoader(
    () => import('./ch8.hdrplus-merge/manifest'),
    () => import('./ch8.hdrplus-merge/view'),
  ),
  'ch8.bilateral-usm': pairLoader(
    () => import('./ch8.bilateral-usm/manifest'),
    () => import('./ch8.bilateral-usm/view'),
  ),
  'ch8.gamma-bits': pairLoader(
    () => import('./ch8.gamma-bits/manifest'),
    () => import('./ch8.gamma-bits/view'),
  ),
  'ch8.tmo-arena': pairLoader(
    () => import('./ch8.tmo-arena/manifest'),
    () => import('./ch8.tmo-arena/view'),
  ),
  'ch9.ycbcr-subsampling': pairLoader(
    () => import('./ch9.ycbcr-subsampling/manifest'),
    () => import('./ch9.ycbcr-subsampling/view'),
  ),
  'ch9.dct-jpeg': pairLoader(
    () => import('./ch9.dct-jpeg/manifest'),
    () => import('./ch9.dct-jpeg/view'),
  ),
  'ch9.gainmap-hdr': pairLoader(
    () => import('./ch9.gainmap-hdr/manifest'),
    () => import('./ch9.gainmap-hdr/view'),
  ),
  'ch9.display-microscope': pairLoader(
    () => import('./ch9.display-microscope/manifest'),
    () => import('./ch9.display-microscope/view'),
  ),
};
