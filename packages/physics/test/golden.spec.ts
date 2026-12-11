import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import type { GoldenTestCase } from '@ptp/lab-contract/golden';
import { goldenFunctions } from './golden-registry.ts';

function isTypedArray(value: unknown): value is ArrayLike<number | bigint> {
  return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

function assertOutput(
  actual: unknown, expected: unknown, fixture: GoldenTestCase, path = 'output', exact = false,
): void {
  if (isTypedArray(actual)) {
    const bytes = actual instanceof Uint8Array || actual instanceof Uint8ClampedArray || actual instanceof Int8Array;
    assertOutput(Array.from(actual), expected, fixture, path, exact || bytes);
  } else if (typeof actual === 'number' && typeof expected === 'number' && !exact
      && fixture.precision !== 'uint8' && Number.isFinite(actual) && Number.isFinite(expected)) {
    const abs = fixture.tol_abs ?? (fixture.tol_rel === undefined ? 1e-6 : 0);
    const rel = fixture.tol_rel ?? 0;
    expect(Math.abs(actual - expected), path).toBeLessThanOrEqual(Math.max(abs, rel * Math.abs(expected)));
  } else if (Array.isArray(expected) && Array.isArray(actual)) {
    expect(actual.length, path).toBe(expected.length);
    expected.forEach((value, i) => assertOutput(actual[i], value, fixture, `${path}[${i}]`, exact));
  } else if (expected && actual && typeof expected === 'object' && typeof actual === 'object'
      && !Array.isArray(expected) && !Array.isArray(actual)) {
    const fields = Object.entries(expected);
    expect(Object.keys(actual).sort(), path).toEqual(Object.keys(expected).sort());
    for (const [key, value] of fields) {
      assertOutput((actual as Record<string, unknown>)[key], value, fixture, `${path}.${key}`, exact);
    }
  } else {
    expect(actual, path).toStrictEqual(expected);
  }
}

it('applies tolerance to floating-point results and exact equality to byte results', () => {
  const fixture: GoldenTestCase = {
    id: 'tolerance-check',
    source: 'harness',
    fn: 'test#sample',
    inputs: {},
    expected: [100, 0],
    tol_rel: 1e-3,
    tol_abs: 1e-6,
  };
  assertOutput(new Float64Array([100.09, 1e-7]), fixture.expected, fixture);
  expect(() => assertOutput([100.11, 0], fixture.expected, fixture)).toThrow();
  expect(() => assertOutput(new Uint8Array([101, 0]), fixture.expected, { ...fixture, tol_abs: 1 })).toThrow();
  expect(() => assertOutput([100.09, 0], fixture.expected, { ...fixture, precision: 'uint8' })).toThrow();
});

for (let chapter = 1; chapter <= 9; chapter += 1) {
  const file = `ch0${chapter}.yaml`;
  const fixtures: unknown = parse(readFileSync(new URL(`../golden/${file}`, import.meta.url), 'utf8'));
  if (!Array.isArray(fixtures)) throw new TypeError(`${file} must contain a list of Golden fixtures`);
  for (const fixture of fixtures as GoldenTestCase[]) {
    it(`${file} · ${fixture.id}`, () => {
      expect(fixture.id).toBeTruthy();
      expect(fixture.source).toBeTruthy();
      expect(fixture.fn).toMatch(/^[^#]+#[^#]+$/);
      expect(fixture.inputs !== null && typeof fixture.inputs === 'object' && !Array.isArray(fixture.inputs)).toBe(true);
      expect(Object.hasOwn(fixture, 'expected')).toBe(true);
      expect([undefined, 'float64', 'uint8']).toContain(fixture.precision);
      for (const tolerance of [fixture.tol_abs, fixture.tol_rel]) {
        if (tolerance !== undefined) expect(Number.isFinite(tolerance) && tolerance >= 0).toBe(true);
      }
      const evaluate = goldenFunctions[fixture.fn];
      if (!evaluate) throw new Error(`Unregistered Golden function: ${fixture.fn}`);
      assertOutput(evaluate(fixture.inputs), fixture.expected, fixture);
    });
  }
}
