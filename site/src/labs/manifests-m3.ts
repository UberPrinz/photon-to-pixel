import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';
import { manifest as ch4Meter } from './ch4.metering-equivalence/manifest';
import { manifest as ch4Shutter } from './ch4.focal-plane-shutter/manifest';
import { manifest as ch4Rolling } from './ch4.rolling-global/manifest';
import { manifest as ch5Cmos } from './ch5.pixel-stack-cds/manifest';
import { manifest as ch5Ptc } from './ch5.dcg-ptc/manifest';
import { manifest as ch6Blc } from './ch6.black-level/manifest';
import { manifest as ch6Front } from './ch6.raw-frontend/manifest';
import { manifest as ch6Gat } from './ch6.anscombe/manifest';

/** M3 batch manifests (Ch.4–Ch.6: 8 physics-driven labs). */
export const MANIFESTS_M3: Partial<Record<LabId, AnyLabManifest>> = {
  'ch4.metering-equivalence': ch4Meter as unknown as AnyLabManifest,
  'ch4.focal-plane-shutter': ch4Shutter as unknown as AnyLabManifest,
  'ch4.rolling-global': ch4Rolling as unknown as AnyLabManifest,
  'ch5.pixel-stack-cds': ch5Cmos as unknown as AnyLabManifest,
  'ch5.dcg-ptc': ch5Ptc as unknown as AnyLabManifest,
  'ch6.black-level': ch6Blc as unknown as AnyLabManifest,
  'ch6.raw-frontend': ch6Front as unknown as AnyLabManifest,
  'ch6.anscombe': ch6Gat as unknown as AnyLabManifest,
};
