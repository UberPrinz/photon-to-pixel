import { OPTICAL_GLASS, sellmeierIndex } from '../data/glass.ts';
import type { LensSurface } from '../data/lenses.ts';
import { asphereSagAndSlope } from './seidel.ts';

export type Vec3 = readonly [number, number, number];
export interface Ray {
  readonly origin_mm: Vec3;
  readonly direction: Vec3;
}

const EPS_mm = 1e-10;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = ([x, y, z]: Vec3, k: number): Vec3 => [x * k, y * k, z * k];
const normalize = (v: Vec3): Vec3 => scale(v, 1 / Math.hypot(...v));
const at = (ray: Ray, t_mm: number): Vec3 => [
  ray.origin_mm[0] + ray.direction[0] * t_mm,
  ray.origin_mm[1] + ray.direction[1] * t_mm,
  ray.origin_mm[2] + ray.direction[2] * t_mm,
];

/** Both vectors are normalized internally. The normal may face either side. */
export function refract(direction: Vec3, normal: Vec3, nIncident: number, nTransmitted: number): Vec3 | null {
  const d = normalize(direction);
  const unitNormal = normalize(normal);
  const facing = dot(d, unitNormal) > 0 ? scale(unitNormal, -1) : unitNormal;
  const cosI = -dot(d, facing);
  const ratio = nIncident / nTransmitted;
  const cosT2 = 1 - ratio ** 2 * Math.max(0, 1 - cosI ** 2);
  if (cosT2 < 0) return null;
  const normalWeight = ratio * cosI - Math.sqrt(cosT2);
  return normalize([
    ratio * d[0] + normalWeight * facing[0],
    ratio * d[1] + normalWeight * facing[1],
    ratio * d[2] + normalWeight * facing[2],
  ]);
}

function sphereIntersection_mm(ray: Ray, vertex_mm: number, radius_mm: number): number | null {
  if (!Number.isFinite(radius_mm)) {
    const t = (vertex_mm - ray.origin_mm[2]) / ray.direction[2];
    return Number.isFinite(t) && t >= -EPS_mm ? Math.max(0, t) : null;
  }
  const [x, y, z] = ray.origin_mm;
  const zz = z - vertex_mm;
  const b = dot(ray.direction, [x, y, zz - radius_mm]);
  // Expand around the vertex to avoid subtracting two large radius squares.
  const c = x * x + y * y + zz * (zz - 2 * radius_mm);
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const q = -b - (b < 0 ? -1 : 1) * Math.sqrt(discriminant);
  let nearest = Infinity;
  for (const t of q === 0 ? [-b] : [q, c / q]) {
    if (t < -EPS_mm) continue;
    const dz_mm = zz + t * ray.direction[2];
    if ((dz_mm - radius_mm) * Math.sign(radius_mm) <= EPS_mm) nearest = Math.min(nearest, t);
  }
  return Number.isFinite(nearest) ? Math.max(0, nearest) : null;
}

interface SurfaceHit {
  readonly point_mm: Vec3;
  readonly normal: Vec3;
}

function intersectNormalized(ray: Ray, vertex_mm: number, surface: LensSurface): SurfaceHit | null {
  const { radius_mm, asphere } = surface;
  const sphereT = sphereIntersection_mm(ray, vertex_mm, radius_mm);
  if (!asphere) {
    if (sphereT === null) return null;
    const point_mm = at(ray, sphereT);
    const normal: Vec3 = Number.isFinite(radius_mm)
      ? normalize([-point_mm[0] / radius_mm, -point_mm[1] / radius_mm, 1 - (point_mm[2] - vertex_mm) / radius_mm])
      : [0, 0, 1];
    return { point_mm, normal };
  }
  let t_mm = sphereT ?? (vertex_mm - ray.origin_mm[2]) / ray.direction[2];
  for (let i = 0; i < 32 && Number.isFinite(t_mm); i += 1) {
    const point_mm = at(ray, t_mm);
    const [x_mm, y_mm, z_mm] = point_mm;
    const r_mm = Math.hypot(x_mm, y_mm);
    const { sag_mm, slope } = asphereSagAndSlope(r_mm, radius_mm, asphere);
    const radialSlope = r_mm === 0 ? 0 : slope / r_mm;
    const gradient: Vec3 = [-x_mm * radialSlope, -y_mm * radialSlope, 1];
    const residual_mm = z_mm - vertex_mm - sag_mm;
    if (Math.abs(residual_mm) <= EPS_mm) {
      return t_mm < -EPS_mm ? null : { point_mm, normal: normalize(gradient) };
    }
    t_mm -= residual_mm / dot(gradient, ray.direction);
  }
  return null;
}

export function intersectSurface(ray: Ray, vertex_mm: number, surface: LensSurface): SurfaceHit | null {
  return intersectNormalized({ ...ray, direction: normalize(ray.direction) }, vertex_mm, surface);
}

