import { optics } from './optics/index.ts';
import { camera } from './camera/index.ts';
import { isp } from './isp/index.ts';
import { display } from './display/index.ts';

export type { ShaderKernelSpec, ShaderKernelRegistry } from './spec.ts';
export const shaderKernels = { optics, camera, isp, display } as const;
