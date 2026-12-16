export function fStop(focalLength_mm: number, entranceDiameter_mm: number): number {
  return focalLength_mm / entranceDiameter_mm;
}

export function workingFStop(N: number, magnification: number, pupilMagnification = 1): number {
  return N * (1 + Math.abs(magnification) / pupilMagnification);
}

export function tStop(N: number, transmission: number): number {
  return N / Math.sqrt(transmission);
}

export function circleOfConfusion_mm(sensorWidth_mm: number, sensorHeight_mm: number, divisor = 1500): number {
  return Math.hypot(sensorWidth_mm, sensorHeight_mm) / divisor;
}

export function hyperfocal_mm(f_mm: number, N: number, c_mm: number): number {
  return f_mm ** 2 / (N * c_mm) + f_mm;
}

export function depthOfField_mm(f_mm: number, N: number, c_mm: number, focus_mm: number) {
  const H_mm = hyperfocal_mm(f_mm, N, c_mm);
  const D_near_mm = focus_mm === Infinity ? H_mm - f_mm
    : focus_mm * (H_mm - f_mm) / (H_mm + focus_mm - 2 * f_mm);
  const D_far_mm = focus_mm >= H_mm ? Infinity : focus_mm * (H_mm - f_mm) / (H_mm - focus_mm);
  return { H_mm, D_near_mm, D_far_mm, DoF_mm: D_far_mm - D_near_mm };
}

export function defocusCircle_mm(f_mm: number, N: number, focus_mm: number, object_mm: number): number {
  if (focus_mm === object_mm) return 0;
  if (focus_mm === Infinity) return f_mm ** 2 / (N * object_mm);
  const relativeSeparation = object_mm === Infinity ? 1 : Math.abs(1 - focus_mm / object_mm);
  return f_mm ** 2 * relativeSeparation / (N * (focus_mm - f_mm));
}

export function starburstCount(blades: number): number {
  return blades % 2 === 0 ? blades : 2 * blades;
}

export function irisVertices_mm(blades: number, inscribedRadius_mm: number, rotation_deg = 0) {
  if (!Number.isInteger(blades) || blades < 3) throw new RangeError('IRIS_BLADES');
  const radius_mm = inscribedRadius_mm / Math.cos(Math.PI / blades);
  return Array.from({ length: blades }, (_, i) => {
    const angle = 2 * Math.PI * i / blades + rotation_deg * Math.PI / 180;
    return [radius_mm * Math.cos(angle), radius_mm * Math.sin(angle)] as const;
  });
}

export function starburstDirections_deg(blades: number, rotation_deg = 0): Float64Array {
  const count = starburstCount(blades);
  return Float64Array.from({ length: count }, (_, i) => ((rotation_deg + 180 / blades + i * 360 / count) % 360 + 360) % 360);
}

/** Iris pupil boundary from identical circular blade-edge segments.
 *  roundness 0 gives a polygon; 1 joins the same vertices with a circle.
 */
export function irisBoundaryRadius_mm(
  angle_deg: number, blades: number, inscribedRadius_mm: number, roundness = 0, rotation_deg = 0,
): number {
  if (!Number.isInteger(blades) || blades < 3) throw new RangeError('IRIS_BLADES');
  if (!(roundness >= 0 && roundness <= 1)) throw new RangeError('IRIS_ROUNDNESS');
  const sector_deg = 360 / blades;
  const local = (((angle_deg - rotation_deg) % sector_deg + sector_deg) % sector_deg - sector_deg / 2) * Math.PI / 180;
  if (roundness === 0 || inscribedRadius_mm === 0) return inscribedRadius_mm / Math.cos(local);
  const halfAngle = Math.PI / blades;
  const vertexRadius_mm = inscribedRadius_mm / Math.cos(halfAngle);
  const bladeRadius_mm = vertexRadius_mm / roundness;
  const halfChord_mm = inscribedRadius_mm * Math.tan(halfAngle);
  const center_mm = inscribedRadius_mm - Math.sqrt(bladeRadius_mm ** 2 - halfChord_mm ** 2);
  // Stable positive root of the ray–blade circle equation.
  const b = center_mm * Math.cos(local);
  const c = inscribedRadius_mm ** 2 - 2 * inscribedRadius_mm * center_mm + halfChord_mm ** 2;
  return c / (Math.sqrt(b * b + c) - b);
}
