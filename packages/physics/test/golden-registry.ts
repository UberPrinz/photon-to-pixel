import type { GoldenTestCase } from '@ptp/lab-contract/golden';
import { sanitizeReferenceShot } from '../src/chain/reference-shot.ts';
import { goldenA } from './golden-a.ts';
import { goldenB } from './golden-b.ts';

export type GoldenFunction = (inputs: GoldenTestCase['inputs']) => unknown;
export type GoldenRegistry = Partial<Record<GoldenTestCase['fn'], GoldenFunction>>;

export const goldenFunctions: GoldenRegistry = {
  'chain/reference-shot#sanitizeReferenceShot': sanitizeReferenceShot,
  ...goldenA,
  ...goldenB,
};
