import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';
import { manifest as ch1Blackbody } from './ch1.blackbody-spectrum/manifest';
import { manifest as ch1Cones } from './ch1.cones-metamerism/manifest';
import { manifest as ch2Pinhole } from './ch2.pinhole-lens/manifest';
import { manifest as ch2DoubleGauss } from './ch2.raytrace-double-gauss/manifest';
import { manifest as ch2Seidel } from './ch2.seidel-workshop/manifest';
import { manifest as ch2Coating } from './ch2.coating-ghost/manifest';
import { manifest as ch2Airy } from './ch2.airy-mtf/manifest';
import { manifest as ch3Iris } from './ch3.iris-bokeh/manifest';
import { manifest as ch3Pdaf } from './ch3.pdaf-cdaf/manifest';
import { manifest as ch3Ibis } from './ch3.ibis-stage/manifest';

/** M2 batch manifests (Ch.1–Ch.3: 10 physics-driven labs). */
export const MANIFESTS_M2: Partial<Record<LabId, AnyLabManifest>> = {
  'ch1.blackbody-spectrum': ch1Blackbody as unknown as AnyLabManifest,
  'ch1.cones-metamerism': ch1Cones as unknown as AnyLabManifest,
  'ch2.pinhole-lens': ch2Pinhole as unknown as AnyLabManifest,
  'ch2.raytrace-double-gauss': ch2DoubleGauss as unknown as AnyLabManifest,
  'ch2.seidel-workshop': ch2Seidel as unknown as AnyLabManifest,
  'ch2.coating-ghost': ch2Coating as unknown as AnyLabManifest,
  'ch2.airy-mtf': ch2Airy as unknown as AnyLabManifest,
  'ch3.iris-bokeh': ch3Iris as unknown as AnyLabManifest,
  'ch3.pdaf-cdaf': ch3Pdaf as unknown as AnyLabManifest,
  'ch3.ibis-stage': ch3Ibis as unknown as AnyLabManifest,
};
