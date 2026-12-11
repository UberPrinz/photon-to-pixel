import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';

/** M3 batch manifests (Ch.4–Ch.6). Populated in M3 without touching M2/M4 files. */
export const MANIFESTS_M3: Partial<Record<LabId, AnyLabManifest>> = {};
