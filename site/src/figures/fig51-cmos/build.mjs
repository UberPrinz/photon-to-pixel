import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as k from '../../../../vendor/anatomy-kit/kit/iso-kit.mjs';
import * as G from '../../../../vendor/anatomy-kit/kit/lathe.mjs';
import * as A from '../../../../vendor/anatomy-kit/kit/audit.mjs';
import { glCamera } from '../../../../vendor/anatomy-kit/kit/gl.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');

const WIDTH = 680;
const HEIGHT = 430;

// World layout: BSI Stacked CMOS Pixel Cross-Section Bench (Hero >= 80 parts)
// Supports 3-layer IsoGlLayer sandwich:
// - backSvg: chuck base, bottom 4T-APS logic/ADC wafer, Cu-Cu hybrid bonding pads, BSI silicon cavity & DTI back walls
// - GL canvas (IsoGlLayer): 450/550/650 nm Beer-Lambert photon penetration & CRA oblique incidence inside the silicon wells
// - frontSvg: front cutaway DTI sill, anti-reflection frame, tungsten light-shield grid, Bayer RGGB CFA & microlens domes
const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -140, y: -104, w: 280, d: 208, r: 10 };

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-116, -86, 114],
    [116, 86, 114],
  ],
  WIDTH,
  HEIGHT,
  { pad: 24, azimuth: 43, elevation: 32 },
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

  const layerMap = new Map();

  const addSlab = (
    name,
    plan,
    z,
    h,
    { steps = 5, bevel = 0.4, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '', layer = 'back' } = {},
  ) => {
    const shape = R.solid(A.box([plan.x, plan.y, z], [plan.x + plan.w, plan.y + plan.d, z + h], { name }));
    const svg = S(k.slabOf(plan, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    layerMap.set(name, layer);
    R.put({ name, svg, shapes: [shape] });
  };

  const addCyl = (
    name,
    cx,
    cy,
    r,
    z,
    h,
    { steps = 26, bevel = 0, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '', layer = 'back' } = {},
  ) => {
    const F = G.frameAlong([cx, cy, z], [0, 0, 1]);
    const shape = R.solid(A.solid(F, [[0, r], [h, r]], { name }));
    const svg = S(k.cylinder(cx, cy, r, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    layerMap.set(name, layer);
    R.put({ name, svg, shapes: [shape] });
  };

  const addDome = (name, cx, cy, z0, r, h, { tone = 'hi', lit = false, steps = 38, layer = 'front' } = {}) => {
    const F = G.frameAlong([cx, cy, z0], [0, 0, 1]);
    const pts = [];
    const N = 12;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const theta = t * (Math.PI * 0.48);
      const s = h * Math.sin(theta);
      const rad = Math.max(0.25, r * Math.cos(theta));
      pts.push([s, rad, i > 0 && i < N ? 1 : 0]);
    }
    const shape = R.solid(A.solid(F, pts, { name }));
    const svg = S(G.solidOf(pts, F, P, { steps }), { tone, crease: 'faint', lit });
    layerMap.set(name, layer);
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. WAFER PROBE CHUCK BASEPLATE (11 parts) ---
  k.corners(PLATE, 22).forEach(([fx, fy], idx) => {
    addCyl(`foot.pad.${idx}`, fx, fy, 8.6, FLOOR_Z, 2.0, { tone: 'lo', crease: 'none' });
    addCyl(`foot.neck.${idx}`, fx, fy, 6.0, FLOOR_Z + 2.0, FOOT_H - 2.0, { tone: 'mid', crease: 'none' });
  });

  const plateGroove = L(k.planOutline(k.insetPlan(PLATE, 6), 0, P), { tone: 'lo' });
  const plateScrews = k.corners(PLATE, 12);
  const screwRings = L(plateScrews.map(([sx, sy]) => k.ring(sx, sy, 2.4, 0, P, 16)).join(''), { tone: 'lo' });
  const screwDots = D(plateScrews.map(([sx, sy]) => at([sx, sy, 0])), { size: 0.55, tone: 'hi' });
  addSlab('base.plate', PLATE, -PLATE_H, PLATE_H, {
    steps: 8,
    bevel: 1.5,
    tone: 'lo',
    inner: plateGroove + screwRings + screwDots,
  });

  // Silicon absorption-depth micrometer scale along front edge
  const ruler = { x: -104, y: PLATE.y + PLATE.d - 16, w: 208, d: 8, r: 1.2 };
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

  // Engraved BSI Stacked CMOS die specification plate
  const nameplate = { x: -124, y: PLATE.y + 10, w: 52, d: 15, r: 1.5 };
  const npLines = [3.8, 7.5, 11.2]
    .map((dy, i) =>
      L(
        k.lineOnTop(
          [nameplate.x + 5, nameplate.y + dy],
          [nameplate.x + (i === 0 ? 42 : i === 1 ? 30 : 22), nameplate.y + dy],
          0.9,
          P,
        ),
        { tone: i === 0 ? 'mid' : 'lo', free: true },
      ),
    )
    .join('');
  addSlab('base.nameplate', nameplate, 0, 0.9, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner:
      npLines +
      D([at([nameplate.x + 2.5, nameplate.y + 7.5, 0.9]), at([nameplate.x + nameplate.w - 2.5, nameplate.y + 7.5, 0.9])], {
        size: 0.4,
        tone: 'mid',
      }),
  });

  // --- 2. BOTTOM 4T-APS LOGIC / COLUMN-ADC WAFER & I/O FINGERS (18 parts) ---
  const logicDie = { x: -98, y: -70, w: 196, d: 140, r: 4.0 };
  addSlab('logic.wafer', logicDie, 0, 11.0, {
    steps: 5,
    bevel: 0.6,
    tone: 'mid',
    inner: L(k.sideSeam(logicDie, 5.5, P, 5), { tone: 'faint' }),
  });

  // 10 perimeter gold-plated readout bond fingers along left (-X) and right (+X) sides
  for (let i = 0; i < 5; i++) {
    const py = -46 + i * 23;
    addSlab(`io.pin.l.${i}`, { x: -110, y: py - 2.4, w: 12, d: 4.8, r: 0.5 }, 0, 3.4, { steps: 2, bevel: 0.2, tone: 'hi' });
    addSlab(`io.pin.r.${i}`, { x: 98, y: py - 2.4, w: 12, d: 4.8, r: 0.5 }, 0, 3.4, { steps: 2, bevel: 0.2, tone: 'hi' });
  }

  // Exposed front cutaway shelf of the 4T-APS + Column-ADC logic circuit (y = 54..66, z = 11..15)
  const apsBlocks = [
    { id: 'tg', x: -78, w: 20 },
    { id: 'fd', x: -53, w: 20 },
    { id: 'rst', x: -28, w: 20 },
    { id: 'sf', x: -3, w: 20 },
    { id: 'sel', x: 22, w: 20 },
    { id: 'cds', x: 47, w: 30 },
  ];
  for (const blk of apsBlocks) {
    addSlab(`aps.${blk.id}`, { x: blk.x, y: 54, w: blk.w, d: 12, r: 1.0 }, 11.0, 4.0, {
      steps: 2,
      bevel: 0.2,
      tone: blk.id === 'cds' ? 'hi' : 'mid',
      inner: D([at([blk.x + blk.w * 0.5, 60, 15.0])], { size: 0.45, tone: 'hi' }),
    });
  }

  // Rear metal wiring distribution block behind the stack
  addSlab('logic.adc.bus', { x: -82, y: -66, w: 164, d: 10, r: 1.2 }, 11.0, 4.0, {
    steps: 3,
    bevel: 0.2,
    tone: 'lo',
  });

  // --- 3. CU-CU HYBRID BONDING LAYER & REAR METAL INTERCONNECTS (20 parts) ---
  // Dielectric bonding carrier (z = 11..17)
  const bondLayer = { x: -86, y: -54, w: 172, d: 104, r: 2.5 };
  addSlab('bond.dielectric', bondLayer, 11.0, 6.0, {
    steps: 4,
    bevel: 0.35,
    tone: 'lo',
  });

  // 12 Cu-Cu Direct Hybrid Bonding Pillars visible along the cutaway perimeter (z = 17..23)
  const cucuCoords = [
    [-72, 42], [-44, 42], [-16, 42], [16, 42], [44, 42], [72, 42],
    [-78, -42], [-78, -14], [-78, 14],
    [78, -42], [78, -14], [78, 14],
  ];
  cucuCoords.forEach(([cx, cy], idx) => {
    addCyl(`cucu.pad.${idx}`, cx, cy, 3.6, 17.0, 6.0, {
      steps: 18,
      tone: 'hi',
      inner: L(k.sideArc(cx, cy, 3.6, 20.0, P, 14), { tone: 'faint' }),
    });
  });

  // 4 rear copper metal interconnect bus rails nestled between Cu-Cu pillars (z = 17..23)
  for (let i = 0; i < 4; i++) {
    const bx = -58 + i * 36;
    addSlab(`metal.bus.${i}`, { x: bx, y: -38, w: 8, d: 70, r: 0.8 }, 17.0, 6.0, { steps: 2, bevel: 0.2, tone: 'mid' });
  }

  // 3 vertical silicon-through-via (TSV) anchor columns at rear edge
  for (const [idx, vx] of [-44, 0, 44].entries()) {
    addCyl(`tsv.via.${idx}`, vx, -46, 3.2, 17.0, 6.0, { steps: 16, tone: 'hi' });
  }

  // --- 4. BSI SILICON PHOTODIODE LAYER + DEEP TRENCH ISOLATION (DTI) (22 parts) ---
  // Silicon back-side epitaxial floor seated atop Cu-Cu bonding array (z = 23..29)
  const siFloor = { x: -84, y: -52, w: 168, d: 100, r: 2.0 };
  addSlab('bsi.si.floor', siFloor, 23.0, 6.0, {
    steps: 4,
    bevel: 0.35,
    tone: 'lo',
    inner: L(k.sideSeam(siFloor, 26.0, P, 4), { tone: 'faint' }),
  });

  // Full-depth Deep Trench Isolation (DTI) walls creating 2x2 Bayer RGGB silicon cavities (z = 29..56)
  // 27 world units tall = 3.5 um BSI silicon epitaxial depletion depth!
  const WELL_Z = 29.0;
  const DTI_H = 27.0;
  addSlab('dti.wall.back', { x: -84, y: -52, w: 168, d: 6, r: 0.8 }, WELL_Z, DTI_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.left', { x: -84, y: -46, w: 6, d: 88, r: 0.8 }, WELL_Z, DTI_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.right', { x: 78, y: -46, w: 6, d: 88, r: 0.8 }, WELL_Z, DTI_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.midx', { x: -3, y: -46, w: 6, d: 88, r: 0.8 }, WELL_Z, DTI_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.midy.l', { x: -78, y: -5, w: 75, d: 6, r: 0.8 }, WELL_Z, DTI_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.midy.r', { x: 3, y: -5, w: 75, d: 6, r: 0.8 }, WELL_Z, DTI_H, { steps: 2, bevel: 0.25, tone: 'mid' });

  // Cutaway front DTI sills placed in frontSvg so the WebGL photon penetration beam lives INSIDE the silicon cavity!
  addSlab('dti.sill.front.l', { x: -84, y: 42, w: 81, d: 6, r: 0.8 }, WELL_Z, 5.5, {
    steps: 2,
    bevel: 0.2,
    tone: 'mid',
    layer: 'front',
  });
  addSlab('dti.sill.front.r', { x: 3, y: 42, w: 81, d: 6, r: 0.8 }, WELL_Z, 5.5, {
    steps: 2,
    bevel: 0.2,
    tone: 'mid',
    layer: 'front',
  });

  // 4 Pinned Photodiode (PPD) depletion wells + surface p+ pinning plates + anti-blooming drain rails (12 parts)
  const cells = [
    { id: 'r', x0: -74, y0: -43, lit: false },   // Back-left (R)
    { id: 'gr', x0: 7, y0: -43, lit: false },    // Back-right (Gr)
    { id: 'gb', x0: -74, y0: 4, lit: false },    // Front-left (Gb)
    { id: 'b', x0: 7, y0: 4, lit: true },        // Front-right (B / hero absorption readout well)
  ];
  for (const c of cells) {
    addSlab(`ppd.${c.id}`, { x: c.x0, y: c.y0, w: 67, d: 35, r: 1.5 }, WELL_Z, 12.0, {
      steps: 3,
      bevel: 0.3,
      tone: 'hi',
      lit: c.lit,
      inner: D([at([c.x0 + 33.5, c.y0 + 17.5, WELL_Z + 12.0])], { size: 0.5, tone: 'hi' }),
    });
    // p+ surface pinning diode electrode bar
    addSlab(`ppd.pin.${c.id}`, { x: c.x0 + 8, y: c.y0 + 4, w: 22, d: 6, r: 0.6 }, WELL_Z + 12.0, 2.2, {
      steps: 2,
      bevel: 0.15,
      tone: 'mid',
    });
    // Anti-blooming lateral overflow drain contact
    addSlab(`ppd.ab.${c.id}`, { x: c.x0 + 42, y: c.y0 + 4, w: 16, d: 6, r: 0.6 }, WELL_Z + 12.0, 2.2, {
      steps: 2,
      bevel: 0.15,
      tone: 'mid',
    });
  }

  // --- 5. ANTI-REFLECTION LAYER, BAYER RGGB CFA & MICROLENS ARRAY (24 parts, front layer!) ---
  const POST_Z = WELL_Z + DTI_H; // 56
  const POST_H = 18;
  const DECK_Z = POST_Z + POST_H; // 74

  // 4 optical cavity spacer pillars rising from rear/mid DTI corners (front layer)
  const postCoords = [
    [-81, -49],
    [81, -49],
    [-81, -2],
    [81, -2],
  ];
  postCoords.forEach(([px, py], idx) => {
    addCyl(`opt.pillar.${idx}`, px, py, 2.8, POST_Z, POST_H, { steps: 16, tone: 'mid', layer: 'front' });
  });

  // 2 front optical gantry stanchions seated cleanly on logicDie perimeter outside the cutaway
  for (const [idx, sx] of [-91, 91].entries()) {
    addSlab(`opt.stanchion.${idx}`, { x: sx - 4.5, y: 36, w: 9, d: 14, r: 1.2 }, 11.0, DECK_Z - 11.0, {
      steps: 3,
      bevel: 0.25,
      tone: 'mid',
      layer: 'front',
    });
  }

  // Tungsten light-shield metal grid front & rear bridge rails (z = 74..77.5)
  addSlab('grid.rail.front', { x: -95.5, y: 38, w: 191, d: 10, r: 1.4 }, DECK_Z, 3.5, {
    steps: 3,
    bevel: 0.25,
    tone: 'mid',
    layer: 'front',
    inner: D([at([-91, 43, DECK_Z + 3.5]), at([0, 43, DECK_Z + 3.5]), at([91, 43, DECK_Z + 3.5])], { size: 0.45, tone: 'hi' }),
  });
  addSlab('grid.rail.back', { x: -84, y: -52, w: 168, d: 6, r: 1.0 }, DECK_Z, 3.5, {
    steps: 3,
    bevel: 0.25,
    tone: 'mid',
    layer: 'front',
  });
  // 2 lateral high-index ARC clamp strips
  addSlab('arc.clamp.l', { x: -84, y: -46, w: 6, d: 84, r: 0.8 }, DECK_Z, 3.5, { steps: 2, bevel: 0.2, tone: 'mid', layer: 'front' });
  addSlab('arc.clamp.r', { x: 78, y: -46, w: 6, d: 84, r: 0.8 }, DECK_Z, 3.5, { steps: 2, bevel: 0.2, tone: 'mid', layer: 'front' });

  // 4 Bayer RGGB Color Filter plates (flush against outer rails & pillars) + 4 Spherical Microlens Domes (z = 74..92)
  const cfaDefs = [
    { id: 'r', x: -78, y: -46, w: 74, d: 42, cx: -41, cy: -25, lit: false },
    { id: 'gr', x: 4, y: -46, w: 74, d: 42, cx: 41, cy: -25, lit: false },
    { id: 'gb', x: -78, y: -2, w: 74, d: 40, cx: -41, cy: 18, lit: false },
    { id: 'b', x: 4, y: -2, w: 74, d: 40, cx: 41, cy: 18, lit: true },
  ];
  for (const f of cfaDefs) {
    const plan = { x: f.x, y: f.y, w: f.w, d: f.d, r: 2.0 };
    addSlab(`cfa.${f.id}`, plan, DECK_Z, 4.5, {
      steps: 4,
      bevel: 0.3,
      tone: 'mid',
      layer: 'front',
      inner: L(k.planOutline(k.insetPlan(plan, 3.8), DECK_Z + 4.5, P), { tone: 'lo' }),
    });
    addDome(`microlens.${f.id}`, f.cx, f.cy, DECK_Z + 4.5, 19.5, 13.0, {
      tone: 'hi',
      lit: f.lit,
      layer: 'front',
    });
  }

  // 3 optical filter indicator caps (IR-cut / OLPF calibration turret on rear-right corner of baseplate)
  addSlab('cra.base', { x: 106, y: -90, w: 22, d: 22, r: 2.0 }, 0, 8.0, { steps: 3, bevel: 0.35, tone: 'mid' });
  addCyl('cra.stem', 117, -79, 4.0, 8.0, 12.0, { tone: 'mid', crease: 'none' });
  addCyl('cra.knob', 117, -79, 6.4, 20.0, 6.5, {
    tone: 'hi',
    extraSvg:
      L(k.knurl(117, -79, 6.4, 20.0, 26.5, 24, P), { tone: 'lo' }) +
      D([at([117, -79, 26.5])], { size: 0.5, tone: 'hi' }),
  });

  // 3 optical micro-probe calibration pins cleanly positioned on front-left corner of baseplate (clear of I/O fingers!)
  addSlab('probe.block', { x: -128, y: 54, w: 20, d: 24, r: 2.0 }, 0, 9.0, { steps: 3, bevel: 0.35, tone: 'mid' });
  addCyl('probe.post.a', -118, 61, 2.8, 9.0, 14.0, { tone: 'hi', crease: 'none' });
  addCyl('probe.post.b', -118, 72, 2.8, 9.0, 10.0, { tone: 'mid', crease: 'none' });

  A.settle(R, P);
  const sorted = R.items.slice().sort((a, b) => a.key - b.key);

  const halo = `<path class="iso-halo" d="${k.haloOf(PLATE, FLOOR_Z, PLATE_H, P)}" aria-hidden="true"/>`;
  const allBody = [halo, ...sorted.map((item) => `<g data-part="${item.name}">${item.svg}</g>`)].join('');
  const backBody = [
    halo,
    ...sorted.filter((item) => layerMap.get(item.name) !== 'front').map((item) => `<g data-part="${item.name}">${item.svg}</g>`),
  ].join('');
  const frontBody = sorted
    .filter((item) => layerMap.get(item.name) === 'front')
    .map((item) => `<g data-part="${item.name}">${item.svg}</g>`)
    .join('');

  return { R, allBody, backBody, frontBody, parts: R.solids.length };
}

export async function build() {
  const { R, allBody, backBody, frontBody, parts } = buildGeometry();
  const label = 'Hero isometric BSI stacked CMOS pixel cross-section with on-chip microlenses, Bayer RGGB CFA, deep trench isolation walls, silicon photodiode wells, Cu-Cu hybrid bonding pads, and 4T-APS readout logic wafer';
  const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label, body: allBody });
  const backSvg = k.figureSvg({ width: WIDTH, height: HEIGHT, label, body: backBody });
  const frontSvg = `<svg xmlns="http://www.w3.org/2000/svg" class="iso-svg ptp-iso-layer" viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true">${frontBody}</svg>`;

  return {
    svg,
    backSvg,
    frontSvg,
    view: { w: WIDTH, h: HEIGHT },
    camera: glCamera(P),
    projection: {
      origin: P.origin,
      scale: P.scale,
      azimuth: 43,
      elevation: 32,
    },
    parts,
    liveRefs: {
      microlenses: '[data-part^="microlens."]',
      cdsBlock: '[data-part="aps.cds"]',
      fdBlock: '[data-part="aps.fd"]',
    },
    glLayers: [
      {
        canvasRef: '[data-lab-canvas][data-iso-gl="true"]',
        labId: 'ch5.pixel-stack-cds',
        blend: 'screen',
        maxDpr: 1.5,
      },
    ],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig51-cmos] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig51-cmos${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 5.1 · BSI Stacked CMOS Pixel Cross-Section',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 5.1',
        title: 'BSI STACKED CMOS PIXEL STACK',
        hint: 'MICROLENS · BAYER CFA · DTI · CU-CU BOND',
        readout: `${result.parts} PARTS`,
        caption: 'Back-side illuminated stacked CMOS pixel cutaway showing eccentric microlenses, Bayer CFA, DTI walls, silicon depletion wells, Cu-Cu hybrid bonding pillars, and 4T-APS logic wafer.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig51-cmos] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
