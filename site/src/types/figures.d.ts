declare module '../figures/fig00-specimen/build.mjs' {
  import type { AnatomyBuildResult } from '@ptp/lab-contract';
  export function build(): Promise<AnatomyBuildResult>;
}
