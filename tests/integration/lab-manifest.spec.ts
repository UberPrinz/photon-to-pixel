import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAB_IDS, type LabId, type ParamSpec, type ParamValue } from '@ptp/lab-contract';
import { camera, data, display, isp, optics } from '@ptp/physics';
import { LAB_MANIFESTS } from '../../site/src/labs/manifests';
import { resolveI18nReadout } from '../../site/src/runtime/lab-store';
import { zh } from '../../site/src/i18n/zh';
import { en } from '../../site/src/i18n/en';

const ROOT = process.cwd();

function assertValidAvifFile(filePath: string) {
  expect(existsSync(filePath), `missing ${filePath}`).toBe(true);
  const buf = readFileSync(filePath);
  expect(buf.length, `${filePath} too small`).toBeGreaterThan(32);
  // Reject PNG magic masquerading as AVIF
  expect(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47, `${filePath} is PNG, not AVIF`).toBe(false);
  expect(buf.subarray(4, 8).toString('ascii'), `${filePath} missing ftyp box`).toBe('ftyp');
  const boxSize = Math.min(buf.length, buf.readUInt32BE(0) || 32);
  const ftyp = buf.subarray(8, boxSize).toString('ascii');
  expect(ftyp.includes('avif') || ftyp.includes('avis'), `${filePath} missing avif brand (${ftyp})`).toBe(true);
}

