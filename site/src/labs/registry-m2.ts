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

/** M2 lazy lab loaders (Ch.1–Ch.3: 10 physics-driven labs). */
export const LOADERS_M2: Partial<Record<LabId, () => Promise<LabModule>>> = {
  'ch1.blackbody-spectrum': pairLoader(
    () => import('./ch1.blackbody-spectrum/manifest'),
    () => import('./ch1.blackbody-spectrum/view'),
  ),
  'ch1.cones-metamerism': pairLoader(
    () => import('./ch1.cones-metamerism/manifest'),
    () => import('./ch1.cones-metamerism/view'),
  ),
  'ch2.pinhole-lens': pairLoader(
    () => import('./ch2.pinhole-lens/manifest'),
    () => import('./ch2.pinhole-lens/view'),
  ),
  'ch2.raytrace-double-gauss': pairLoader(
    () => import('./ch2.raytrace-double-gauss/manifest'),
    () => import('./ch2.raytrace-double-gauss/view'),
  ),
  'ch2.seidel-workshop': pairLoader(
    () => import('./ch2.seidel-workshop/manifest'),
    () => import('./ch2.seidel-workshop/view'),
  ),
  'ch2.coating-ghost': pairLoader(
    () => import('./ch2.coating-ghost/manifest'),
    () => import('./ch2.coating-ghost/view'),
  ),
  'ch2.airy-mtf': pairLoader(
    () => import('./ch2.airy-mtf/manifest'),
    () => import('./ch2.airy-mtf/view'),
  ),
  'ch3.iris-bokeh': pairLoader(
    () => import('./ch3.iris-bokeh/manifest'),
    () => import('./ch3.iris-bokeh/view'),
  ),
  'ch3.pdaf-cdaf': pairLoader(
    () => import('./ch3.pdaf-cdaf/manifest'),
    () => import('./ch3.pdaf-cdaf/view'),
  ),
  'ch3.ibis-stage': pairLoader(
    () => import('./ch3.ibis-stage/manifest'),
    () => import('./ch3.ibis-stage/view'),
  ),
};
