import { FRAUNHOFER_nm, RAD_PER_DEG } from '../data/constants.ts';
import { DOUBLE_GAUSS_50MM, type LensSurface } from '../data/lenses.ts';
import { paraxialLens, projectRayToZ_mm, surfaceIndex, traceLens, type TraceOptions } from './raytrace.ts';

export function lensPupils(surfaces: readonly LensSurface[], wavelength_nm: number, options: TraceOptions = {}) {
  const stopIndex = surfaces.findIndex(surface => surface.stop);
  if (stopIndex < 0) return null;
  const stop = surfaces[stopIndex]!;
  const front = paraxialLens(surfaces.slice(0, stopIndex + 1), wavelength_nm, options);
  const rear = paraxialLens(surfaces.slice(stopIndex), wavelength_nm, {
    ...options, incidentIndex: surfaceIndex(stop, wavelength_nm, options.nominal ?? false),
  });
  const objectIndex = options.incidentIndex ?? 1;
  const imageIndex = surfaceIndex(surfaces.at(-1)!, wavelength_nm, options.nominal ?? false);
  const diameter_mm = 2 * (options.stopRadius_mm ?? stop.semiDiameter_mm);
  const entranceMagnification = 1 / Math.abs(front.matrix.A);
  const exitMagnification = 1 / Math.abs(rear.matrix.D);
  return {
    entranceZ_mm: objectIndex * front.matrix.B_mm / front.matrix.A,
    exitZ_mm: front.lastVertex_mm + rear.lastVertex_mm - imageIndex * rear.matrix.B_mm / rear.matrix.D,
    entranceMagnification, exitMagnification,
    entranceDiameter_mm: diameter_mm * entranceMagnification,
    exitDiameter_mm: diameter_mm * exitMagnification,
  };
}

export function doubleGaussParaxial(wavelength_nm: number = FRAUNHOFER_nm.d, options: TraceOptions = {}) {
  const cardinal = paraxialLens(DOUBLE_GAUSS_50MM, wavelength_nm, options);
  const pupils = lensPupils(DOUBLE_GAUSS_50MM, wavelength_nm, options)!;
  return { ...cardinal, ...pupils, fNumber: cardinal.EFL_mm / pupils.entranceDiameter_mm };
}

export function doubleGaussAxial(height_mm: number, wavelength_nm: number = FRAUNHOFER_nm.d) {
  const cardinal = doubleGaussParaxial(wavelength_nm);
  const trace = traceLens({ origin_mm: [0, height_mm, -1], direction: [0, 0, 1] }, DOUBLE_GAUSS_50MM, wavelength_nm);
  if (trace.status !== 'transmitted') return { trace, BFL_mm: null, LSA_mm: null };
  const { origin_mm, direction } = trace.ray;
  const BFL_mm = height_mm === 0 ? cardinal.BFL_mm
    : origin_mm[2] - origin_mm[1] * direction[2] / direction[1] - cardinal.lastVertex_mm;
  return { trace, BFL_mm, LSA_mm: BFL_mm - cardinal.BFL_mm };
}

function traceFieldRay(
  entranceZ_mm: number, field_deg: number, pupilX_mm: number, pupilY_mm: number, wavelength_nm: number,
) {
  const z_mm = -100;
  const angle_rad = field_deg * RAD_PER_DEG;
  return traceLens({
    origin_mm: [pupilX_mm, pupilY_mm + (z_mm - entranceZ_mm) * Math.tan(angle_rad), z_mm],
    direction: [0, Math.sin(angle_rad), Math.cos(angle_rad)],
  }, DOUBLE_GAUSS_50MM, wavelength_nm);
}

export function doubleGaussField(
  field_deg: number, pupilY_mm: number, wavelength_nm: number = FRAUNHOFER_nm.d, pupilX_mm = 0,
) {
  const { entranceZ_mm, imageZ_mm } = doubleGaussParaxial(wavelength_nm);
  const trace = traceFieldRay(entranceZ_mm, field_deg, pupilX_mm, pupilY_mm, wavelength_nm);
  const image_mm = trace.status === 'transmitted' ? projectRayToZ_mm(trace.ray, imageZ_mm) : null;
  return { trace, image_mm };
}

export function naturalVignetting(field_deg: number): number {
  return Math.cos(field_deg * RAD_PER_DEG) ** 4;
}

export function circleOverlap_mm2(radiusA_mm: number, radiusB_mm: number, centerDistance_mm: number): number {
  const s = Math.abs(centerDistance_mm);
  if (s >= radiusA_mm + radiusB_mm) return 0;
  if (s <= Math.abs(radiusA_mm - radiusB_mm)) return Math.PI * Math.min(radiusA_mm, radiusB_mm) ** 2;
  const a2 = radiusA_mm ** 2;
  const b2 = radiusB_mm ** 2;
  const clip = (x: number) => Math.min(1, Math.max(-1, x));
  const thetaA = Math.acos(clip((s * s + a2 - b2) / (2 * s * radiusA_mm)));
  const thetaB = Math.acos(clip((s * s + b2 - a2) / (2 * s * radiusB_mm)));
  const area = a2 * thetaA + b2 * thetaB
    - .5 * Math.sqrt((-s + radiusA_mm + radiusB_mm) * (s + radiusA_mm - radiusB_mm)
      * (s - radiusA_mm + radiusB_mm) * (s + radiusA_mm + radiusB_mm));
  return Math.max(0, area);
}

export function catEyeVignetting(
  field_deg: number, separation_mm: number, radiusA_mm: number, radiusB_mm: number,
): number {
  const shift_mm = separation_mm * Math.tan(field_deg * RAD_PER_DEG);
  return circleOverlap_mm2(radiusA_mm, radiusB_mm, shift_mm) / (Math.PI * Math.min(radiusA_mm, radiusB_mm) ** 2);
}

/** Interleaved x/y spot diagram from a uniformly spaced disk of entrance-pupil rays. */
export function doubleGaussSpot_mm(
  field_deg: number, samplesAcross: number, wavelength_nm: number = FRAUNHOFER_nm.d, defocus_mm = 0,
) {
  if (!Number.isSafeInteger(samplesAcross) || samplesAcross < 1) throw new RangeError('PUPIL_GRID');
  const { entranceDiameter_mm, entranceZ_mm, imageZ_mm } = doubleGaussParaxial(wavelength_nm);
  const radius_mm = entranceDiameter_mm / 2;
  const spots: number[] = [];
  let incidentCount = 0;
  for (let iy = 0; iy < samplesAcross; iy += 1) {
    const v = 2 * (iy + .5) / samplesAcross - 1;
    for (let ix = 0; ix < samplesAcross; ix += 1) {
      const u = 2 * (ix + .5) / samplesAcross - 1;
      if (u * u + v * v > 1) continue;
      incidentCount += 1;
      const trace = traceFieldRay(entranceZ_mm, field_deg, radius_mm * u, radius_mm * v, wavelength_nm);
      if (trace.status !== 'transmitted') continue;
      const [x_mm, y_mm] = projectRayToZ_mm(trace.ray, imageZ_mm + defocus_mm);
      spots.push(x_mm, y_mm);
    }
  }
  return { points_mm: Float64Array.from(spots), incidentCount, transmittedCount: spots.length / 2 };
}
