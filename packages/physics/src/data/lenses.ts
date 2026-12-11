import type { GlassId } from './glass.ts';

export interface Asphere {
  readonly conic: number;
  readonly A4_mm3_inv?: number;
  readonly A6_mm5_inv?: number;
  readonly A8_mm7_inv?: number;
}

export interface LensSurface {
  readonly radius_mm: number;
  readonly gap_mm: number;
  readonly semiDiameter_mm: number;
  readonly mediumAfter: GlassId | number;
  readonly nominalIndex?: number;
  readonly stop?: true;
  readonly asphere?: Asphere;
}

type SurfaceRow = readonly [number, number, number, LensSurface['mediumAfter'], number?];

function prescription(rows: readonly SurfaceRow[], stopIndex: number): readonly LensSurface[] {
  return rows.map(([radius_mm, gap_mm, semiDiameter_mm, mediumAfter, nominalIndex], i) => ({
    radius_mm, gap_mm, semiDiameter_mm, mediumAfter,
    ...(nominalIndex === undefined ? {} : { nominalIndex }),
    ...(i === stopIndex ? { stop: true as const } : {}),
  }));
}

// Research/01 §2.2.2, Tronnier US2673491, Kolb et al. (1995), and PBRT.
// https://github.com/mmp/pbrt-v4-scenes/blob/master/lenses/dgauss.50mm.dat
// The aperture values here are the research model's mechanical aperture stops.
export const DOUBLE_GAUSS_50MM = prescription([
  [29.475, 3.760, 12.60, 'N-BAF10', 1.670],
  [84.830, .120, 12.60, 1],
  [19.275, 4.025, 11.50, 'N-BAF10', 1.670],
  [40.770, 3.275, 11.50, 'N-SF15', 1.699],
  [12.750, 5.705, 9, 1],
  [Infinity, 4.500, 8.55, 1],
  [-14.495, 1.180, 8.50, 'F5', 1.603],
  [40.770, 6.065, 10, 'N-LAK22', 1.658],
  [-20.385, .190, 10, 1],
  [437.065, 3.220, 10, 'N-LAF3', 1.717],
  [-39.730, 0, 10, 1],
], 5);

// Research/01 §2.2.3, Baker US2532751. Clear diameters are unspecified in this table.
// https://patents.google.com/patent/US2532751A/en
export const BAKER_DOUBLE_GAUSS_50MM = prescription([
  [28.7249, 4.3734, Infinity, 1.6176],
  [94.2301, .1491, Infinity, 1],
  [17.4437, 6.2121, Infinity, 1.6102],
  [Infinity, 1.8885, Infinity, 1.6056],
  [10.7346, 7.5540, Infinity, 1],
  [Infinity, 6.4606, Infinity, 1],
  [-13.5175, 1.8885, Infinity, 1.6056],
  [Infinity, 5.4170, Infinity, 1.6204],
  [-17.4934, .1491, Infinity, 1],
  [293.3703, 3.4291, Infinity, 1.6204],
  [-31.5576, 0, Infinity, 1],
], 5);

// Thin-element power prescriptions, research/01 §2.3.2.
export const ACHROMAT_50MM = { focalLength_mm: 50, positive: 'N-BK7', negative: 'N-F2' } as const;
export const FLUORITE_DOUBLET_50MM = { focalLength_mm: 50, positive: 'CaF2', negative: 'N-F2' } as const;

// Idealized thin, contacting elements. The power solver brings F, C and g to a common focus.
export const FLUORITE_APO_50MM = { focalLength_mm: 50, glasses: ['CaF2', 'N-BAF10', 'N-SF5'] } as const;
