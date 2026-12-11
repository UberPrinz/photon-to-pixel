import { defocusCircle_mm } from '../../../physics/src/camera/apertureDof.ts';
import { siliconTransmission } from '../../../physics/src/camera/cmosPixel.ts';
import { efcsRayTransmission, sinusoidalFlicker } from '../../../physics/src/camera/shutterKinematics.ts';
import type { ShaderKernelRegistry, ShaderKernelSpec } from '../spec.ts';
import { HASH_SHOT_READ_NOISE, hashShotReadNoise_e } from './noise.ts';

const silicon = `
float ptp_silicon_transmission(float alpha_cm_inv, float depth_um) {
  return exp(-alpha_cm_inv * depth_um * 0.0001);
}
`;

const defocus = `
float ptp_defocus_circle(float focal_mm, float N, float focus_mm, float object_mm) {
  return focal_mm * focal_mm * abs(1.0 - focus_mm / object_mm) / (N * (focus_mm - focal_mm));
}
`;

const flicker = `
float ptp_sinusoidal_flicker(float rowStart_s, float exposure_s, float flicker_Hz,
    float modulation, float phase_rad) {
  float h = 3.141592653589793 * flicker_Hz * exposure_s;
  float envelope = abs(h) < 0.0001 ? 1.0 : sin(h) / h;
  return 1.0 + modulation * envelope
    * cos(6.283185307179586 * flicker_Hz * rowStart_s + h + phase_rad);
}
`;

const efcs = `
float ptp_efcs_ray_transmission(float slitWidth_mm, float curtainOffset_mm, float relativeSlope) {
  return max(0.0, 1.0 + curtainOffset_mm * relativeSlope / slitWidth_mm);
}
`;

const kernels: readonly ShaderKernelSpec[] = [
  { id: 'ptp_silicon_transmission', group: 'camera', glsl: silicon, reference: siliconTransmission },
  { id: 'ptp_defocus_circle', group: 'camera', glsl: defocus, reference: defocusCircle_mm },
  { id: 'ptp_sinusoidal_flicker', group: 'camera', glsl: flicker, reference: sinusoidalFlicker },
  { id: 'ptp_efcs_ray_transmission', group: 'camera', glsl: efcs, reference: efcsRayTransmission },
  { id: 'ptp_hash_shot_read_noise', group: 'camera', glsl: HASH_SHOT_READ_NOISE, reference: hashShotReadNoise_e },
];

export const camera: ShaderKernelRegistry = Object.fromEntries(kernels.map(kernel => [kernel.id, kernel]));
