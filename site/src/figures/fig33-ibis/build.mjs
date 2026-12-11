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

// World layout: 5-Axis Magnetic Floating IBIS Sensor Stage (Hero >= 80 parts)
// Ceramic ball bearings support floating magnesium carrier + full-frame 36x24mm CMOS die + VCM coils + MEMS gyro
const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -146, y: -108, w: 292, d: 216, r: 10 };

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-125, -92, 56],
    [125, 92, 56],
  ],
  WIDTH,
  HEIGHT,
  { pad: 24, azimuth: 42, elevation: 34 },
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

  const addSlab = (name, plan, z, h, { steps = 5, bevel = 0.45, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {}) => {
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

  const addBall = (name, cx, cy, cz, r, { tone = 'hi', lit = false } = {}) => {
    const shape = R.solid(A.ball([cx, cy, cz], r, { name }));
    const svg = S(G.sphereOf([cx, cy, cz], r, P), { tone, crease: 'none', lit });
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. MAGNESIUM CHASSIS BASEPLATE & METROLOGY (11 parts) ---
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

  // Front X/Y micron travel ruler strip
  const ruler = { x: -108, y: PLATE.y + PLATE.d - 16, w: 216, d: 8, r: 1.2 };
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

  // Rear spec plate (cleanly centered between rear VCM yokes & corner bosses)
  const nameplate = { x: -24, y: PLATE.y + 5, w: 48, d: 13, r: 1.5 };
  const npLines = [3.4, 6.5, 9.6]
    .map((dy, i) => L(k.lineOnTop([nameplate.x + 5, nameplate.y + dy], [nameplate.x + (i === 0 ? 38 : i === 1 ? 28 : 20), nameplate.y + dy], 0.9, P), { tone: i === 0 ? 'mid' : 'lo', free: true }))
    .join('');
  addSlab('base.nameplate', nameplate, 0, 0.9, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner: npLines + D([at([nameplate.x + 2.5, nameplate.y + 6.5, 0.9]), at([nameplate.x + nameplate.w - 2.5, nameplate.y + 6.5, 0.9])], { size: 0.4, tone: 'mid' }),
  });

  // --- 2. STATIONARY STATOR MAGNET YOKES, VOICE COILS & HALL SENSORS (38 parts) ---
  // Outer rigid magnesium stator rails framing the floating stage (4 corner bosses + 4 magnetic yoke blocks)
  const cornerBosses = [[-116, -74], [116, -74], [-116, 66], [116, 66]];
  cornerBosses.forEach(([bx, by], idx) => {
    addSlab(`stator.boss.${idx}`, { x: bx - 12, y: by - 11, w: 24, d: 22, r: 2.5 }, 0, 14, { steps: 3, bevel: 0.45, tone: 'mid' });
    addCyl(`stator.bolt.${idx}`, bx, by, 4.2, 14, 3.0, {
      steps: 20,
      tone: 'hi',
      inner: D([at([bx, by, 17.0])], { size: 0.5, tone: 'hi' }),
    });
  });

  // Left X-axis VCM stator yoke + twin neodymium magnets + voice coil bobbin (9 parts)
  addSlab('vcm.left.yoke', { x: -124, y: -44, w: 24, d: 80, r: 2.0 }, 0, 11, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('vcm.left.mag.n', { x: -120, y: -38, w: 16, d: 28, r: 1.4 }, 11, 7, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('vcm.left.mag.s', { x: -120, y: 2, w: 16, d: 28, r: 1.4 }, 11, 7, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('vcm.left.coil', { x: -118, y: -10, w: 12, d: 12, r: 1.5 }, 11, 8.5, { steps: 3, bevel: 0.3, tone: 'mid' });
  addCyl('vcm.left.hall', -112, -4, 2.8, 19.5, 2.5, { steps: 18, tone: 'hi' });

  // Right X/Roll VCM stator yoke + twin magnets + Hall sensor (5 parts)
  addSlab('vcm.right.yoke', { x: 100, y: -44, w: 24, d: 80, r: 2.0 }, 0, 11, { steps: 3, bevel: 0.4, tone: 'mid' });
  addSlab('vcm.right.mag.n', { x: 104, y: -38, w: 16, d: 28, r: 1.4 }, 11, 7, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('vcm.right.mag.s', { x: 104, y: 2, w: 16, d: 28, r: 1.4 }, 11, 7, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('vcm.right.coil', { x: 106, y: -10, w: 12, d: 12, r: 1.5 }, 11, 8.5, { steps: 3, bevel: 0.3, tone: 'mid' });
  addCyl('vcm.right.hall', 112, -4, 2.8, 19.5, 2.5, { steps: 18, tone: 'hi' });

  // Rear Y-axis dual VCM stator yokes + coils + magnets (10 parts)
  for (const [idx, vx] of [-44, 44].entries()) {
    addSlab(`vcm.back.yoke.${idx}`, { x: vx - 24, y: -88, w: 48, d: 20, r: 1.8 }, 0, 11, { steps: 3, bevel: 0.4, tone: 'mid' });
    addSlab(`vcm.back.mag.${idx}`, { x: vx - 18, y: -84, w: 36, d: 12, r: 1.2 }, 11, 6.5, { steps: 3, bevel: 0.3, tone: 'hi' });
    addCyl(`vcm.back.post.${idx}`, vx, -78, 3.0, 17.5, 3.0, { steps: 18, tone: 'mid' });
  }

  // Front Y/Roll dual VCM stator yokes + magnets + micrometer bumpers (10 parts)
  for (const [idx, vx] of [-44, 44].entries()) {
    addSlab(`vcm.front.yoke.${idx}`, { x: vx - 24, y: 58, w: 48, d: 20, r: 1.8 }, 0, 11, { steps: 3, bevel: 0.4, tone: 'mid' });
    addSlab(`vcm.front.mag.${idx}`, { x: vx - 18, y: 62, w: 36, d: 12, r: 1.2 }, 11, 6.5, { steps: 3, bevel: 0.3, tone: 'hi' });
    addCyl(`vcm.front.hall.${idx}`, vx, 68, 2.8, 17.5, 2.5, { steps: 18, tone: 'hi' });
  }

  // --- 3. THREE CERAMIC ROLLING-BALL GUIDE BEARINGS (6 parts, exact tangent stack!) ---
  // Raceway pad z = 0..4, ball r = 5.5 centered at cz = 9.5 -> bottom z = 4.0 (flush on pad), top z = 15.0 (flush under stage!)
  const BALL_R = 5.5;
  const PAD_H = 4.0;
  const BALL_CZ = PAD_H + BALL_R; // 9.5
  const STAGE_Z = PAD_H + 2 * BALL_R; // 15.0
  const ballCoords = [
    [-68, -42],
    [68, -42],
    [0, 38],
  ];
  ballCoords.forEach(([bx, by], idx) => {
    addCyl(`bearing.pad.${idx}`, bx, by, 10.5, 0, PAD_H, {
      steps: 28,
      tone: 'mid',
      inner: L(k.ring(bx, by, 7.2, PAD_H, P, 24), { tone: 'lo' }),
    });
    addBall(`bearing.ball.${idx}`, bx, by, BALL_CZ, BALL_R, { tone: 'hi' });
  });

  // --- 4. FLOATING 5-AXIS MAGNESIUM SENSOR CARRIER & FULL-FRAME CMOS DIE (38+ parts, all prefixed "stage.") ---
  const carrier = { x: -86, y: -56, w: 172, d: 108, r: 5.0 };
  addSlab('stage.carrier', carrier, STAGE_Z, 7.5, {
    steps: 6,
    bevel: 0.7,
    tone: 'mid',
    inner:
      L(k.planOutline(k.insetPlan(carrier, 4.5), STAGE_Z + 7.5, P), { tone: 'lo' }) +
      D(k.corners(carrier, 7).map(([x, y]) => at([x, y, STAGE_Z + 7.5])), { size: 0.5, tone: 'hi' }),
  });

  // 4 floating voice-coil arm tabs extending slightly toward the 4 stator magnets (zero collision with stators!)
  addSlab('stage.arm.l', { x: -96, y: -16, w: 10, d: 24, r: 1.4 }, STAGE_Z + 1.5, 5.0, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('stage.arm.r', { x: 86, y: -16, w: 10, d: 24, r: 1.4 }, STAGE_Z + 1.5, 5.0, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('stage.arm.b', { x: -16, y: -64, w: 32, d: 8, r: 1.4 }, STAGE_Z + 1.5, 5.0, { steps: 3, bevel: 0.3, tone: 'hi' });
  addSlab('stage.arm.f', { x: -16, y: 52, w: 32, d: 8, r: 1.4 }, STAGE_Z + 1.5, 5.0, { steps: 3, bevel: 0.3, tone: 'hi' });

  // Sensor ceramic LCC package (seated on stage.carrier top at z = 22.5)
  const PCB_Z = STAGE_Z + 7.5; // 22.5
  const lcc = { x: -56, y: -38, w: 112, d: 72, r: 3.0 };
  addSlab('stage.sensor.lcc', lcc, PCB_Z, 6.5, {
    steps: 5,
    bevel: 0.5,
    tone: 'hi',
    inner: L(k.planOutline(k.insetPlan(lcc, 4), PCB_Z + 6.5, P), { tone: 'lo' }),
  });

  // 16 ceramic package perimeter gold bond pins (8 back, 8 front)
  for (let i = 0; i < 8; i++) {
    const px = -46 + i * 13.0;
    addSlab(`stage.pin.b.${i}`, { x: px - 2.2, y: -44, w: 4.4, d: 6, r: 0.5 }, PCB_Z, 2.8, { steps: 2, bevel: 0.15, tone: 'hi' });
    addSlab(`stage.pin.f.${i}`, { x: px - 2.2, y: 34, w: 4.4, d: 6, r: 0.5 }, PCB_Z, 2.8, { steps: 2, bevel: 0.15, tone: 'hi' });
  }

  // Hero lit Full-Frame 36x24 mm active CMOS silicon imaging die (exact 3:2 ratio: 84 x 56 world units!)
  const die = { x: -42, y: -30, w: 84, d: 56, r: 1.6 };
  addSlab('stage.sensor.die.lit', die, PCB_Z + 6.5, 2.6, {
    steps: 4,
    bevel: 0.3,
    tone: 'hi',
    lit: true,
    inner:
      L(k.planOutline(k.insetPlan(die, 4.5), PCB_Z + 9.1, P), { tone: 'lo' }) +
      D(k.corners(die, 3.2).map(([x, y]) => at([x, y, PCB_Z + 9.1])), { size: 0.45, tone: 'hi' }),
  });

  // 4 corner optical filter retainer clips on LCC corners
  for (const [idx, [cx, cy]] of [[-51, -33], [51, -33], [-51, 29], [51, 29]].entries()) {
    addCyl(`stage.clip.${idx}`, cx, cy, 2.4, PCB_Z + 6.5, 2.4, { steps: 16, tone: 'mid' });
  }

  // Left & Right onboard MEMS 3-axis Gyroscope + Accelerometer + ADC Driver IC packages (8 parts)
  addSlab('stage.mems.gyro', { x: -78, y: -26, w: 16, d: 20, r: 1.4 }, PCB_Z, 4.2, {
    steps: 3,
    bevel: 0.3,
    tone: 'hi',
    inner: D([at([-70, -16, PCB_Z + 4.2])], { size: 0.5, tone: 'hi' }),
  });
  addSlab('stage.mems.accel', { x: -78, y: 2, w: 16, d: 18, r: 1.4 }, PCB_Z, 3.8, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    inner: D([at([-70, 11, PCB_Z + 3.8])], { size: 0.45, tone: 'hi' }),
  });
  addSlab('stage.ic.driver', { x: 62, y: -24, w: 16, d: 24, r: 1.4 }, PCB_Z, 4.2, {
    steps: 3,
    bevel: 0.3,
    tone: 'hi',
    inner: D([at([70, -18, PCB_Z + 4.2]), at([70, -6, PCB_Z + 4.2])], { size: 0.45, tone: 'hi' }),
  });
  addSlab('stage.ic.fpc', { x: 62, y: 6, w: 16, d: 22, r: 1.4 }, PCB_Z, 3.4, {
    steps: 3,
    bevel: 0.25,
    tone: 'mid',
    inner: D([at([70, 12, PCB_Z + 3.4]), at([70, 22, PCB_Z + 3.4])], { size: 0.4, tone: 'hi' }),
  });

  // 4 miniature SMD decoupling capacitors flanking the MEMS gyro
  for (let i = 0; i < 4; i++) {
    addSlab(`stage.smd.${i}`, { x: -76 + (i % 2) * 8, y: 26 + Math.floor(i / 2) * 8, w: 5.5, d: 4.2, r: 0.5 }, PCB_Z, 2.2, {
      steps: 2,
      bevel: 0.15,
      tone: 'hi',
    });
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
    label: 'Hero isometric 5-axis magnetic floating IBIS sensor stage on ceramic ball bearings with voice coil actuators and full-frame CMOS die',
    body,
  });

  return {
    svg,
    view: { w: WIDTH, h: HEIGHT },
    parts,
    projection: P,
    liveRefs: {
      floatingStage: '[data-part^="stage."]',
    },
    glLayers: [],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig33-ibis] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig33-ibis${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 3.3 · 5-Axis Magnetic Floating IBIS Stage',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 3.3',
        title: '5-AXIS MAGNETIC IBIS STAGE',
        hint: 'CERAMIC BALLS · VCM · FULL-FRAME CMOS',
        readout: `${result.parts} PARTS`,
        caption: '5-axis magnetic floating IBIS sensor stage supported on three ceramic balls with VCM actuators and onboard MEMS gyro.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig33-ibis] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
