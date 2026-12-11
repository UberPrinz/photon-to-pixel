import type { LabId } from '@ptp/lab-contract';
import type { LabModule } from './registry';

/** M3 lazy lab loaders (Ch.4–Ch.6). Populated in M3 without touching M2/M4 files. */
export const LOADERS_M3: Partial<Record<LabId, () => Promise<LabModule>>> = {};
