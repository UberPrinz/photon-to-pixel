declare module '../figures/fig21-bench/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { projection?: unknown }>;
}
declare module '../figures/fig31-iris/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { projection?: unknown }>;
}
declare module '../figures/fig32-pdaf/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { backSvg?: string; frontSvg?: string; camera?: unknown; view?: { w: number; h: number } }>;
}
declare module '../figures/fig33-ibis/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { projection?: unknown }>;
}
declare module '../figures/fig42-shutter/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { projection?: unknown }>;
}
declare module '../figures/fig51-cmos/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { backSvg?: string; frontSvg?: string; camera?: unknown; view?: { w: number; h: number } }>;
}
declare module '../figures/fig94-subpixel/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult & { projection?: unknown }>;
}
