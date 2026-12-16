import { parse } from 'yaml';
import { REFERENCE_SHOT } from '@ptp/physics';
import referencesBaseRaw from './references.yaml?raw';
import referencesM2Raw from './refs/m2.yaml?raw';
import referencesM3Raw from './refs/m3.yaml?raw';
import referencesM4Raw from './refs/m4.yaml?raw';
import glossaryBaseRaw from './glossary.yaml?raw';
import glossaryM2Raw from './glossary/m2.yaml?raw';
import glossaryM3Raw from './glossary/m3.yaml?raw';
import glossaryM4Raw from './glossary/m4.yaml?raw';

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

function parseYamlList<T>(raw: string): T[] {
  const parsed = parse(raw) as unknown;
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function mergeById<T extends { readonly id: string }>(
  batches: readonly (readonly T[])[],
  mergeItem?: (prev: T, next: T) => T,
): readonly T[] {
  const order: string[] = [];
  const map = new Map<string, T>();
  for (const batch of batches) {
    for (const entry of batch) {
      const existing = map.get(entry.id);
      if (existing) {
        map.set(entry.id, mergeItem ? mergeItem(existing, entry) : entry);
      } else {
        order.push(entry.id);
        map.set(entry.id, entry);
      }
    }
  }
  return order.map((id) => map.get(id)!);
}

export function loadReferences(): readonly ReferenceEntry[] {
  if (!cachedRefs) {
    cachedRefs = mergeById<ReferenceEntry>(
      [
        parseYamlList<ReferenceEntry>(referencesBaseRaw),
        parseYamlList<ReferenceEntry>(referencesM2Raw),
        parseYamlList<ReferenceEntry>(referencesM3Raw),
        parseYamlList<ReferenceEntry>(referencesM4Raw),
      ],
      (prev, next) => ({
        ...prev,
        ...next,
        chapters: Array.from(new Set([...prev.chapters, ...next.chapters])),
      }),
    );
  }
  return cachedRefs;
}

export function getReferenceById(id: string): ReferenceEntry {
  const list = loadReferences();
  const found = list.find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`Unknown citation id "${id}" in references registry`);
  }
  return found;
}

export function getReferenceIndex(id: string): number {
  const list = loadReferences();
  const idx = list.findIndex((entry) => entry.id === id);
  if (idx < 0) {
    throw new Error(`Unknown citation id "${id}" in references registry`);
  }
  return idx + 1;
}

export function loadGlossary(): readonly GlossaryEntry[] {
  if (!cachedGlossary) {
    cachedGlossary = mergeById<GlossaryEntry>([
      parseYamlList<GlossaryEntry>(glossaryBaseRaw),
      parseYamlList<GlossaryEntry>(glossaryM2Raw),
      parseYamlList<GlossaryEntry>(glossaryM3Raw),
      parseYamlList<GlossaryEntry>(glossaryM4Raw),
    ]);
  }
  return cachedGlossary;
}

export function getGlossaryTerm(id: string): GlossaryEntry {
  const found = loadGlossary().find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`Unknown glossary term id "${id}" in glossary registry`);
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
