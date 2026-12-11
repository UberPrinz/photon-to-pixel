import type { m4Zh } from './m4.zh';

/** M4 English dictionary batch (Ch.7–Ch.9). Populated in M4 without touching M2/M3 files. */
export const m4En = {} as const satisfies Record<keyof typeof m4Zh, string>;
