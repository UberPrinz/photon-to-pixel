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

// World dimensions (1 world unit ≈ 1 px; floor at z = -17, baseplate top at z = 0)
const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -150, y: -62, w: 300, d: 124, r: 8 };

const RAIL_X0 = -126;
const RAIL_X1 = 126;
const RAIL_Y_BACK = -22;
const RAIL_Y_FRONT = 16;
const RAIL_W = RAIL_X1 - RAIL_X0;
const RAIL_D = 6;
const RAIL_H = 4;

const AXIS_Y = 0;
const AXIS_Z = 46;

const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-125, -35, AXIS_Z + 28],
    [130, 35, AXIS_Z + 32],
  ],
  WIDTH,
  HEIGHT,
  { pad: 28, azimuth: 40, elevation: 29 },
);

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

  // --- 1. BASE ASSEMBLY (4 two-stage feet + breadboard plate + ruler + nameplate + datum) ---
  const footCoords = k.corners(PLATE, 20);
  footCoords.forEach(([fx, fy], idx) => {
    addCyl(`foot.pad.${idx}`, fx, fy, 8.2, FLOOR_Z, 2.0, { tone: 'lo', crease: 'none' });
    addCyl(`foot.neck.${idx}`, fx, fy, 5.8, FLOOR_Z + 2.0, FOOT_H - 2.0, { tone: 'mid', crease: 'none' });
  });

  const plateGroove = L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: 'lo' });
  const plateScrews = k.corners(PLATE, 10.5);
  const screwRings = L(plateScrews.map(([sx, sy]) => k.ring(sx, sy, 2.3, 0, P, 16)).join(''), { tone: 'lo' });
  const screwDots = D(plateScrews.map(([sx, sy]) => at([sx, sy, 0])), { size: 0.55, tone: 'hi' });
  addSlab('base.plate', PLATE, -PLATE_H, PLATE_H, {
    steps: 8,
    bevel: 1.4,
    tone: 'lo',
    inner: plateGroove + screwRings + screwDots,
  });

  // Front vernier ruler strip (graduated ticks hanging from ruler edge)
  const ruler = { x: -120, y: PLATE.y + PLATE.d - 16, w: 240, d: 8, r: 1.2 };
  const ticks = k.topTicks(ruler.x + 8, ruler.x + ruler.w - 8, 4, 5, ruler.y, 0.8, [2.2, 4.2], P);
  const rulerInner =
    L(ticks.minor, { tone: 'lo' }) +
    L(ticks.major, { tone: 'mid' }) +
    D([at([ruler.x + 3.5, ruler.y + 4, 0.8]), at([ruler.x + ruler.w - 3.5, ruler.y + 4, 0.8])], { size: 0.45, tone: 'hi' });
  addSlab('base.ruler', ruler, 0, 0.8, { steps: 3, bevel: 0, tone: 'mid', crease: 'none', inner: rulerInner });

  // Rear engraved optical bench nameplate (3 free rule lines for engraved text)
  const nameplate = { x: -136, y: PLATE.y + 8, w: 46, d: 15, r: 1.5 };
  const plateLines = [3.8, 7.5, 11.2]
    .map((dy, i) => L(k.lineOnTop([nameplate.x + 5, nameplate.y + dy], [nameplate.x + (i === 0 ? 36 : i === 1 ? 30 : 22), nameplate.y + dy], 0.9, P), { tone: i === 0 ? 'mid' : 'lo', free: true }))
    .join('');
  const npScrews = D(
    [
      at([nameplate.x + 2.5, nameplate.y + 7.5, 0.9]),
      at([nameplate.x + nameplate.w - 2.5, nameplate.y + 7.5, 0.9]),
    ],
    { size: 0.4, tone: 'mid' },
  );
  addSlab('base.nameplate', nameplate, 0, 0.9, { steps: 3, bevel: 0, tone: 'mid', crease: 'none', inner: plateLines + npScrews });

  // Optical axis datum strip on breadboard
  addSlab('base.datum', { x: -118, y: -1.5, w: 236, d: 3, r: 0.6 }, 0, 0.6, { steps: 2, bevel: 0, tone: 'lo', crease: 'none' });

  // --- 2. PRECISION RAIL STRUCTURE (2 rails + 2 end stanchion blocks) ---
  for (const [idx, ry] of [RAIL_Y_BACK, RAIL_Y_FRONT].entries()) {
    addSlab(`rail.bar.${idx}`, { x: RAIL_X0, y: ry, w: RAIL_W, d: RAIL_D, r: 1.0 }, 0, RAIL_H, {
      steps: 3,
      bevel: 0.35,
      tone: 'mid',
      inner: D([RAIL_X0 + 8, 0, RAIL_X1 - 8].map((rx) => at([rx, ry + RAIL_D / 2, RAIL_H])), { size: 0.4, tone: 'hi' }),
    });
  }

  for (const [idx, sx] of [RAIL_X0 - 7, RAIL_X1].entries()) {
    const endBlock = { x: sx, y: RAIL_Y_BACK - 4, w: 7, d: RAIL_Y_FRONT + RAIL_D - RAIL_Y_BACK + 8, r: 1.5 };
    const screws = D([at([sx + 3.5, RAIL_Y_BACK + 3, 9]), at([sx + 3.5, RAIL_Y_FRONT + 3, 9])], { size: 0.5, tone: 'hi' });
    addSlab(`rail.endstop.${idx}`, endBlock, 0, 9, { steps: 3, bevel: 0.5, tone: 'mid', inner: screws });
  }

  // --- 3. COLLIMATOR LAMP ASSEMBLY (left: x = -116..-54.4) ---
  const lampBase = { x: -110, y: -26, w: 52, d: 52, r: 2.5 };
  addSlab('lamp.saddle', lampBase, RAIL_H, 6, {
    steps: 4,
    bevel: 0.5,
    tone: 'mid',
    inner: D(k.corners(lampBase, 4.5).map(([x, y]) => at([x, y, RAIL_H + 6])), { size: 0.45, tone: 'hi' }),
  });

  // Side saddle clamps flush against baseplate & carriage edges
  addSlab('lamp.clamp.back', { x: -96, y: -34, w: 24, d: 8, r: 1.2 }, 0, 10, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('lamp.clamp.front', { x: -96, y: 26, w: 24, d: 8, r: 1.2 }, 0, 10, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('lamp.lockknob', -84, 30, 3.2, 10, 5.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(-84, 30, 3.2, 10, 15.5, 18, P), { tone: 'lo' }),
  });

  // Twin vertical stanchions + cradle seated strictly tangent to cooling fins bottom (z = AXIS_Z - 17.6 = 28.4)
  addSlab('lamp.pillar.left', { x: -104, y: -12, w: 12, d: 24, r: 1.5 }, RAIL_H + 6, 13.4, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('lamp.pillar.right', { x: -76, y: -12, w: 12, d: 24, r: 1.5 }, RAIL_H + 6, 13.4, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('lamp.cradle', { x: -106, y: -14, w: 44, d: 28, r: 2.0 }, RAIL_H + 19.4, 5, { steps: 4, bevel: 0.4, tone: 'mid' });
  // Cradle top is at z = 4 + 19.4 + 5 = 28.4; cooling fin radius is 17.6 at AXIS_Z = 46 -> bottom at z = 28.4 (exact flush contact!)

  // Consecutive non-overlapping axial turned segments forming the ribbed collimator lamp barrel
  addLatheX('lamp.cap.rear', -116, AXIS_Y, AXIS_Z, [[0, 11.5], [1.5, 13.5], [8, 13.5]], { tone: 'mid', steps: 36 });
  addLatheX('lamp.sec.0', -108, AXIS_Y, AXIS_Z, [[0, 14.5], [2, 16.0], [8, 16.0]], { tone: 'hi', steps: 40 });
  addLatheX('lamp.fin.0', -100, AXIS_Y, AXIS_Z, [[0, 16.0], [0.4, 17.6], [2.4, 17.6], [2.8, 16.0]], { tone: 'mid', steps: 40 });
  addLatheX('lamp.sec.1', -97.2, AXIS_Y, AXIS_Z, [[0, 16.0], [4.2, 16.0]], { tone: 'hi', steps: 40 });
  addLatheX('lamp.fin.1', -93.0, AXIS_Y, AXIS_Z, [[0, 16.0], [0.4, 17.6], [2.4, 17.6], [2.8, 16.0]], { tone: 'mid', steps: 40 });
  addLatheX('lamp.sec.2', -90.2, AXIS_Y, AXIS_Z, [[0, 16.0], [4.2, 16.0]], { tone: 'hi', steps: 40 });
  addLatheX('lamp.fin.2', -86.0, AXIS_Y, AXIS_Z, [[0, 16.0], [0.4, 17.6], [2.4, 17.6], [2.8, 16.0]], { tone: 'mid', steps: 40 });
  addLatheX('lamp.barrel.front', -83.2, AXIS_Y, AXIS_Z, [[0, 16.0], [15.2, 16.0], [17.2, 14.8], [25.2, 14.8]], { tone: 'hi', steps: 40 });
  // Lit condenser exit lens flush against front of barrel (x = -58)
  addLatheX('lamp.lens.lit', -58, AXIS_Y, AXIS_Z, [[0, 12.2], [2.4, 11.4], [3.6, 8.2]], {
    tone: 'hi',
    lit: true,
    steps: 36,
  });

  // --- 4. ADJUSTABLE IRIS APERTURE CARRIAGE (center: x = -22..22) ---
  const irisCarriage = { x: -22, y: -26, w: 44, d: 52, r: 2.5 };
  addSlab('iris.carriage', irisCarriage, RAIL_H, 6.5, {
    steps: 4,
    bevel: 0.5,
    tone: 'mid',
    inner: D(k.corners(irisCarriage, 4.5).map(([x, y]) => at([x, y, RAIL_H + 6.5])), { size: 0.45, tone: 'hi' }),
  });

  // Four bronze guide shoes flanking outside edges of the rails (y = -26..-22 and y = 22..26, zero overlap with rails!)
  for (const [idx, [bx, by]] of [[-17, -26], [11, -26], [-17, 22], [11, 22]].entries()) {
    addSlab(`iris.shoe.${idx}`, { x: bx, y: by, w: 6, d: 4, r: 0.8 }, 0, RAIL_H, { steps: 2, bevel: 0.2, tone: 'lo' });
  }

  // Front vernier pointer tab & micrometer lock knob
  addSlab('iris.vernier.tab', { x: -8, y: 26, w: 16, d: 10, r: 1.2 }, 0, 10.5, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('iris.micrometer', 0, 31, 3.6, 10.5, 6.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(0, 31, 3.6, 10.5, 17.0, 20, P), { tone: 'lo' }),
  });

  // Iris upright pedestal: top at z = 4 + 6.5 + 16.3 = 26.8, flush tangent to iris collar bottom (46 - 19.2 = 26.8!)
  addSlab('iris.riser.base', { x: -11, y: -20, w: 22, d: 40, r: 2.0 }, RAIL_H + 6.5, 16.3, {
    steps: 4,
    bevel: 0.45,
    tone: 'mid',
    inner: D([at([-7, -16, 26.8]), at([7, -16, 26.8]), at([-7, 16, 26.8]), at([7, 16, 26.8])], { size: 0.4, tone: 'hi' }),
  });
  // Cheek brackets positioned cleanly outside the collar diameter (y = -22..-19.3 and y = 19.3..22)
  addSlab('iris.cheek.back', { x: -6, y: -22, w: 12, d: 2.7, r: 0.6 }, 26.8, 13.2, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('iris.cheek.front', { x: -6, y: 19.3, w: 12, d: 2.7, r: 0.6 }, 26.8, 13.2, { steps: 2, bevel: 0.25, tone: 'mid' });

  // Consecutive non-overlapping turned iris housing (rear flange + stepped collar + front flange)
  addLatheX('iris.flange.rear', -7.5, AXIS_Y, AXIS_Z, [[0, 16.2], [1.2, 18.0], [4.0, 18.0]], { tone: 'hi', steps: 42 });
  addLatheX('iris.ring.collar', -3.5, AXIS_Y, AXIS_Z, [[0, 18.0], [0.5, 19.2], [6.5, 19.2], [7.0, 18.0]], { tone: 'mid', steps: 42 });
  addLatheX('iris.flange.front', 3.5, AXIS_Y, AXIS_Z, [[0, 18.0], [2.8, 18.0], [4.0, 16.2]], { tone: 'hi', steps: 42 });
  // Lit optical aperture element flush on front face (x = 7.5)
  addLatheX('iris.glass.lit', 7.5, AXIS_Y, AXIS_Z, [[0, 12.6], [1.8, 11.8]], {
    tone: 'hi',
    lit: true,
    steps: 36,
  });

  // Top knurled f-stop turret seated flush on top of iris collar (z = AXIS_Z + 19.2 = 65.2)
  addCyl('iris.turret.stem', 0, AXIS_Y, 4.0, AXIS_Z + 19.2, 4.5, { tone: 'mid', crease: 'none' });
  addCyl('iris.turret.dial', 0, AXIS_Y, 6.2, AXIS_Z + 23.7, 4.8, {
    tone: 'hi',
    extraSvg:
      L(k.knurl(0, AXIS_Y, 6.2, AXIS_Z + 23.7, AXIS_Z + 28.5, 28, P), { tone: 'lo' }) +
      D([at([0, AXIS_Y, AXIS_Z + 28.5])], { size: 0.55, tone: 'hi' }),
  });

  // --- 5. FOCAL TARGET SCREEN STAGE (right: x = 68..112) ---
  const stageBase = { x: 68, y: -26, w: 44, d: 52, r: 2.5 };
  addSlab('stage.carriage', stageBase, RAIL_H, 6.5, {
    steps: 4,
    bevel: 0.5,
    tone: 'mid',
    inner: D(k.corners(stageBase, 4.5).map(([x, y]) => at([x, y, RAIL_H + 6.5])), { size: 0.45, tone: 'hi' }),
  });

  for (const [idx, [bx, by]] of [[73, -26], [101, -26], [73, 22], [101, 22]].entries()) {
    addSlab(`stage.shoe.${idx}`, { x: bx, y: by, w: 6, d: 4, r: 0.8 }, 0, RAIL_H, { steps: 2, bevel: 0.2, tone: 'lo' });
  }

  addSlab('stage.clamp.front', { x: 82, y: 26, w: 16, d: 10, r: 1.2 }, 0, 10.5, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('stage.lockknob', 90, 31, 3.2, 10.5, 5.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(90, 31, 3.2, 10.5, 16.0, 18, P), { tone: 'lo' }),
  });

  // Vertical sensor / focal plane frame upright
  addSlab('stage.pedestal', { x: 80, y: -22, w: 20, d: 44, r: 2.0 }, RAIL_H + 6.5, 11.5, { steps: 4, bevel: 0.4, tone: 'mid' });
  addSlab('stage.frame.body', { x: 86, y: -24, w: 11, d: 48, r: 2.0 }, RAIL_H + 18, 48, {
    steps: 4,
    bevel: 0.6,
    tone: 'hi',
  });

  // Active CMOS focal plane bezel inset flush against -X face of frame
  addSlab('stage.sensor.bezel', { x: 83.2, y: -17, w: 2.8, d: 34, r: 1.0 }, RAIL_H + 25, 34, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
    lit: true,
  });

  // Calibrated readout cap block on top of focal frame
  addSlab('stage.topcap', { x: 87, y: -14, w: 9, d: 28, r: 1.4 }, RAIL_H + 66, 4.5, {
    steps: 3,
    bevel: 0.35,
    tone: 'mid',
    inner: D([at([91.5, -8, RAIL_H + 70.5]), at([91.5, 8, RAIL_H + 70.5])], { size: 0.45, tone: 'hi' }),
  });

  // Rear sensor readout heat-spreader fins on +X back of stage frame
  for (const [idx, fy] of [-14, 0, 14].entries()) {
    addSlab(`stage.backfin.${idx}`, { x: 97, y: fy - 2.5, w: 4.5, d: 5, r: 0.8 }, RAIL_H + 23, 38, {
      steps: 2,
      bevel: 0.25,
      tone: 'mid',
    });
  }

  // --- 6. SETTLE TRUE DEPTH ORDER ---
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
    label: 'Isometric optical collimator bench with lamp housing, iris aperture carriage, and focal target screen',
    body,
  });

  return {
    svg,
    view: { w: WIDTH, h: HEIGHT },
    parts,
    liveRefs: {
      irisCarriage: '[data-part^="iris."]',
      stageCarriage: '[data-part^="stage."]',
    },
    glLayers: [],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig00-specimen] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig00-specimen${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 0.1 · Optical Collimator Bench',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 0.1',
        title: 'OPTICAL COLLIMATOR BENCH',
        hint: 'M0 ANATOMY SPECIMEN',
        readout: `${result.parts} PARTS`,
        caption: 'Miniature optical collimator bench specimen.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig00-specimen] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
