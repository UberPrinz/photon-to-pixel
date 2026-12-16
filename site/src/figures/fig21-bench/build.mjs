import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as k from '../../../../vendor/anatomy-kit/kit/iso-kit.mjs';
import * as G from '../../../../vendor/anatomy-kit/kit/lathe.mjs';
import * as A from '../../../../vendor/anatomy-kit/kit/audit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');

const WIDTH = 680;
const HEIGHT = 390;

const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -156, y: -64, w: 312, d: 128, r: 8 };

const RAIL_X0 = -132;
const RAIL_X1 = 132;
const RAIL_Y_BACK = -22;
const RAIL_Y_FRONT = 16;
const RAIL_W = RAIL_X1 - RAIL_X0;
const RAIL_D = 6;
const RAIL_H = 4;

const AXIS_Y = 0;
const AXIS_Z = 48;

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-135, -36, AXIS_Z + 30],
    [135, 36, AXIS_Z + 34],
  ],
  WIDTH,
  HEIGHT,
  { pad: 26, azimuth: 42, elevation: 29 },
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

  const addCyl = (name, cx, cy, r, z, h, { steps = 28, bevel = 0, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {}) => {
    const F = G.frameAlong([cx, cy, z], [0, 0, 1]);
    const shape = R.solid(A.solid(F, [[0, r], [h, r]], { name }));
    const svg = S(k.cylinder(cx, cy, r, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  const addLatheX = (name, x0, y, z, profile, { tone = 'hi', crease = 'faint', lit = false, steps = 40, extraSvg = '' } = {}) => {
    const F = G.frameAlong([x0, y, z], [1, 0, 0]);
    const shape = R.solid(A.solid(F, profile, { name }));
    const svg = S(G.solidOf(profile, F, P, { steps }), { tone, crease, lit }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. OPTICAL BENCH BASEPLATE & METROLOGY ---
  k.corners(PLATE, 20).forEach(([fx, fy], idx) => {
    addCyl(`foot.pad.${idx}`, fx, fy, 8.2, FLOOR_Z, 2.0, { tone: 'lo', crease: 'none' });
    addCyl(`foot.neck.${idx}`, fx, fy, 5.6, FLOOR_Z + 2.0, FOOT_H - 2.0, { tone: 'mid', crease: 'none' });
  });

  const plateGroove = L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: 'lo' });
  const plateScrews = k.corners(PLATE, 10.5);
  const screwRings = L(plateScrews.map(([sx, sy]) => k.ring(sx, sy, 2.3, 0, P, 16)).join(''), { tone: 'lo' });
  const screwDots = D(plateScrews.map(([sx, sy]) => at([sx, sy, 0])), { size: 0.55, tone: 'hi' });
  addSlab('base.plate', PLATE, -PLATE_H, PLATE_H, {
    steps: 8,
    bevel: 1.5,
    tone: 'lo',
    inner: plateGroove + screwRings + screwDots,
  });

  // Graduated millimeter rail ruler strip
  const ruler = { x: -124, y: PLATE.y + PLATE.d - 16, w: 248, d: 8, r: 1.2 };
  const ticks = k.topTicks(ruler.x + 8, ruler.x + ruler.w - 8, 4, 5, ruler.y, 0.8, [2.1, 4.1], P);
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

  // Engraved bench specification nameplate
  const nameplate = { x: -142, y: PLATE.y + 8, w: 48, d: 15, r: 1.5 };
  const npLines = [3.8, 7.5, 11.2]
    .map((dy, i) => L(k.lineOnTop([nameplate.x + 5, nameplate.y + dy], [nameplate.x + (i === 0 ? 38 : i === 1 ? 31 : 22), nameplate.y + dy], 0.9, P), { tone: i === 0 ? 'mid' : 'lo', free: true }))
    .join('');
  addSlab('base.nameplate', nameplate, 0, 0.9, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner: npLines + D([at([nameplate.x + 2.5, nameplate.y + 7.5, 0.9]), at([nameplate.x + nameplate.w - 2.5, nameplate.y + 7.5, 0.9])], { size: 0.4, tone: 'mid' }),
  });

  // Central optical axis datum rail
  addSlab('base.datum', { x: -124, y: -1.5, w: 248, d: 3, r: 0.6 }, 0, 0.6, { steps: 2, bevel: 0, tone: 'lo', crease: 'none' });

  // --- 2. TWIN PRECISION DOVETAIL RAILS & END STOPS ---
  for (const [idx, ry] of [RAIL_Y_BACK, RAIL_Y_FRONT].entries()) {
    addSlab(`rail.bar.${idx}`, { x: RAIL_X0, y: ry, w: RAIL_W, d: RAIL_D, r: 1.0 }, 0, RAIL_H, {
      steps: 3,
      bevel: 0.35,
      tone: 'mid',
      inner: D([RAIL_X0 + 10, -45, 45, RAIL_X1 - 10].map((rx) => at([rx, ry + RAIL_D / 2, RAIL_H])), { size: 0.4, tone: 'hi' }),
    });
  }

  for (const [idx, sx] of [RAIL_X0 - 7, RAIL_X1].entries()) {
    const endBlock = { x: sx, y: RAIL_Y_BACK - 4, w: 7, d: RAIL_Y_FRONT + RAIL_D - RAIL_Y_BACK + 8, r: 1.4 };
    addSlab(`rail.endstop.${idx}`, endBlock, 0, 9.5, {
      steps: 3,
      bevel: 0.5,
      tone: 'mid',
      inner: D([at([sx + 3.5, RAIL_Y_BACK + 3, 9.5]), at([sx + 3.5, RAIL_Y_FRONT + 3, 9.5])], { size: 0.5, tone: 'hi' }),
    });
  }

  // --- 3. POINT-SOURCE ILLUMINATOR (LEFT) ---
  const srcBase = { x: -120, y: -26, w: 48, d: 52, r: 2.4 };
  addSlab('source.saddle', srcBase, RAIL_H, 6, {
    steps: 4,
    bevel: 0.5,
    tone: 'mid',
    inner: D(k.corners(srcBase, 4.5).map(([x, y]) => at([x, y, RAIL_H + 6])), { size: 0.45, tone: 'hi' }),
  });
  addSlab('source.clamp.back', { x: -108, y: -34, w: 22, d: 8, r: 1.1 }, 0, 10, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('source.clamp.front', { x: -108, y: 26, w: 22, d: 8, r: 1.1 }, 0, 10, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('source.lockknob', -97, 30, 3.2, 10, 5.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(-97, 30, 3.2, 10, 15.5, 18, P), { tone: 'lo' }),
  });

  // Stanchions supporting lamp barrel tangent at z = AXIS_Z - 16.5 = 31.5
  addSlab('source.pillar.l', { x: -114, y: -12, w: 11, d: 24, r: 1.4 }, RAIL_H + 6, 16.5, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('source.pillar.r', { x: -88, y: -12, w: 11, d: 24, r: 1.4 }, RAIL_H + 6, 16.5, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('source.cradle', { x: -116, y: -14, w: 40, d: 28, r: 1.8 }, RAIL_H + 22.5, 5.0, { steps: 4, bevel: 0.4, tone: 'mid' });

  // Lamp housing with cooling fins & point-source condenser
  addLatheX('source.cap', -124, AXIS_Y, AXIS_Z, [[0, 11], [1.4, 13], [8, 13]], { tone: 'mid', steps: 36 });
  addLatheX('source.body.0', -116, AXIS_Y, AXIS_Z, [[0, 14.5], [1.5, 15.5], [6, 15.5]], { tone: 'hi', steps: 38 });
  addLatheX('source.fin.0', -110, AXIS_Y, AXIS_Z, [[0, 15.5], [0.4, 16.5], [2.4, 16.5], [2.8, 15.5]], { tone: 'mid', steps: 38 });
  addLatheX('source.body.1', -107.2, AXIS_Y, AXIS_Z, [[0, 15.5], [4.2, 15.5]], { tone: 'hi', steps: 38 });
  addLatheX('source.fin.1', -103.0, AXIS_Y, AXIS_Z, [[0, 15.5], [0.4, 16.5], [2.4, 16.5], [2.8, 15.5]], { tone: 'mid', steps: 38 });
  addLatheX('source.body.2', -100.2, AXIS_Y, AXIS_Z, [[0, 15.5], [12.2, 15.5], [14.2, 14.2], [20.2, 14.2]], { tone: 'hi', steps: 38 });
  addLatheX('source.emitter.lit', -80, AXIS_Y, AXIS_Z, [[0, 11.2], [2.2, 10.2], [3.2, 6.8]], { tone: 'hi', lit: true, steps: 36 });

  // --- 4. SWAPPABLE PINHOLE / LENS APERTURE CARRIAGE (CENTER, LIVE SLIDABLE) ---
  const apBase = { x: -24, y: -26, w: 48, d: 52, r: 2.5 };
  addSlab('aperture.carriage', apBase, RAIL_H, 6.5, {
    steps: 4,
    bevel: 0.5,
    tone: 'mid',
    inner: D(k.corners(apBase, 4.5).map(([x, y]) => at([x, y, RAIL_H + 6.5])), { size: 0.45, tone: 'hi' }),
  });

  // 4 bronze guide shoes flanking outside edges of rails
  for (const [idx, [bx, by]] of [[-19, -26], [13, -26], [-19, 22], [13, 22]].entries()) {
    addSlab(`aperture.shoe.${idx}`, { x: bx, y: by, w: 6, d: 4, r: 0.8 }, 0, RAIL_H, { steps: 2, bevel: 0.2, tone: 'lo' });
  }

  // Front vernier pointer block + knurled micrometer thumbwheel
  addSlab('aperture.vernier', { x: -8, y: 26, w: 16, d: 11, r: 1.2 }, 0, 10.5, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('aperture.micrometer', 0, 31.5, 3.8, 10.5, 6.8, {
    tone: 'hi',
    extraSvg: L(k.knurl(0, 31.5, 3.8, 10.5, 17.3, 22, P), { tone: 'lo' }),
  });

  // Riser pedestal meeting optic ring bottom cleanly (z = 4 + 6.5 + 18.0 = 28.5 = AXIS_Z - 19.5)
  addSlab('aperture.riser', { x: -12, y: -20, w: 24, d: 40, r: 2.0 }, RAIL_H + 6.5, 18.0, {
    steps: 4,
    bevel: 0.45,
    tone: 'mid',
    inner: D([at([-8, -16, 28.5]), at([8, -16, 28.5]), at([-8, 16, 28.5]), at([8, 16, 28.5])], { size: 0.4, tone: 'hi' }),
  });
  addSlab('aperture.cheek.b', { x: -6, y: -22.2, w: 12, d: 2.6, r: 0.6 }, 28.5, 14, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('aperture.cheek.f', { x: -6, y: 19.6, w: 12, d: 2.6, r: 0.6 }, 28.5, 14, { steps: 2, bevel: 0.25, tone: 'mid' });

  // Turned optical aperture/lens turret housing
  addLatheX('aperture.flange.r', -8.0, AXIS_Y, AXIS_Z, [[0, 16.4], [1.2, 18.2], [4.0, 18.2]], { tone: 'hi', steps: 42 });
  addLatheX('aperture.collar', -4.0, AXIS_Y, AXIS_Z, [[0, 18.2], [0.6, 19.5], [7.4, 19.5], [8.0, 18.2]], { tone: 'mid', steps: 42 });
  addLatheX('aperture.flange.f', 4.0, AXIS_Y, AXIS_Z, [[0, 18.2], [2.8, 18.2], [4.0, 16.4]], { tone: 'hi', steps: 42 });
  // Swappable lit pinhole/lens optical insert disc
  addLatheX('aperture.optic.lit', 8.0, AXIS_Y, AXIS_Z, [[0, 13.0], [1.8, 12.2], [3.0, 9.2]], { tone: 'hi', lit: true, steps: 38 });

  // Top knurled aperture selector knob (seated flush at z = AXIS_Z + 19.5 = 67.5)
  addCyl('aperture.knob.stem', 0, AXIS_Y, 4.0, AXIS_Z + 19.5, 4.5, { tone: 'mid', crease: 'none' });
  addCyl('aperture.knob.cap', 0, AXIS_Y, 6.4, AXIS_Z + 24.0, 5.2, {
    tone: 'hi',
    extraSvg:
      L(k.knurl(0, AXIS_Y, 6.4, AXIS_Z + 24.0, AXIS_Z + 29.2, 28, P), { tone: 'lo' }) +
      D([at([0, AXIS_Y, AXIS_Z + 29.2])], { size: 0.55, tone: 'hi' }),
  });

  // --- 5. FOCAL RECEIVER SCREEN STAGE (RIGHT, LIVE SLIDABLE) ---
  const scrBase = { x: 74, y: -26, w: 46, d: 52, r: 2.5 };
  addSlab('screen.carriage', scrBase, RAIL_H, 6.5, {
    steps: 4,
    bevel: 0.5,
    tone: 'mid',
    inner: D(k.corners(scrBase, 4.5).map(([x, y]) => at([x, y, RAIL_H + 6.5])), { size: 0.45, tone: 'hi' }),
  });
  for (const [idx, [bx, by]] of [[79, -26], [109, -26], [79, 22], [109, 22]].entries()) {
    addSlab(`screen.shoe.${idx}`, { x: bx, y: by, w: 6, d: 4, r: 0.8 }, 0, RAIL_H, { steps: 2, bevel: 0.2, tone: 'lo' });
  }
  addSlab('screen.clamp.front', { x: 89, y: 26, w: 16, d: 10, r: 1.2 }, 0, 10.5, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('screen.lockknob', 97, 31, 3.2, 10.5, 5.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(97, 31, 3.2, 10.5, 16.0, 18, P), { tone: 'lo' }),
  });

  addSlab('screen.pedestal', { x: 87, y: -22, w: 20, d: 44, r: 2.0 }, RAIL_H + 6.5, 12.5, { steps: 4, bevel: 0.4, tone: 'mid' });
  addSlab('screen.frame', { x: 92, y: -25, w: 11, d: 50, r: 2.0 }, RAIL_H + 19, 50, { steps: 4, bevel: 0.6, tone: 'hi' });
  addSlab('screen.plate.lit', { x: 89.2, y: -18, w: 2.8, d: 36, r: 1.0 }, RAIL_H + 26, 36, { steps: 3, bevel: 0.25, tone: 'hi', lit: true });
  addSlab('screen.topcap', { x: 93, y: -15, w: 9, d: 30, r: 1.4 }, RAIL_H + 69, 4.5, {
    steps: 3,
    bevel: 0.35,
    tone: 'mid',
    inner: D([at([97.5, -9, RAIL_H + 73.5]), at([97.5, 9, RAIL_H + 73.5])], { size: 0.45, tone: 'hi' }),
  });

  for (const [idx, fy] of [-15, 0, 15].entries()) {
    addSlab(`screen.fin.${idx}`, { x: 103, y: fy - 2.5, w: 4.8, d: 5, r: 0.8 }, RAIL_H + 24, 40, { steps: 2, bevel: 0.25, tone: 'mid' });
  }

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
    label: 'Isometric optical bench illustrating pinhole versus glass lens imaging along a calibrated vernier rail',
    body,
  });

  return {
    svg,
    view: { w: WIDTH, h: HEIGHT },
    parts,
    projection: P,
    liveRefs: {
      apertureCarriage: '[data-part^="aperture."]',
      screenCarriage: '[data-part^="screen."]',
    },
    glLayers: [],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig21-bench] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig21-bench${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 2.1 · Pinhole to Lens Optical Bench',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 2.1',
        title: 'PINHOLE TO LENS OPTICAL BENCH',
        hint: 'SLIDE APERTURE & SWITCH OPTICS',
        readout: `${result.parts} PARTS`,
        caption: 'Precision vernier optical bench comparing pinhole diffraction against refracting glass lens convergence.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig21-bench] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
