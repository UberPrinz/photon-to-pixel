import { expect, it } from 'vitest';
import { expectParity } from './parity-harness.ts';

it('accepts a one-code normalized byte error and rejects two codes', () => {
  expectParity([129 / 255, 254 / 255], [128 / 255, 1], 'unorm8');
  expect(() => expectParity([130 / 255], [128 / 255], 'unorm8')).toThrow();
});

it('uses relative float error and requires exact zero at a zero reference', () => {
  expectParity([0, -100.09, 0.0010009], [0, -100, 0.001], 'float');
  expect(() => expectParity([100.11], [100], 'float')).toThrow();
  expect(() => expectParity([1e-12], [0], 'float')).toThrow();
});

it('rejects mismatched lengths and non-finite samples', () => {
  expect(() => expectParity([], [0], 'float')).toThrow();
  expect(() => expectParity([NaN], [0], 'unorm8')).toThrow();
});
