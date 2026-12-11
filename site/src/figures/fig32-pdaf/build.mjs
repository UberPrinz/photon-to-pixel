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

// World layout: Dual-Pixel CMOS AF (Split-Photodiode) Silicon Wafer Cutaway Bench (Hero >= 80 parts)
// Supports 3-layer IsoGlLayer sandwich: backSvg (wafer + photodiodes) -> GL light cones -> frontSvg (microlens domes + upper bezel)
const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -136, y: -102, w: 272, d: 204, r: 10 };

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-112, -84, 108],
    [112, 84, 108],
  ],
  WIDTH,
  HEIGHT,
  { pad: 24, azimuth: 42, elevation: 32 },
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

  // Track layer assignment ('back' vs 'front') so IsoGlLayer renders left/right pupil light cones
  // cleanly ABOVE the silicon photodiodes and BELOW the upper microlens domes & front optical bridge!
  const layerMap = new Map();

  const addSlab = (name, plan, z, h, { steps = 5, bevel = 0.45, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '', layer = 'back' } = {}) => {
    const shape = R.solid(A.box([plan.x, plan.y, z], [plan.x + plan.w, plan.y + plan.d, z + h], { name }));
    const svg = S(k.slabOf(plan, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    layerMap.set(name, layer);
    R.put({ name, svg, shapes: [shape] });
  };

  const addCyl = (name, cx, cy, r, z, h, { steps = 28, bevel = 0, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '', layer = 'back' } = {}) => {
    const F = G.frameAlong([cx, cy, z], [0, 0, 1]);
    const shape = R.solid(A.solid(F, [[0, r], [h, r]], { name }));
    const svg = S(k.cylinder(cx, cy, r, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    layerMap.set(name, layer);
    R.put({ name, svg, shapes: [shape] });
  };

  const addDome = (name, cx, cy, z0, r, h, { tone = 'hi', lit = false, steps = 40, layer = 'front' } = {}) => {
    // Analytic smooth spherical cap dome profile along +Z
    const F = G.frameAlong([cx, cy, z0], [0, 0, 1]);
    const pts = [];
    const N = 12;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const theta = t * (Math.PI * 0.48);
      const s = h * Math.sin(theta);
      const rad = Math.max(0.2, r * Math.cos(theta));
      pts.push([s, rad, i > 0 && i < N ? 1 : 0]);
    }
    const shape = R.solid(A.solid(F, pts, { name }));
    const svg = S(G.solidOf(pts, F, P, { steps }), { tone, crease: 'faint', lit });
    layerMap.set(name, layer);
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. WAFER INSPECTION CHUCK BASE (12 parts) ---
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

  // Front disparity micrometer ruler (µm phase shift scale)
  const ruler = { x: -102, y: PLATE.y + PLATE.d - 16, w: 204, d: 8, r: 1.2 };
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

  // Engraved wafer die nameplate
  const nameplate = { x: -120, y: PLATE.y + 10, w: 50, d: 15, r: 1.5 };
  const npLines = [3.8, 7.5, 11.2]
    .map((dy, i) => L(k.lineOnTop([nameplate.x + 5, nameplate.y + dy], [nameplate.x + (i === 0 ? 40 : i === 1 ? 30 : 22), nameplate.y + dy], 0.9, P), { tone: i === 0 ? 'mid' : 'lo', free: true }))
    .join('');
  addSlab('base.nameplate', nameplate, 0, 0.9, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner: npLines + D([at([nameplate.x + 2.5, nameplate.y + 7.5, 0.9]), at([nameplate.x + nameplate.w - 2.5, nameplate.y + 7.5, 0.9])], { size: 0.4, tone: 'mid' }),
  });

  // --- 2. SILICON SUBSTRATE, READOUT METAL INTERCONNECT & PROBE PADS (34 parts) ---
  // Main ceramic substrate carrier (z = 0..10)
  const carrier = { x: -96, y: -68, w: 192, d: 136, r: 4.5 };
  addSlab('wafer.carrier', carrier, 0, 10, {
    steps: 6,
    bevel: 0.7,
    tone: 'mid',
    inner: D(k.corners(carrier, 6).map(([x, y]) => at([x, y, 10])), { size: 0.5, tone: 'hi' }),
  });

  // 16 perimeter readout contact pins along left (-X) and right (+X) edges of the ceramic carrier
  for (let i = 0; i < 8; i++) {
    const py = -52 + i * 14.8;
    addSlab(`pin.left.${i}`, { x: -108, y: py - 2.2, w: 12, d: 4.4, r: 0.6 }, 0, 3.2, { steps: 2, bevel: 0.2, tone: 'hi' });
    addSlab(`pin.right.${i}`, { x: 96, y: py - 2.2, w: 12, d: 4.4, r: 0.6 }, 0, 3.2, { steps: 2, bevel: 0.2, tone: 'hi' });
  }

  // Deep silicon epitaxial wafer block (z = 10..26)
  const epi = { x: -82, y: -56, w: 164, d: 112, r: 2.5 };
  addSlab('wafer.epi', epi, 10, 16, {
    steps: 4,
    bevel: 0.4,
    tone: 'lo',
    inner: L(k.sideSeam(epi, 18, P, 4), { tone: 'faint' }),
  });

  // 6 readout bus copper traces on front apron of carrier (z = 10..12.2)
  for (let i = 0; i < 6; i++) {
    const tx = -66 + i * 24;
    addSlab(`readout.trace.${i}`, { x: tx, y: 56, w: 12, d: 9, r: 0.8 }, 10, 2.2, { steps: 2, bevel: 0.2, tone: 'hi' });
  }

  // --- 3. 2×2 DUAL-PIXEL PHOTODIODE CELLS + DEEP TRENCH ISOLATION (DTI) (30+ parts) ---
  // Outer DTI perimeter walls seated on top of epi (z = 26..42)
  const WELL_Z = 26;
  const WALL_H = 16;
  // Back wall (-Y), Left wall (-X), Right wall (+X), Center cross divider
  addSlab('dti.wall.back', { x: -82, y: -56, w: 164, d: 6, r: 0.8 }, WELL_Z, WALL_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.left', { x: -82, y: -50, w: 6, d: 100, r: 0.8 }, WELL_Z, WALL_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.right', { x: 76, y: -50, w: 6, d: 100, r: 0.8 }, WELL_Z, WALL_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.midx', { x: -3, y: -50, w: 6, d: 100, r: 0.8 }, WELL_Z, WALL_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.midy.l', { x: -76, y: -3, w: 73, d: 6, r: 0.8 }, WELL_Z, WALL_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  addSlab('dti.wall.midy.r', { x: 3, y: -3, w: 73, d: 6, r: 0.8 }, WELL_Z, WALL_H, { steps: 2, bevel: 0.25, tone: 'mid' });
  // Low front cutaway lip so the viewer looks directly into the Left (PD-A) and Right (PD-B) photodiode wells!
  addSlab('dti.lip.front.l', { x: -82, y: 50, w: 79, d: 6, r: 0.8 }, WELL_Z, 5.5, { steps: 2, bevel: 0.25, tone: 'mid', layer: 'front' });
  addSlab('dti.lip.front.r', { x: 3, y: 50, w: 79, d: 6, r: 0.8 }, WELL_Z, 5.5, { steps: 2, bevel: 0.25, tone: 'mid', layer: 'front' });

  // Inside each of the 4 pixels: Split Left PD-A + Central Isolation Septum + Right PD-B + Transfer Gates!
  const pixelCenters = [
    { id: 'bl', x0: -73, y0: -48, isHero: false }, // back-left pixel
    { id: 'br', x0: 6, y0: -48, isHero: false },   // back-right pixel
    { id: 'fl', x0: -73, y0: 6, isHero: true },    // front-left hero Dual-Pixel!
    { id: 'fr', x0: 6, y0: 6, isHero: true },      // front-right hero Dual-Pixel!
  ];

  for (const px of pixelCenters) {
    // Left half Photodiode PD-A (width 30, depth 41)
    addSlab(`pd.${px.id}.left`, { x: px.x0, y: px.y0, w: 30, d: 41, r: 1.5 }, WELL_Z, 11.0, {
      steps: 3,
      bevel: 0.35,
      tone: 'hi',
      lit: px.id === 'fl',
      inner: D([at([px.x0 + 15, px.y0 + 20.5, WELL_Z + 11.0])], { size: 0.5, tone: 'hi' }),
    });
    // Central micro-isolation septum splitting PD-A and PD-B (width 4, depth 41)
    addSlab(`pd.${px.id}.septum`, { x: px.x0 + 31.5, y: px.y0, w: 4, d: 41, r: 0.6 }, WELL_Z, 13.5, {
      steps: 2,
      bevel: 0.2,
      tone: 'mid',
    });
    // Right half Photodiode PD-B (width 30, depth 41)
    addSlab(`pd.${px.id}.right`, { x: px.x0 + 37, y: px.y0, w: 30, d: 41, r: 1.5 }, WELL_Z, 11.0, {
      steps: 3,
      bevel: 0.35,
      tone: 'hi',
      lit: px.id === 'fr',
      inner: D([at([px.x0 + 52, px.y0 + 20.5, WELL_Z + 11.0])], { size: 0.5, tone: 'hi' }),
    });
    // Twin transfer gate electrodes on top of PD-A & PD-B
    addSlab(`tg.${px.id}.a`, { x: px.x0 + 10, y: px.y0 + 3, w: 10, d: 5, r: 0.6 }, WELL_Z + 11.0, 2.0, { steps: 2, bevel: 0.15, tone: 'mid' });
    addSlab(`tg.${px.id}.b`, { x: px.x0 + 47, y: px.y0 + 3, w: 10, d: 5, r: 0.6 }, WELL_Z + 11.0, 2.0, { steps: 2, bevel: 0.15, tone: 'mid' });
  }

  // --- 4. ELEVATED OPTICAL GANTRY POSTS, COLOR FILTER FRAMES & ON-CHIP MICROLENSES (22 parts, front layer!) ---
  // 4 corner micro-spacer columns supporting the elevated CFA + Microlens deck (z = 42..68)
  const postZ = WELL_Z + WALL_H; // 42
  const postH = 26;
  const deckZ = postZ + postH; // 68
  const postCoords = [
    [-79, -53], [79, -53], [-79, -1], [79, -1],
  ];
  postCoords.forEach(([x, y], idx) => {
    addCyl(`spacer.post.${idx}`, x, y, 2.8, postZ, postH, { steps: 18, tone: 'mid', layer: 'front' });
  });
  // Two front-edge support stanchions rising cleanly from carrier edge (x = ±86, y = 44)
  for (const [idx, sx] of [-88, 88].entries()) {
    addSlab(`gantry.foot.${idx}`, { x: sx - 5, y: 38, w: 10, d: 14, r: 1.4 }, 10, 58, { steps: 3, bevel: 0.3, tone: 'mid', layer: 'front' });
  }

  // Back row CFA filter plates + full domes (z = 68..86)
  for (const [idx, cx] of [-39.5, 39.5].entries()) {
    const cfaPlan = { x: cx - 35, y: -52, w: 70, d: 49, r: 2.0 };
    addSlab(`cfa.back.${idx}`, cfaPlan, deckZ, 4.5, {
      steps: 4,
      bevel: 0.3,
      tone: 'mid',
      layer: 'front',
      inner: L(k.planOutline(k.insetPlan(cfaPlan, 4), deckZ + 4.5, P), { tone: 'lo' }),
    });
    addDome(`microlens.back.${idx}`, cx, -27.5, deckZ + 4.5, 22, 13.5, { tone: 'hi', layer: 'front' });
  }

  // Front row CFA bridge rail + dual-pixel hero microlens domes (spanning above PD-A & PD-B!)
  addSlab('cfa.bridge.front', { x: -93, y: 40, w: 186, d: 10, r: 1.4 }, deckZ, 4.5, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    layer: 'front',
    inner: D([at([-88, 45, deckZ + 4.5]), at([0, 45, deckZ + 4.5]), at([88, 45, deckZ + 4.5])], { size: 0.45, tone: 'hi' }),
  });

  // Left & Right front hero microlens bridge frames seated spanning mid-pillars to front bridge
  for (const [idx, cx] of [-39.5, 39.5].entries()) {
    addSlab(`cfa.front.frame.${idx}`, { x: cx - 35, y: -3, w: 70, d: 43, r: 2.0 }, deckZ, 4.5, {
      steps: 4,
      bevel: 0.3,
      tone: 'mid',
      layer: 'front',
      inner: L(k.planOutline(k.insetPlan({ x: cx - 35, y: -3, w: 70, d: 43, r: 2.0 }, 4), deckZ + 4.5, P), { tone: 'lo' }),
    });
    addDome(`microlens.front.${idx}`, cx, 18.5, deckZ + 4.5, 20.5, 13.5, {
      tone: 'hi',
      lit: idx === 0,
      layer: 'front',
    });
  }

  // Corner micrometer probe turret on rear-right corner of baseplate (adds instrument scale)
  addSlab('probe.base', { x: 104, y: -88, w: 22, d: 22, r: 2.0 }, 0, 8, { steps: 3, bevel: 0.4, tone: 'mid' });
  addCyl('probe.stem', 115, -77, 4.0, 8, 12, { tone: 'mid', crease: 'none' });
  addCyl('probe.dial', 115, -77, 6.2, 20, 6.5, {
    tone: 'hi',
    extraSvg: L(k.knurl(115, -77, 6.2, 20, 26.5, 24, P), { tone: 'lo' }) + D([at([115, -77, 26.5])], { size: 0.5, tone: 'hi' }),
  });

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
  const label = 'Hero isometric Dual-Pixel CMOS AF split-photodiode cutaway with on-chip microlenses, DTI walls, and left/right sub-pupil light cones';
  const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label, body: allBody });
  const backSvg = k.figureSvg({ width: WIDTH, height: HEIGHT, label, body: backBody });
  const frontSvg = `<svg xmlns="http://www.w3.org/2000/svg" class="iso-svg ptp-iso-layer" viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true">${frontBody}</svg>`;

  return {
    svg,
    backSvg,
    frontSvg,
    view: { w: WIDTH, h: HEIGHT },
    camera: glCamera(P),
    parts,
    liveRefs: {
      leftPd: '[data-part="pd.fl.left"]',
      rightPd: '[data-part="pd.fl.right"]',
    },
    glLayers: [
      {
        canvasRef: '[data-lab-canvas][data-iso-gl="true"]',
        labId: 'ch3.pdaf-cdaf',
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
  console.log(`[fig32-pdaf] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig32-pdaf${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 3.2 · Dual-Pixel CMOS AF Cross-Section',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 3.2',
        title: 'DUAL-PIXEL PDAF WAFER CUTAWAY',
        hint: 'SPLIT PHOTODIODE & MICROLENS',
        readout: `${result.parts} PARTS`,
        caption: 'Dual-Pixel CMOS AF pixel cutaway with split PD-A/PD-B wells, DTI isolation, and on-chip microlenses.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig32-pdaf] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
