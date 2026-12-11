import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAB_IDS, type ParamSpec, type ParamValue } from '@ptp/lab-contract';
import { LAB_MANIFESTS } from '../../site/src/labs/manifests';

const ROOT = process.cwd();

describe('All 30 LabManifest integrity, bounds, derive finiteness & GL poster coverage', () => {
  it('registers all 30 canonical LAB_IDS with unique codes and valid budgets', () => {
    const manifestIds = Object.keys(LAB_MANIFESTS).sort();
    expect(manifestIds).toEqual([...LAB_IDS].sort());
    expect(manifestIds.length).toBe(30);

    const codes = new Set<string>();
    for (const id of LAB_IDS) {
      const m = LAB_MANIFESTS[id];
      expect(m.id).toBe(id);
      expect(codes.has(m.code)).toBe(false);
      codes.add(m.code);
      expect(m.budget.gpuBytes).toBeLessThanOrEqual(64 << 20);
      expect(m.readouts.length).toBeGreaterThanOrEqual(1);
      expect(m.presets.length).toBeGreaterThanOrEqual(2);
      expect(Object.keys(m.params).length).toBeLessThanOrEqual(8);
    }
  });

  it('validates every preset is in-bounds and derive() produces finite values for defaults and all presets', () => {
    for (const id of LAB_IDS) {
      const m = LAB_MANIFESTS[id];
      const defaults: Record<string, ParamValue> = {};
      for (const [k, spec] of Object.entries(m.params) as [string, ParamSpec][]) {
        defaults[k] = spec.default;
        if (spec.type === 'number') {
          expect(spec.default, `${id}.${k} default >= min`).toBeGreaterThanOrEqual(spec.min);
          expect(spec.default, `${id}.${k} default <= max`).toBeLessThanOrEqual(spec.max);
        } else if (spec.type === 'enum') {
          expect(spec.options, `${id}.${k} default in options`).toContain(spec.default);
        }
      }

      const defaultOut = m.derive(defaults) as Record<string, unknown>;
      for (const r of m.readouts) {
        const val = defaultOut[r.id];
        if (typeof val === 'number') {
          expect(Number.isFinite(val), `${id} default readout ${r.id} finite`).toBe(true);
        }
        const formatted = r.format(val as never);
        expect(formatted, `${id} default format ${r.id}`).not.toMatch(/NaN|Infinity|undefined/);
      }

      for (const preset of m.presets) {
        if (!preset) continue;
        const merged = { ...defaults, ...preset.values };
        for (const [k, v] of Object.entries(preset.values)) {
          const spec = (m.params as Record<string, ParamSpec>)[k];
          expect(spec, `${id} preset ${preset.id} unknown param ${k}`).toBeDefined();
          if (spec.type === 'number' && typeof v === 'number') {
            expect(v, `${id} preset ${preset.id}.${k} >= min`).toBeGreaterThanOrEqual(spec.min);
            expect(v, `${id} preset ${preset.id}.${k} <= max`).toBeLessThanOrEqual(spec.max);
          } else if (spec.type === 'enum') {
            expect(spec.options, `${id} preset ${preset.id}.${k} in options`).toContain(v);
          }
        }
        const presetOut = m.derive(merged) as Record<string, unknown>;
        for (const r of m.readouts) {
          const formatted = r.format(presetOut[r.id] as never);
          expect(formatted, `${id} preset ${preset.id} format ${r.id}`).not.toMatch(/NaN|Infinity|undefined/);
        }
      }
    }
  });

  it('guarantees dark & light AVIF posters exist on disk for every WebGL2 lab', () => {
    for (const id of LAB_IDS) {
      const m = LAB_MANIFESTS[id];
      if (!m.engines.includes('gl')) continue;
      expect(m.posters, `${id} missing posters field`).toBeDefined();
      const darkPath = path.join(ROOT, 'site/public', m.posters!.dark);
      const lightPath = path.join(ROOT, 'site/public', m.posters!.light);
      expect(existsSync(darkPath), `missing ${darkPath}`).toBe(true);
      expect(existsSync(lightPath), `missing ${lightPath}`).toBe(true);
    }
  });
});
