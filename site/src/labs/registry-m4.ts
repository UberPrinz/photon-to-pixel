import type { LabId } from '@ptp/lab-contract';
import type { LabModule } from './registry';

/** M4 lazy lab loaders (Ch.7–Ch.9). Populated in M4 without touching M2/M3 files. */
export const LOADERS_M4: Partial<Record<LabId, () => Promise<LabModule>>> = {};
