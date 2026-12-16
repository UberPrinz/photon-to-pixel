import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';
import { MANIFESTS_M2 } from './manifests-m2';
import { MANIFESTS_M3 } from './manifests-m3';
import { MANIFESTS_M4 } from './manifests-m4';

/**
 * Build-time SSR manifest table (imported ONLY by Astro server components).
 * Merged from M2/M3/M4 batch modules for conflict-free parallel chapter delivery.
 */
export const LAB_MANIFESTS: Partial<Record<LabId, AnyLabManifest>> = {
  ...MANIFESTS_M2,
  ...MANIFESTS_M3,
  ...MANIFESTS_M4,
};

export function getLabManifest(id: LabId): AnyLabManifest {
  const m = LAB_MANIFESTS[id];
  if (!m) {
    throw new Error(`Lab manifest "${id}" is not registered in site/src/labs/manifests.ts`);
  }
  return m;
}
