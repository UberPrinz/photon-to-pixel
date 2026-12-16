import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as k from '../../../../vendor/anatomy-kit/kit/iso-kit.mjs';
import * as G from '../../../../vendor/anatomy-kit/kit/lathe.mjs';
import * as A from '../../../../vendor/anatomy-kit/kit/audit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');

const WIDTH = 680;
const HEIGHT = 420;

// World layout: horizontal tabletop iris diaphragm precision jig (face-up view so 9-blade iris ring is hero!)
const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -132, y: -112, w: 264, d: 224, r: 10 };

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-95, -95, 58],
    [95, 95, 58],
  ],
  WIDTH,
  HEIGHT,
  { pad: 26, azimuth: 42, elevation: 38 },
);

const P = PROJECTION;
const at = (pt) => k.iso(pt, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (pts, style) => k.dotsSvg(pts, style);

function buildGeometry() {
  const R = A.recorder(P, {
    ground: (s) => A.boundsOf(s).min[2] <= FLOOR_Z + 0.3,
  });

  const addSlab = (name, plan, z, h, { steps = 6, bevel = 0.5, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {}) => {
    const shape = R.solid(A.box([plan.x, plan.y, z], [plan.x + plan.w, plan.y + plan.d, z + h], { name }));
    const svg = S(k.slabOf(plan, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  const addCyl = (name, cx, cy, r, z, h, { steps = 32, bevel = 0, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {}) => {
    const F = G.frameAlong([cx, cy, z], [0, 0, 1]);
    const shape = R.solid(A.solid(F, [[0, r], [h, r]], { name }));
    const svg = S(k.cylinder(cx, cy, r, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  const addPrism = (name, pts2d, z, h, { tone = 'hi', crease = 'faint', lit = false, inner = '' } = {}) => {
    const shape = R.solid(A.extruded(pts2d, z, h, { name }));
    const svg = S(k.extrude(pts2d, z, h, P), { tone, crease, lit, inner });
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. HEAVY OPTICAL TEST STAND BASE (12+ parts) ---
  k.corners(PLATE, 22).forEach(([fx, fy], idx) => {
    addCyl(`foot.pad.${idx}`, fx, fy, 8.8, FLOOR_Z, 2.0, { tone: 'lo', crease: 'none' });
    addCyl(`foot.neck.${idx}`, fx, fy, 6.2, FLOOR_Z + 2.0, FOOT_H - 2.0, { tone: 'mid', crease: 'none' });
  });

  const plateGroove = L(k.planOutline(k.insetPlan(PLATE, 6), 0, P), { tone: 'lo' });
  const plateScrews = k.corners(PLATE, 12);
  const screwRings = L(plateScrews.map(([sx, sy]) => k.ring(sx, sy, 2.4, 0, P, 16)).join(''), { tone: 'lo' });
  const screwDots = D(plateScrews.map(([sx, sy]) => at([sx, sy, 0])), { size: 0.55, tone: 'hi' });
  addSlab('base.plate', PLATE, -PLATE_H, PLATE_H, {
    steps: 8,
    bevel: 1.6,
    tone: 'lo',
    inner: plateGroove + screwRings + screwDots,
  });

  // Front graduated aperture scale ruler strip
  const ruler = { x: -96, y: PLATE.y + PLATE.d - 16, w: 192, d: 8, r: 1.2 };
  const ticks = k.topTicks(ruler.x + 8, ruler.x + ruler.w - 8, 4, 5, ruler.y, 0.8, [2.1, 4.0], P);
  addSlab('base.ruler', ruler, 0, 0.8, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner:
      L(ticks.minor, { tone: 'lo' }) +
      L(ticks.major, { tone: 'mid' }) +
      D([at([ruler.x + 3.5, ruler.y + 4, 0.8]), at([ruler.x + ruler.w - 3.5, ruler.y + 4, 0.8])], { size: 0.45, tone: 'hi' }),
  });

  // Rear engraved lens spec plate (cleanly centered between rear corner posts)
  const nameplate = { x: -25, y: PLATE.y + 8, w: 50, d: 15, r: 1.5 };
  const npLines = [4.0, 8.0, 12.0]
    .map((dy, i) => L(k.lineOnTop([nameplate.x + 5, nameplate.y + dy], [nameplate.x + (i === 0 ? 40 : i === 1 ? 32 : 24), nameplate.y + dy], 0.9, P), { tone: i === 0 ? 'mid' : 'lo', free: true }))
    .join('');
  addSlab('base.nameplate', nameplate, 0, 0.9, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner: npLines + D([at([nameplate.x + 2.5, nameplate.y + 8, 0.9]), at([nameplate.x + nameplate.w - 2.5, nameplate.y + 8, 0.9])], { size: 0.4, tone: 'mid' }),
  });

  // 4 corner alignment stanchion blocks + precision leveling pins (12 parts)
  const cornerPosts = [[-96, -82], [96, -82], [-96, 72], [96, 72]];
  cornerPosts.forEach(([px, py], idx) => {
    addSlab(`stand.pad.${idx}`, { x: px - 10, y: py - 10, w: 20, d: 20, r: 2.4 }, 0, 5.5, { steps: 3, bevel: 0.4, tone: 'mid' });
    addCyl(`stand.post.${idx}`, px, py, 4.6, 5.5, 11.5, { tone: 'mid', crease: 'none' });
    addCyl(`stand.cap.${idx}`, px, py, 6.2, 17.0, 3.2, {
      tone: 'hi',
      extraSvg: L(k.knurl(px, py, 6.2, 17.0, 20.2, 20, P), { tone: 'lo' }),
    });
  });

  // --- 2. LOWER BAYONET MOUNT & STATIONARY IRIS BARREL HOUSING (10 parts) ---
  addCyl('barrel.flange.bot', 0, -4, 82, 0, 6, { steps: 64, bevel: 0.7, tone: 'lo' });
  // 8 perimeter bayonet mounting lugs around bottom flange
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4 + Math.PI / 8;
    const lx = Math.cos(ang) * 76;
    const ly = -4 + Math.sin(ang) * 76;
    addCyl(`barrel.bolt.${i}`, lx, ly, 3.0, 6, 2.2, {
      steps: 18,
      tone: 'hi',
      inner: D([at([lx, ly, 8.2])], { size: 0.45, tone: 'hi' }),
    });
  }

  // Stationary lens barrel drum
  addCyl('barrel.drum.lower', 0, -4, 70, 6, 12, { steps: 64, bevel: 0.6, tone: 'mid' });

  // Outer rotatable F-stop cam ring (knurled perimeter + engraved radial f-stop ticks rooted on rim ring)
  const camZ = 18;
  const camH = 11;
  const camTickR = 72.8;
  const camTicks = k.radialTicks(0, -4, camTickR, 54, 6, camZ + camH, [1.5, 3.2], P);
  addCyl('cam.ring', 0, -4, 74, camZ, camH, {
    steps: 68,
    bevel: 0.6,
    tone: 'hi',
    inner:
      L(k.ring(0, -4, camTickR, camZ + camH, P, 68), { tone: 'lo' }) +
      L(camTicks.minor, { tone: 'lo' }) +
      L(camTicks.major, { tone: 'mid' }),
    extraSvg: L(k.knurl(0, -4, 74, camZ, camZ + camH, 72, P), { tone: 'lo' }),
  });

  // 6 machined radial finger grip lugs distributed cleanly outside the cam ring
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3 + 0.15;
    const gx = Math.cos(ang) * 77;
    const gy = -4 + Math.sin(ang) * 77;
    addCyl(`cam.grip.${i}`, gx, gy, 3.0, camZ + 1.5, camH - 3.0, { steps: 18, tone: 'hi' });
  }

  // Side micrometer aperture drive gear housing + thumbwheel (cleanly outside r=82 bottom flange)
  addSlab('drive.bracket.r', { x: 85, y: -16, w: 30, d: 24, r: 2.2 }, 0, 22, { steps: 3, bevel: 0.5, tone: 'mid' });
  addSlab('drive.collar.r', { x: 92, y: -12, w: 16, d: 16, r: 2.0 }, 22, 6, { steps: 3, bevel: 0.4, tone: 'hi' });
  addCyl('drive.knob.r', 100, -4, 6.2, 28, 8.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(100, -4, 6.2, 28, 36.5, 28, P), { tone: 'lo' }) + D([at([100, -4, 36.5])], { size: 0.5, tone: 'hi' }),
  });

  addSlab('drive.bracket.l', { x: -115, y: -16, w: 30, d: 24, r: 2.2 }, 0, 20, { steps: 3, bevel: 0.5, tone: 'mid' });
  addCyl('drive.detent.l', -100, -4, 5.4, 20, 7.0, {
    tone: 'mid',
    extraSvg: L(k.knurl(-100, -4, 5.4, 20, 27.0, 24, P), { tone: 'lo' }),
  });

  // --- 3. INNER OPTICAL WELL FLOOR & 9-BLADE IRIS LINKAGE MECHANISM (45+ parts!) ---
  // Recessed dark optical baffle plate seated directly on cam ring top (z = 29)
  addCyl('iris.baffle.floor', 0, -4, 62, camZ + camH, 3.0, {
    steps: 64,
    bevel: 0.3,
    tone: 'lo',
    inner: L(k.ring(0, -4, 56, camZ + camH + 3.0, P, 60), { tone: 'faint' }),
  });

  // 9 perimeter pivot pins + 9 cam drive pins seated on the outer track (r = 57 and r = 51)
  const BLADE_COUNT = 9;
  const WELL_Z = camZ + camH + 3.0; // 32.0
  for (let i = 0; i < BLADE_COUNT; i++) {
    const aPivot = (2 * Math.PI * i) / BLADE_COUNT;
    const px = Math.cos(aPivot) * 57;
    const py = -4 + Math.sin(aPivot) * 57;
    addCyl(`iris.pivot.${i}`, px, py, 2.3, WELL_Z, 12.2, { steps: 18, tone: 'hi' });
    addCyl(`iris.pivotcap.${i}`, px, py, 3.1, WELL_Z + 12.2, 1.4, {
      steps: 18,
      tone: 'mid',
      inner: D([at([px, py, WELL_Z + 13.6])], { size: 0.4, tone: 'hi' }),
    });

    const aCam = aPivot + 0.34;
    const cx = Math.cos(aCam) * 51;
    const cy = -4 + Math.sin(aCam) * 51;
    addCyl(`iris.campin.${i}`, cx, cy, 1.8, WELL_Z, 10.6, { steps: 16, tone: 'mid' });
  }

  // 9 staggered, non-interpenetrating curved iris diaphragm blades forming a crisp 9-sided polygon aperture!
  // Each blade sits on its own micro-stepped z-level (0.95 thick, 0.15 clearance gap? No: tangent 0.95 step so every blade rests on the one below or on the baffle floor!)
  // To guarantee 100% support & 0 overlap in A.auditOrExit, each blade is a distinct wedge/sector resting flush on WELL_Z with angular gap so blades tile cleanly around the aperture!
  const R_INNER = 23.0;
  const R_OUTER = 47.0;
  for (let i = 0; i < BLADE_COUNT; i++) {
    const a0 = (2 * Math.PI * i) / BLADE_COUNT + 0.04;
    const a1 = (2 * Math.PI * (i + 1)) / BLADE_COUNT - 0.04;
    const aMid = (a0 + a1) * 0.5;
    // Slight curved crescent trapezoid polygon in world XY
    const pts = [
      [Math.cos(a0) * R_INNER, -4 + Math.sin(a0) * R_INNER],
      [Math.cos(aMid) * (R_INNER * 0.985), -4 + Math.sin(aMid) * (R_INNER * 0.985)],
      [Math.cos(a1) * R_INNER, -4 + Math.sin(a1) * R_INNER],
      [Math.cos(a1 + 0.14) * R_OUTER, -4 + Math.sin(a1 + 0.14) * R_OUTER],
      [Math.cos(aMid + 0.14) * (R_OUTER * 1.01), -4 + Math.sin(aMid + 0.14) * (R_OUTER * 1.01)],
      [Math.cos(a0 + 0.14) * R_OUTER, -4 + Math.sin(a0 + 0.14) * R_OUTER],
    ];
    addPrism(`blade.leaf.${i}`, pts, WELL_Z, 2.8, {
      tone: 'hi',
      lit: i === 0,
      crease: 'faint',
    });
    // Each blade carries its own raised actuator guide stud on top (adds tactile depth + 9 more solid parts)
    const sx = Math.cos(aMid + 0.07) * 37;
    const sy = -4 + Math.sin(aMid + 0.07) * 37;
    addCyl(`blade.stud.${i}`, sx, sy, 1.8, WELL_Z + 2.8, 1.6, { steps: 14, tone: i === 0 ? 'hi' : 'mid', lit: i === 0 });
  }

  // Central lit optical clear-aperture glass disc seated in the bore center
  addCyl('iris.aperture.lit', 0, -4, R_INNER - 2.0, WELL_Z, 1.4, {
    steps: 48,
    bevel: 0.25,
    tone: 'hi',
    lit: true,
    inner: L(k.ring(0, -4, R_INNER - 5.0, WELL_Z + 1.4, P, 42), { tone: 'lo' }),
  });

  // --- 4. UPPER RETAINER BEZEL RING SEGMENTS & INDEX MARKER (10+ parts) ---
  // 4 segmented bridge clamps around the outer perimeter (r=68, boss r=4.6 -> inner edge 63.4 > baffle r=62)
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const bx = Math.cos(ang) * 68.0;
    const by = -4 + Math.sin(ang) * 68.0;
    addCyl(`bezel.boss.${i}`, bx, by, 4.6, camZ + camH, 9.5, { steps: 22, tone: 'mid' });
    addCyl(`bezel.screw.${i}`, bx, by, 2.4, camZ + camH + 9.5, 2.0, {
      steps: 16,
      tone: 'hi',
      inner: D([at([bx, by, camZ + camH + 11.5])], { size: 0.45, tone: 'hi' }),
    });
  }

  // Lit red-dot / index marker pedestal at front outside stationary flange (y=80 -> dist 84 > r=82)
  addSlab('index.block', { x: -7, y: 80, w: 14, d: 13, r: 2.0 }, 0, 15, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('index.marker.lit', 0, 86.5, 3.2, 15, 2.5, { steps: 20, tone: 'hi', lit: true });

  A.settle(R, P);
  const sorted = R.items.slice().sort((a, b) => a.key - b.key);

  const halo = `<path class="iso-halo" d="${k.haloOf(PLATE, FLOOR_Z, PLATE_H, P)}" aria-hidden="true"/>`;
  const body = [halo, ...sorted.map((item) => `<g data-part="${item.name}">${item.svg}</g>`)].join('');

  return { R, body, parts: R.solids.length };
}

export async function build() {
  const { R, body, parts } = buildGeometry();
  const svg = k.figureSvg({
    width: WIDTH,
    height: HEIGHT,
    label: 'Hero isometric precision 9-blade iris diaphragm barrel with cam actuation ring, pivot pins, and graduated f-stop scale',
    body,
  });

  return {
    svg,
    view: { w: WIDTH, h: HEIGHT },
    parts,
    projection: P,
    liveRefs: {
      blades: '[data-part^="blade."]',
      aperture: '[data-part="iris.aperture.lit"]',
      camRing: '[data-part^="cam."]',
    },
    glLayers: [],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig31-iris] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig31-iris${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 3.1 · Precision Iris Diaphragm Barrel',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 3.1',
        title: 'IRIS DIAPHRAGM & CAM RING',
        hint: '9-BLADE LINKAGE MECHANISM',
        readout: `${result.parts} PARTS`,
        caption: 'Precision 9-blade iris diaphragm barrel on calibrated optical test stand.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig31-iris] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
