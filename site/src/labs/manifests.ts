import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';
import { manifest as airySpecimenManifest } from './ch2.airy-mtf/manifest';

/**
 * Build-time SSR manifest table (imported ONLY by Astro server components).
 * Kept separate from runtime LAB_LOADERS so client shell never statically bundles lab code.
 */
export const LAB_MANIFESTS: Partial<Record<LabId, AnyLabManifest>> = {
  'ch2.airy-mtf': airySpecimenManifest as unknown as AnyLabManifest,
};

export function getLabManifest(id: LabId): AnyLabManifest {
  const m = LAB_MANIFESTS[id];
  if (!m) {
    throw new Error(`Lab manifest "${id}" is not registered in site/src/labs/manifests.ts`);
  }
  return m;
}
