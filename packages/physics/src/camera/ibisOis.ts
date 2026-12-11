import { RAD_PER_DEG } from '../data/constants.ts';

export function angularShake_um(angle_deg: number, focalLength_mm: number, magnification = 0): number {
  return 1000 * focalLength_mm * (1 + Math.abs(magnification)) * Math.tan(angle_deg * RAD_PER_DEG);
}

export function translationShake_um(translation_mm: number, magnification: number): number {
  return 1000 * translation_mm * magnification;
}

export function rollArc_um(imageRadius_mm: number, roll_deg: number): number {
  return 1000 * imageRadius_mm * roll_deg * RAD_PER_DEG;
}

/** Positive shifts apply in image coordinates. Positive roll rotates x toward y. */
export function projectFiveAxisShake_um(
  imageX_mm: number, imageY_mm: number, focalLength_mm: number, magnification: number,
  motion: { pitch_deg: number; yaw_deg: number; roll_deg: number; x_mm: number; y_mm: number },
) {
  const roll_rad = motion.roll_deg * RAD_PER_DEG;
  const c = Math.cos(roll_rad);
  const s = Math.sin(roll_rad);
  return {
    x_um: angularShake_um(motion.yaw_deg, focalLength_mm, magnification)
      + translationShake_um(motion.x_mm, magnification) + 1000 * ((c - 1) * imageX_mm - s * imageY_mm),
    y_um: angularShake_um(motion.pitch_deg, focalLength_mm, magnification)
      + translationShake_um(motion.y_mm, magnification) + 1000 * (s * imageX_mm + (c - 1) * imageY_mm),
  };
}

export function cipaStabilization_stops(tOff_s: number, tOn_s: number): number {
  return Math.log2(tOn_s / tOff_s);
}

export function stabilizedExposure_s(tOff_s: number, stabilization_stops: number): number {
  return tOff_s * 2 ** stabilization_stops;
}
