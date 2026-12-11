import type { m3Zh } from './m3.zh';

/** M3 English dictionary batch (Ch.4–Ch.6). Populated in M3 without touching M2/M4 files. */
export const m3En = {} as const satisfies Record<keyof typeof m3Zh, string>;
