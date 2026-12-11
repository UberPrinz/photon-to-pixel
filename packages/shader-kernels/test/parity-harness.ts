import { expect } from 'vitest';

export function expectParity(
  gpu: ArrayLike<number>, cpu: ArrayLike<number>, precision: 'unorm8' | 'float',
): void {
  expect(gpu.length).toBe(cpu.length);
  for (let i = 0; i < cpu.length; i += 1) {
    const reference = cpu[i];
    const measured = gpu[i];
    if (reference === undefined || measured === undefined
        || !Number.isFinite(reference) || !Number.isFinite(measured)) {
      throw new TypeError(`Non-finite parity sample at index ${i}`);
    }
    const error = Math.abs(measured - reference);
    const tolerance = precision === 'unorm8' ? 1 / 255 : Math.abs(reference) * 1e-3;
    // Permit roundoff in the subtraction of normalized byte values.
    const roundoff = precision === 'unorm8' ? Number.EPSILON : 0;
    expect(error, `sample[${i}]`).toBeLessThanOrEqual(tolerance + roundoff);
  }
}
