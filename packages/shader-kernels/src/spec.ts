import type { ShaderKernelId } from '@ptp/lab-contract/shader';

export interface ShaderKernelSpec {
  id: `ptp_${string}`;
  group: ShaderKernelId;
  glsl: string;
  reference: (...inputs: number[]) => number | readonly number[];
}

export type ShaderKernelRegistry = Partial<Record<ShaderKernelSpec['id'], ShaderKernelSpec>>;
