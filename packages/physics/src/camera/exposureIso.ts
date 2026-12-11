export const ISO2720_K = 12.5;

export function exposureValue_EV(N: number, exposure_s: number): number {
  return Math.log2(N ** 2 / exposure_s);
}

export function exposureAtIso100_EV(N: number, exposure_s: number, iso: number): number {
  return exposureValue_EV(N, exposure_s) - Math.log2(iso / 100);
}

export function reflectedLuminance_cd_m2(EV: number, iso: number, meterK = ISO2720_K): number {
  return 2 ** EV * meterK / iso;
}

export function meterCompensation_EV(sceneReflectance: number, referenceReflectance = .125): number {
  return Math.log2(sceneReflectance / referenceReflectance);
}

export function saturationSpeed_iso(saturationExposure_lx_s: number): number {
  return 78 / saturationExposure_lx_s;
}

export function standardOutputSensitivity_iso(outputExposure_lx_s: number): number {
  return 10 / outputExposure_lx_s;
}

export function isoExposure_lx_s(saturationIso: number, outputIso: number) {
  const saturation_lx_s = 78 / saturationIso;
  const output_lx_s = 10 / outputIso;
  return { saturation_lx_s, output_lx_s, headroom_EV: Math.log2(saturation_lx_s / output_lx_s) };
}

export function imageIlluminance_lx(luminance_cd_m2: number, N: number, transmission = 1): number {
  return Math.PI * transmission * luminance_cd_m2 / (4 * N ** 2);
}

export function sensorLightExposure_lm_s(illuminance_lx: number, sensorArea_mm2: number, exposure_s: number): number {
  return illuminance_lx * sensorArea_mm2 * 1e-6 * exposure_s;
}

/** Same aspect ratio, view angle, shutter time and transmission. */
export function formatEquivalent(focalLength_mm: number, N: number, iso: number, crop: number) {
  return { focalLength_mm: focalLength_mm * crop, N: N * crop, iso: iso * crop ** 2 };
}
