export type KernelRef = `${string}#${string}`;

export interface GoldenTestCase {
  id: string;
  source: string;
  fn: KernelRef;
  inputs: Readonly<Record<string, unknown>>;
  expected: unknown;
  tol_rel?: number;
  tol_abs?: number;
  /** Integer 8-bit outputs use strict equality. */
  precision?: 'float64' | 'uint8';
}
