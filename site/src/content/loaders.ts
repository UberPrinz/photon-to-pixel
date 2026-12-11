import { parse } from 'yaml';
import { REFERENCE_SHOT } from '@ptp/physics';
import referencesRaw from './references.yaml?raw';
import glossaryRaw from './glossary.yaml?raw';

export interface ReferenceEntry {
  readonly id: string;
  readonly authors: string;
  readonly year: number;
  readonly title: string;
  readonly venue: string;
  readonly note_zh: string;
  readonly note_en: string;
  readonly chapters: readonly string[];
}

export interface GlossaryEntry {
  readonly id: string;
  readonly zh: string;
  readonly en: string;
  readonly def_zh: string;
  readonly def_en: string;
}

let cachedRefs: readonly ReferenceEntry[] | null = null;
let cachedGlossary: readonly GlossaryEntry[] | null = null;

export function loadReferences(): readonly ReferenceEntry[] {
  if (!cachedRefs) {
    cachedRefs = parse(referencesRaw) as ReferenceEntry[];
  }
  return cachedRefs;
}

export function getReferenceById(id: string): ReferenceEntry {
  const list = loadReferences();
  const found = list.find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`Unknown citation id "${id}" in references.yaml`);
  }
  return found;
}

export function getReferenceIndex(id: string): number {
  const list = loadReferences();
  const idx = list.findIndex((entry) => entry.id === id);
  if (idx < 0) {
    throw new Error(`Unknown citation id "${id}" in references.yaml`);
  }
  return idx + 1;
}

export function loadGlossary(): readonly GlossaryEntry[] {
  if (!cachedGlossary) {
    cachedGlossary = parse(glossaryRaw) as GlossaryEntry[];
  }
  return cachedGlossary;
}

export function getGlossaryTerm(id: string): GlossaryEntry {
  const found = loadGlossary().find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`Unknown glossary term id "${id}" in glossary.yaml`);
  }
  return found;
}

export function resolveValRef(ref: string): string {
  switch (ref) {
    case 'shot.focalLength_mm':
      return `${REFERENCE_SHOT.focalLength_mm} mm`;
    case 'shot.fNumber':
      return `f/${REFERENCE_SHOT.fNumber}`;
    case 'shot.sensor':
      return `${REFERENCE_SHOT.sensorWidth_mm}×${REFERENCE_SHOT.sensorHeight_mm} mm`;
    case 'shot.pixelPitch_um':
      return `${REFERENCE_SHOT.pixelPitch_um} µm`;
    case 'shot.bitDepth':
      return `${REFERENCE_SHOT.bitDepth}-bit`;
    case 'shot.wbK':
      return `${REFERENCE_SHOT.wbK} K (${REFERENCE_SHOT.whitePoint})`;
    case 'shot.iso':
      return `ISO ${REFERENCE_SHOT.iso}`;
    case 'shot.shutter_s':
      return `1/${Math.round(1 / REFERENCE_SHOT.shutter_s)} s`;
    case 'shot.colorSpace':
      return REFERENCE_SHOT.colorSpace;
    default:
      throw new Error(`Unknown <Val ref="${ref}"> reference`);
  }
}