export function surfaceIndex(surface: LensSurface, wavelength_nm: number, nominal: boolean): number {
  const medium = surface.mediumAfter;
  if (nominal && surface.nominalIndex !== undefined) return surface.nominalIndex;
  return typeof medium === 'number' ? medium : sellmeierIndex(wavelength_nm, OPTICAL_GLASS[medium]);
}

export interface TraceOptions {
  readonly incidentIndex?: number;
  readonly nominal?: boolean;
  readonly stopRadius_mm?: number;
}

export interface RayTraceResult {
  readonly ray: Ray;
  readonly points_mm: readonly Vec3[];
  /** One-based prescription surface index, zero when the ray clears the stack. */
  readonly surface: number;
  readonly status: 'transmitted' | 'clipped' | 'missed' | 'tir';
}

export function traceLens(
  input: Ray, surfaces: readonly LensSurface[], wavelength_nm: number, options: TraceOptions = {},
): RayTraceResult {
  let ray = { ...input, direction: normalize(input.direction) };
  const points_mm = [ray.origin_mm];
  let vertex_mm = 0;
  let currentIndex = options.incidentIndex ?? 1;
  for (const [i, surface] of surfaces.entries()) {
    const hit = intersectNormalized(ray, vertex_mm, surface);
    if (!hit) return { ray, points_mm, surface: i + 1, status: 'missed' };
    points_mm.push(hit.point_mm);
    const limit_mm = surface.stop ? options.stopRadius_mm ?? surface.semiDiameter_mm : surface.semiDiameter_mm;
    if (Math.hypot(hit.point_mm[0], hit.point_mm[1]) > limit_mm) {
      return { ray, points_mm, surface: i + 1, status: 'clipped' };
    }
    const nextIndex = surfaceIndex(surface, wavelength_nm, options.nominal ?? false);
    const direction = currentIndex === nextIndex
      ? ray.direction : refract(ray.direction, hit.normal, currentIndex, nextIndex);
    if (!direction) return { ray, points_mm, surface: i + 1, status: 'tir' };
    ray = { origin_mm: hit.point_mm, direction };
    currentIndex = nextIndex;
    vertex_mm += surface.gap_mm;
  }
  return { ray, points_mm, surface: 0, status: 'transmitted' };
}

export function projectRayToZ_mm(ray: Ray, z_mm: number): Vec3 {
  return at(ray, (z_mm - ray.origin_mm[2]) / ray.direction[2]);
}

export interface RayMatrix {
  readonly A: number;
  readonly B_mm: number;
  readonly C_mm_inv: number;
  readonly D: number;
}

export const IDENTITY_RAY_MATRIX: RayMatrix = { A: 1, B_mm: 0, C_mm_inv: 0, D: 1 };

export function multiplyRayMatrices(left: RayMatrix, right: RayMatrix): RayMatrix {
  return {
    A: left.A * right.A + left.B_mm * right.C_mm_inv,
    B_mm: left.A * right.B_mm + left.B_mm * right.D,
    C_mm_inv: left.C_mm_inv * right.A + left.D * right.C_mm_inv,
    D: left.C_mm_inv * right.B_mm + left.D * right.D,
  };
}

/** ABCD operates on (height in mm, refractive index times paraxial slope). */
export function paraxialLens(surfaces: readonly LensSurface[], wavelength_nm: number, options: TraceOptions = {}) {
  let matrix = IDENTITY_RAY_MATRIX;
  let vertex_mm = 0;
  let petzval_mm_inv = 0;
  let current = options.incidentIndex ?? 1;
  for (const [i, surface] of surfaces.entries()) {
    const next = surfaceIndex(surface, wavelength_nm, options.nominal ?? false);
    const power_mm_inv = (next - current) / surface.radius_mm;
    petzval_mm_inv += power_mm_inv / (current * next);
    matrix = multiplyRayMatrices({ ...IDENTITY_RAY_MATRIX, C_mm_inv: -power_mm_inv }, matrix);
    if (i < surfaces.length - 1) {
      matrix = multiplyRayMatrices({ ...IDENTITY_RAY_MATRIX, B_mm: surface.gap_mm / next }, matrix);
      vertex_mm += surface.gap_mm;
    }
    current = next;
  }
  const objectIndex = options.incidentIndex ?? 1;
  const { A, C_mm_inv, D } = matrix;
  const EFL_mm = -current / C_mm_inv;
  const BFL_mm = -current * A / C_mm_inv;
  const FFL_mm = -objectIndex * D / C_mm_inv;
  return {
    matrix, EFL_mm, BFL_mm, FFL_mm, petzval_mm_inv,
    imageZ_mm: vertex_mm + BFL_mm,
    H1_mm: objectIndex * (D - 1) / C_mm_inv,
    H2_mm: vertex_mm + current * (1 - A) / C_mm_inv,
    lastVertex_mm: vertex_mm,
  };
}
