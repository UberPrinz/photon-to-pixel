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

/** M3 lazy lab loaders (Ch.4–Ch.6: 8 physics-driven labs). */
export const LOADERS_M3: Partial<Record<LabId, () => Promise<LabModule>>> = {
  'ch4.metering-equivalence': pairLoader(
    () => import('./ch4.metering-equivalence/manifest'),
    () => import('./ch4.metering-equivalence/view'),
  ),
  'ch4.focal-plane-shutter': pairLoader(
    () => import('./ch4.focal-plane-shutter/manifest'),
    () => import('./ch4.focal-plane-shutter/view'),
  ),
  'ch4.rolling-global': pairLoader(
    () => import('./ch4.rolling-global/manifest'),
    () => import('./ch4.rolling-global/view'),
  ),
  'ch5.pixel-stack-cds': pairLoader(
    () => import('./ch5.pixel-stack-cds/manifest'),
    () => import('./ch5.pixel-stack-cds/view'),
  ),
  'ch5.dcg-ptc': pairLoader(
    () => import('./ch5.dcg-ptc/manifest'),
    () => import('./ch5.dcg-ptc/view'),
  ),
  'ch6.black-level': pairLoader(
    () => import('./ch6.black-level/manifest'),
    () => import('./ch6.black-level/view'),
  ),
  'ch6.raw-frontend': pairLoader(
    () => import('./ch6.raw-frontend/manifest'),
    () => import('./ch6.raw-frontend/view'),
  ),
  'ch6.anscombe': pairLoader(
    () => import('./ch6.anscombe/manifest'),
    () => import('./ch6.anscombe/view'),
  ),
};