describe('All 30 LabManifest integrity, GL roster SSOT, AVIF headers & deterministic vectors', () => {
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

  it('unifies GL lab roster 1:1 across spec §4.4, manifests, view.ts GPU calls, and genuine AVIF posters (P0-1 & P2-22)', () => {
    const specText = readFileSync(path.join(ROOT, 'docs/specs/photon_to_pixel_arch.md'), 'utf8');
    const specGlIds: string[] = [];
    for (const line of specText.split('\n')) {
      const m = line.match(/^\|\s*`L\d+\.\d+`\s*\|\s*`([^`]+)`\s*\|\s*\d+\s*\|[^|]+\|\s*`([^`]+)`/);
      if (m) {
        const [, labId, enginesCell] = m;
        if (enginesCell!.includes('GL')) specGlIds.push(labId!);
      }
    }
    specGlIds.sort();

    const manifestGlIds = LAB_IDS.filter((id) => LAB_MANIFESTS[id].engines.includes('gl')).sort();

    const viewGlIds = LAB_IDS.filter((id) => {
      const viewPath = path.join(ROOT, 'site/src/labs', id, 'view.ts');
      const src = readFileSync(viewPath, 'utf8');
      return /getGpuHub|createIsoGlLayer/.test(src);
    }).sort();

    expect(manifestGlIds.length).toBe(21);
    expect(specGlIds).toEqual(manifestGlIds);
    expect(viewGlIds).toEqual(manifestGlIds);

    // Verify exact 1:1 poster files on disk (42 genuine AVIF files, zero orphans, zero PNG fakes)
    const posterFiles = readdirSync(path.join(ROOT, 'site/public/posters'))
      .filter((f) => f.endsWith('.avif'))
      .sort();
    const expectedFiles = manifestGlIds
      .flatMap((id) => [`${id}-dark.avif`, `${id}-light.avif`])
      .sort();
    expect(posterFiles).toEqual(expectedFiles);

    for (const id of manifestGlIds) {
      const m = LAB_MANIFESTS[id];
      expect(m.posters, `${id} missing posters field`).toBeDefined();
      assertValidAvifFile(path.join(ROOT, 'site/public', m.posters!.dark));
      assertValidAvifFile(path.join(ROOT, 'site/public', m.posters!.light));
    }
  });

  it('validates every preset is in-bounds and produces finite localized readouts for defaults and all presets', () => {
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
        const raw = r.format(val as never);
        const zhFmt = resolveI18nReadout(raw, (k) => zh[k as keyof typeof zh] ?? k);
        const enFmt = resolveI18nReadout(raw, (k) => en[k as keyof typeof en] ?? k);
        expect(zhFmt, `${id} default zh format ${r.id}`).not.toMatch(/NaN|Infinity|undefined|@i18n:/);
        expect(enFmt, `${id} default en format ${r.id}`).not.toMatch(/NaN|Infinity|undefined|@i18n:/);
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
          const raw = r.format(presetOut[r.id] as never);
          const zhFmt = resolveI18nReadout(raw, (k) => zh[k as keyof typeof zh] ?? k);
          expect(zhFmt, `${id} preset ${preset.id} format ${r.id}`).not.toMatch(/NaN|Infinity|undefined|@i18n:/);
        }
      }
    }
  });

  it('verifies independent deterministic physics assertion vectors across all 30 labs (P2-17)', () => {
    const deriveWith = (id: LabId, patch: Record<string, ParamValue> = {}) => {
      const m = LAB_MANIFESTS[id];
      const base: Record<string, ParamValue> = {};
      for (const [k, spec] of Object.entries(m.params) as [string, ParamSpec][]) base[k] = spec.default;
      const merged = { ...base, ...patch };
      const out = m.derive(merged) as Record<string, number>;
      const fmt: Record<string, string> = {};
      for (const r of m.readouts) {
        fmt[r.id] = resolveI18nReadout(r.format(out[r.id] as never), (k) => zh[k as keyof typeof zh] ?? k);
      }
      return { out, fmt };
    };

    // Ch.1
    const l11a = deriveWith('ch1.blackbody-spectrum', { temperature_K: 3000 });
    const l11b = deriveWith('ch1.blackbody-spectrum', { temperature_K: 6500 });
    expect(l11a.out.wienPeak_nm).toBeCloseTo(2897771.955 / 3000, 1);
    expect(l11a.fmt.wienPeak_nm).toBe(`${Math.round(2897771.955 / 3000)} nm`);
    expect(l11b.out.wienPeak_nm).toBeCloseTo(2897771.955 / 6500, 1);

    const l12Yellow = deriveWith('ch1.cones-metamerism', { wavelength_nm: 580, redMix: 0.72, greenMix: 0.56, blueMix: 0.0 });
    const l12Purple = deriveWith('ch1.cones-metamerism', { wavelength_nm: 450, redMix: 0.78, greenMix: 0.0, blueMix: 0.85 });
    expect(l12Yellow.out.coneL).toBeCloseTo(1.0, 4);
    expect(l12Yellow.fmt.coneL).toBe('100.0%');
    expect(l12Yellow.out.coneS).toBeLessThan(0.02);
    expect(l12Purple.out.coneS).toBeGreaterThan(0.5);
    expect(l12Purple.out.deltaXy).toBeGreaterThan(l12Yellow.out.deltaXy + 0.1);

    // Ch.2
    const l21Pin = deriveWith('ch2.pinhole-lens', { mode: 'pinhole' });
    const l21Lens = deriveWith('ch2.pinhole-lens', { mode: 'lens' });
    expect(l21Pin.out.optDiameter_mm).toBeCloseTo(optics.rayleighPinholeDiameter_mm(50, 550), 4);
    expect(l21Pin.out.lightGain_stops).toBeLessThan(-8);
    expect(l21Lens.out.lightGain_stops).toBeGreaterThan(l21Pin.out.lightGain_stops);

    const l22 = deriveWith('ch2.raytrace-double-gauss');
    const dgEfl = optics.doubleGaussParaxial(data.FRAUNHOFER_nm.d).EFL_mm;
    expect(l22.out.efl_mm).toBeCloseTo(dgEfl, 3);
    expect(l22.fmt.efl_mm).toBe(`${dgEfl.toFixed(2)} mm`);

    const l23a = deriveWith('ch2.seidel-workshop', { spherical_um: 0, coma_um: 0, astigmatism_um: 0 });
    const l23b = deriveWith('ch2.seidel-workshop', { spherical_um: 1.2, coma_um: 0, astigmatism_um: 0 });
    expect(l23a.out.wavefrontRms_waves).toBeCloseTo(0, 6);
    expect(l23a.out.strehlRatio).toBeCloseTo(1, 4);
    expect(l23b.out.wavefrontRms_waves).toBeGreaterThan(0.3);
    expect(l23b.out.strehlRatio).toBeLessThan(0.2);

    const l24a = deriveWith('ch2.coating-ghost', { coating: 'none' });
    const l24b = deriveWith('ch2.coating-ghost', { coating: 'mgf2' });
    const nBk7 = data.OPTICAL_GLASS['N-BK7'].nd;
    expect(l24a.out.r550_pct).toBeCloseTo((((nBk7 - 1) / (nBk7 + 1)) ** 2) * 100, 2);
    expect(l24b.out.r550_pct).toBeLessThan(1.5);

    const l25a = deriveWith('ch2.airy-mtf', { fNumber: 2, wavelength_nm: 550 });
    const l25b = deriveWith('ch2.airy-mtf', { fNumber: 16, wavelength_nm: 550 });
    expect(l25a.out.airyRadius_um).toBeCloseTo(1.21966989 * 0.55 * 2, 2);
    expect(l25b.out.airyRadius_um).toBeCloseTo(l25a.out.airyRadius_um * 8, 2);

    // Ch.3
    const l31a = deriveWith('ch3.iris-bokeh', { fNumber: 1.4 });
    const l31b = deriveWith('ch3.iris-bokeh', { fNumber: 11 });
    expect(l31b.out.dof_m).toBeGreaterThan(l31a.out.dof_m * 6);

    const l32a = deriveWith('ch3.pdaf-cdaf', { afMode: 'pdaf' });
    const l32b = deriveWith('ch3.pdaf-cdaf', { afMode: 'cdaf' });
    expect(l32a.fmt.motorSteps).toBe('单次合焦');
    expect(l32b.fmt.motorSteps).toContain('步');

    const l33a = deriveWith('ch3.ibis-stage', { ibisOn: false });
    const l33b = deriveWith('ch3.ibis-stage', { ibisOn: true });
    expect(l33b.out.blurPx).toBeLessThan(l33a.out.blurPx * 0.25);

    // Ch.4
    const l41a = deriveWith('ch4.metering-equivalence', { format: 'ff' });
    const l41b = deriveWith('ch4.metering-equivalence', { format: 'apsc' });
    expect(l41a.out.totalFluxPct).toBeCloseTo(100, 1);
    expect(l41b.out.totalFluxPct).toBeCloseTo(((23.5 * 15.7) / (36 * 24)) * 100, 2);

    const l42a = deriveWith('ch4.focal-plane-shutter', { shutterMode: 'mech', exposure_ms: 0.25 });
    expect(l42a.out.fullyOpen_ms).toBe(0);
    expect(l42a.fmt.fullyOpen_ms).toBe('仅狭缝扫描');
    const l42b = deriveWith('ch4.focal-plane-shutter', { shutterMode: 'mech', exposure_ms: 8.0 });
    expect(l42b.out.fullyOpen_ms).toBeCloseTo(8.0 - 3.5, 2);

    const l43a = deriveWith('ch4.rolling-global', { sensorType: 'nonstacked' });
    const l43b = deriveWith('ch4.rolling-global', { sensorType: 'global' });
    expect(l43b.out.skewAngle_deg).toBeCloseTo(0, 6);
    expect(l43a.out.skewAngle_deg).toBeGreaterThan(5);

    // Ch.5
    const l51a = deriveWith('ch5.pixel-stack-cds', { wavelength_nm: 450, imageHeight_mm: 0, arch: 'bsi', cdsEnabled: true });
    const l51b = deriveWith('ch5.pixel-stack-cds', { wavelength_nm: 650, imageHeight_mm: 21.6, arch: 'stacked', cdsEnabled: false });
    const alpha450 = data.siliconAbsorptionCoefficient_cm_inv(450);
    const alpha650 = data.siliconAbsorptionCoefficient_cm_inv(650);
    expect(l51a.out.absDepth_um).toBeCloseTo(camera.siliconAbsorptionDepth_um(alpha450), 4);
    expect(l51b.out.absDepth_um).toBeCloseTo(camera.siliconAbsorptionDepth_um(alpha650), 4);
    expect(l51a.fmt.absDepth_um).toBe(`${camera.siliconAbsorptionDepth_um(alpha450).toFixed(2)} µm`);
    expect(l51a.out.craShift_nm).toBeCloseTo(0, 6);
    expect(l51b.out.craShift_nm).toBeGreaterThan(500);
    expect(l51b.out.resetNoise_e).toBeGreaterThan(l51a.out.resetNoise_e * 10);

    const l52a = deriveWith('ch5.dcg-ptc', { iso: 100 });
    const l52b = deriveWith('ch5.dcg-ptc', { iso: 800 });
    expect(l52b.out.readNoise_e).toBeLessThan(l52a.out.readNoise_e);

    // Ch.6
    const l61a = deriveWith('ch6.black-level', { pedestal_DN: 0, subtract_DN: 0 });
    const l61b = deriveWith('ch6.black-level', { pedestal_DN: 512, subtract_DN: 512 });
    expect(l61a.out.shadowCastRatio).toBeGreaterThan(l61b.out.shadowCastRatio);
    expect(l61a.fmt.shadowCastRatio).toContain('偏洋红');
    expect(l61b.fmt.shadowCastRatio).toContain('中性');

    const l62 = deriveWith('ch6.raw-frontend');
    expect(l62.out.cornerGain).toBeGreaterThan(1.1);
    expect(l62.fmt.cornerGain).toMatch(/^\d+\.\d+×$/);

    const l63a = deriveWith('ch6.anscombe', { stage: 'raw' });
    const l63b = deriveWith('ch6.anscombe', { stage: 'gat' });
    expect(l63b.out.ratio).toBeLessThan(1.3);
    expect(l63a.out.ratio).toBeGreaterThan(l63b.out.ratio * 3);

    // Ch.7
    const l71 = deriveWith('ch7.awb-magenta', { exposure: 1.8 });
    expect(l71.out.highlightGR).toBeGreaterThan(0.3);
    expect(l71.out.highlightGR).toBeLessThan(0.8);

    const l72Nearest = deriveWith('ch7.demosaic-arena', { method: 'nearest', target: 'siemens' });
    const l72Bilinear = deriveWith('ch7.demosaic-arena', { method: 'bilinear', target: 'siemens' });
    const l72Malvar = deriveWith('ch7.demosaic-arena', { method: 'malvar', target: 'siemens' });
    const l72Ha = deriveWith('ch7.demosaic-arena', { method: 'hamilton-adams', target: 'siemens' });
    expect(l72Malvar.out.psnr_dB).toBeGreaterThan(l72Bilinear.out.psnr_dB + 1.5);
    expect(l72Ha.out.edgeFalseColor).toBeLessThan(l72Bilinear.out.edgeFalseColor);
    expect(l72Nearest.out.psnr_dB).toBeLessThan(l72Bilinear.out.psnr_dB);
    expect(l72Malvar.fmt.psnr_dB).toBe(`${l72Malvar.out.psnr_dB.toFixed(2)} dB`);

    const l73 = deriveWith('ch7.ccm-noise');
    expect(l73.out.varGainR).toBeGreaterThan(2.0);

    const l74t = deriveWith('ch7.lut-isp-pipeline', { look: 'teal-orange', interpolation: 'tetrahedral', probeX: 0.5, probeY: 0.86 });
    const l74l = deriveWith('ch7.lut-isp-pipeline', { look: 'teal-orange', interpolation: 'trilinear', probeX: 0.5, probeY: 0.86 });
    const refRaw = isp.createSyntheticIspRaw(1024, 768);
    const refPx = isp.ispProbePixel(0.5, 0.86, 1024, 768);
    expect(l74t.out.raw_DN).toBeCloseTo(refRaw.raw_DN[refPx.y_px * 1024 + refPx.x_px]!, 4);
    expect(l74t.out.grayAxisDrift).toBe(0);
    expect(l74l.out.grayAxisDrift).toBeGreaterThan(0);
    expect(l74l.out.grayAxisDrift).toBeLessThan(0.01); // real 33^3 residual, no fake +0.0042

    // Ch.8
    const l81a = deriveWith('ch8.hdrplus-merge', { frames: 1 });
    const l81b = deriveWith('ch8.hdrplus-merge', { frames: 8 });
    expect(l81b.out.noiseDrop_x).toBeCloseTo(Math.SQRT2 * 2, 4);
    expect(l81a.out.tileCount).toBe(display.computeHdrTileGrid(256, 192, 16).tileCount);
    expect(l81a.out.tileCount).toBe(825);
    expect(display.computeHdrTileGrid(192, 144, 16).tileCount).toBe(475);

    const l82a = deriveWith('ch8.bilateral-usm', { mode: 'gaussian' });
    const l82b = deriveWith('ch8.bilateral-usm', { mode: 'bilateral' });
    expect(l82b.out.edgePreserved_pct).toBeGreaterThan(l82a.out.edgePreserved_pct + 20);

    const l83a = deriveWith('ch8.gamma-bits', { encoding: 'linear', bitDepth: 8 });
    const l83b = deriveWith('ch8.gamma-bits', { encoding: 'srgb', bitDepth: 8 });
    expect(l83b.out.shadowCodes).toBeGreaterThan(l83a.out.shadowCodes * 4);
    expect(l83b.fmt.shadowCodes).toContain('阶');

    const l84 = deriveWith('ch8.tmo-arena');
    expect(l84.out.midGrayOut).toBeGreaterThan(0.15);
    expect(l84.out.midGrayOut).toBeLessThan(0.65);

    // Ch.9
    const l91a = deriveWith('ch9.ycbcr-subsampling', { sampling: '444' });
    const l91b = deriveWith('ch9.ycbcr-subsampling', { sampling: '420' });
    expect(l91a.out.bandwidth_pct).toBeCloseTo(100, 1);
    expect(l91b.out.bandwidth_pct).toBeCloseTo(50, 1);

    const l92a = deriveWith('ch9.dct-jpeg', { quality: 90 });
    const l92b = deriveWith('ch9.dct-jpeg', { quality: 10 });
    expect(l92a.out.psnr_dB).toBeGreaterThan(l92b.out.psnr_dB + 4);

    const l93a = deriveWith('ch9.gainmap-hdr', { headroom_x: 1.0 });
    const l93b = deriveWith('ch9.gainmap-hdr', { headroom_x: 4.0 });
    expect(l93b.out.sunPeak_nits).toBeGreaterThan(l93a.out.sunPeak_nits * 2);

    const l94a = deriveWith('ch9.display-microscope', { panel: 'lcd' });
    const l94b = deriveWith('ch9.display-microscope', { panel: 'oled' });
    expect(l94b.out.blackFloor_nits).toBeLessThan(l94a.out.blackFloor_nits * 0.1);
  });
});
