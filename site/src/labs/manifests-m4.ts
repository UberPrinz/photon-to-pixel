import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';

/** M4 batch manifests (Ch.7–Ch.9). Populated in M4 without touching M2/M3 files. */
export const MANIFESTS_M4: Partial<Record<LabId, AnyLabManifest>> = {};
