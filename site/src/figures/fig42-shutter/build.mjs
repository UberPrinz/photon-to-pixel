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

// World layout: Vertical-Travel Dual-Curtain Focal-Plane Shutter Assembly (Hero >= 80 parts)
// Shows the cast aluminum optical frame, 36x24mm CMOS sensor recessed below by z_shutter,
// twin vertical guide rails, 5-blade Front Curtain & 5-blade Rear Curtain forming a travelling slit,
// twin electromagnetic release solenoids, rocker linkage arms, rebound bumpers, and X-Sync microswitch.
const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -144, y: -106, w: 288, d: 212, r: 10 };

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-124, -92, 68],
    [124, 92, 68],
  ],
  WIDTH,
  HEIGHT,
  { pad: 24, azimuth: 40, elevation: 33 },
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

  const addSlab = (
    name,
    plan,
    z,
    h,
    { steps = 5, bevel = 0.4, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {},
  ) => {
    const shape = R.solid(A.box([plan.x, plan.y, z], [plan.x + plan.w, plan.y + plan.d, z + h], { name }));
    const svg = S(k.slabOf(plan, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  const addCyl = (
    name,
    cx,
    cy,
    r,
    z,
    h,
    { steps = 28, bevel = 0, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {},
  ) => {
    const F = G.frameAlong([cx, cy, z], [0, 0, 1]);
    const shape = R.solid(A.solid(F, [[0, r], [h, r]], { name }));
    const svg = S(k.cylinder(cx, cy, r, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. PRECISION BENCH BASEPLATE & METRICS (12 parts) ---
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
    bevel: 1.5,
    tone: 'lo',
    inner: plateGroove + screwRings + screwDots,
  });

  // Front slit-width & transit-time vernier ruler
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

  // Engraved mechanical shutter spec nameplate
  const nameplate = { x: -130, y: PLATE.y + 10, w: 52, d: 15, r: 1.5 };
  const npLines = [3.8, 7.5, 11.2]
    .map((dy, i) =>
      L(
        k.lineOnTop(
          [nameplate.x + 5, nameplate.y + dy],
          [nameplate.x + (i === 0 ? 42 : i === 1 ? 31 : 23), nameplate.y + dy],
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

  // Reference spirit level puck on rear-left corner
  addCyl('base.spirit', -122, -62, 6.2, 0, 3.6, {
    tone: 'mid',
    inner: L(k.ring(-122, -62, 3.8, 3.6, P, 24), { tone: 'lo' }) + D([at([-122, -62, 3.6])], { size: 0.55, tone: 'hi' }),
  });

  // --- 2. RECESSED FULL-FRAME 36x24 MM CMOS SENSOR CHAMBER (20 parts) ---
  // Shows the physical z_shutter separation between silicon surface (z = 11) and mechanical curtain tracks (z = 24..34)
  const chamber = { x: -94, y: -74, w: 188, d: 148, r: 4.5 };
  addSlab('chassis.floor', chamber, 0, 5.0, {
    steps: 5,
    bevel: 0.5,
    tone: 'lo',
    inner: D(k.corners(chamber, 7).map(([x, y]) => at([x, y, 5.0])), { size: 0.45, tone: 'hi' }),
  });

  const carrier = { x: -72, y: -52, w: 144, d: 104, r: 3.0 };
  addSlab('sensor.carrier', carrier, 5.0, 4.0, {
    steps: 4,
    bevel: 0.35,
    tone: 'mid',
  });

  // 8 ceramic sensor readout pins on left & right of carrier (z = 5..7.5)
  for (let i = 0; i < 4; i++) {
    const py = -36 + i * 24;
    addSlab(`sensor.pin.l.${i}`, { x: -82, y: py - 2.4, w: 10, d: 4.8, r: 0.5 }, 5.0, 2.5, { steps: 2, bevel: 0.15, tone: 'hi' });
    addSlab(`sensor.pin.r.${i}`, { x: 72, y: py - 2.4, w: 10, d: 4.8, r: 0.5 }, 5.0, 2.5, { steps: 2, bevel: 0.15, tone: 'hi' });
  }

  // Active 36x24mm silicon die (scaled 3:1 -> 108 x 72 world units, z = 9..11.5)
  const die = { x: -54, y: -36, w: 108, d: 72, r: 1.5 };
  addSlab('sensor.die', die, 9.0, 2.5, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
    inner:
      L(k.planOutline(k.insetPlan(die, 3.5), 11.5, P), { tone: 'lo' }) +
      D(k.corners(die, 6).map(([x, y]) => at([x, y, 11.5])), { size: 0.45, tone: 'mid' }),
  });

  // 4 optical filter bezel bars framing the die perimeter (IR-cut / cover glass holder, z = 9..13)
  addSlab('sensor.bezel.n', { x: -58, y: -41, w: 116, d: 4.5, r: 0.6 }, 9.0, 4.0, { steps: 2, bevel: 0.2, tone: 'mid' });
  addSlab('sensor.bezel.s', { x: -58, y: 36.5, w: 116, d: 4.5, r: 0.6 }, 9.0, 4.0, { steps: 2, bevel: 0.2, tone: 'mid' });
  addSlab('sensor.bezel.w', { x: -58, y: -36, w: 3.5, d: 72, r: 0.5 }, 9.0, 4.0, { steps: 2, bevel: 0.2, tone: 'mid' });
  addSlab('sensor.bezel.e', { x: 54.5, y: -36, w: 3.5, d: 72, r: 0.5 }, 9.0, 4.0, { steps: 2, bevel: 0.2, tone: 'mid' });

  // 4 machined standoff columns defining the physical z_shutter clearance (z = 5..24)
  const STANDOFF_Z = 5.0;
  const STANDOFF_H = 19.0;
  const FRAME_Z = STANDOFF_Z + STANDOFF_H; // 24.0
  const standoffCoords = [
    [-84, -64],
    [84, -64],
    [-84, 64],
    [84, 64],
  ];
  standoffCoords.forEach(([sx, sy], idx) => {
    addCyl(`chassis.standoff.${idx}`, sx, sy, 4.6, STANDOFF_Z, STANDOFF_H, {
      tone: 'mid',
      inner: L(k.sideArc(sx, sy, 4.6, STANDOFF_Z + 9.5, P, 18), { tone: 'faint' }),
    });
  });

  // --- 3. CAST ALUMINUM SHUTTER GATE FRAME, GUIDE RAILS & BUMPERS (22 parts) ---
  // Four-member structural gate frame seated at z = 24..31 around the 108x72 mm optical aperture
  const FRAME_H = 7.0;
  addSlab('frame.back', { x: -92, y: -72, w: 184, d: 28, r: 2.0 }, FRAME_Z, FRAME_H, {
    steps: 4,
    bevel: 0.35,
    tone: 'mid',
    inner: D([at([-78, -58, FRAME_Z + FRAME_H]), at([0, -58, FRAME_Z + FRAME_H]), at([78, -58, FRAME_Z + FRAME_H])], {
      size: 0.5,
      tone: 'hi',
    }),
  });
  addSlab('frame.front', { x: -92, y: 44, w: 184, d: 28, r: 2.0 }, FRAME_Z, FRAME_H, {
    steps: 4,
    bevel: 0.35,
    tone: 'mid',
    inner: D([at([-78, 58, FRAME_Z + FRAME_H]), at([0, 58, FRAME_Z + FRAME_H]), at([78, 58, FRAME_Z + FRAME_H])], {
      size: 0.5,
      tone: 'hi',
    }),
  });
  addSlab('frame.left', { x: -92, y: -44, w: 32, d: 88, r: 1.5 }, FRAME_Z, FRAME_H, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    inner: L(k.sideSeam({ x: -92, y: -44, w: 32, d: 88, r: 1.5 }, FRAME_Z + 3.5, P, 3), { tone: 'faint' }),
  });
  addSlab('frame.right', { x: 60, y: -44, w: 32, d: 88, r: 1.5 }, FRAME_Z, FRAME_H, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    inner: L(k.sideSeam({ x: 60, y: -44, w: 32, d: 88, r: 1.5 }, FRAME_Z + 3.5, P, 3), { tone: 'faint' }),
  });

  // 4 precision linear guide rails on top of left/right frame cheeks
  // Inner rails (top z = 34.2) carry Rear Curtain; Outer rails (top z = 37.0) carry Front Curtain cleanly above!
  const RAIL_Z = FRAME_Z + FRAME_H; // 31.0
  addSlab('rail.left.outer', { x: -86, y: -64, w: 6.0, d: 128, r: 0.8 }, RAIL_Z, 6.0, { steps: 2, bevel: 0.2, tone: 'hi' });
  addSlab('rail.left.inner', { x: -73, y: -64, w: 6.0, d: 128, r: 0.8 }, RAIL_Z, 3.2, { steps: 2, bevel: 0.2, tone: 'hi' });
  addSlab('rail.right.inner', { x: 67, y: -64, w: 6.0, d: 128, r: 0.8 }, RAIL_Z, 3.2, { steps: 2, bevel: 0.2, tone: 'hi' });
  addSlab('rail.right.outer', { x: 80, y: -64, w: 6.0, d: 128, r: 0.8 }, RAIL_Z, 6.0, { steps: 2, bevel: 0.2, tone: 'hi' });

  // 4 guide-rail end stops seated flush atop outer rails (z = 37.0..40.5)
  const stopPositions = [
    [-87, -66, 8, 6],
    [-87, 60, 8, 6],
    [79, -66, 8, 6],
    [79, 60, 8, 6],
  ];
  stopPositions.forEach(([x, y, w, d], idx) => {
    addSlab(`rail.stop.${idx}`, { x, y, w, d, r: 0.8 }, RAIL_Z + 6.0, 3.5, {
      steps: 2,
      bevel: 0.2,
      tone: 'mid',
      inner: D([at([x + w * 0.5, y + d * 0.5, RAIL_Z + 9.5])], { size: 0.4, tone: 'hi' }),
    });
  });

  // 4 elastomeric curtain rebound shock bumpers along back & front aperture edges (z = 31..35.5)
  const bumperCoords = [
    [-46, -54],
    [32, -54],
    [-46, 48],
    [32, 48],
  ];
  bumperCoords.forEach(([bx, by], idx) => {
    addSlab(`bumper.pad.${idx}`, { x: bx, y: by, w: 14, d: 6, r: 1.4 }, RAIL_Z, 4.5, {
      steps: 3,
      bevel: 0.25,
      tone: 'lo',
    });
  });

  // 4 structural mounting collar bosses at frame corners (z = 31..35)
  const bossCoords = [
    [-88, -68],
    [88, -68],
    [-88, 68],
    [88, 68],
  ];
  bossCoords.forEach(([bx, by], idx) => {
    addCyl(`frame.boss.${idx}`, bx, by, 3.0, RAIL_Z, 4.0, {
      tone: 'mid',
      inner: D([at([bx, by, RAIL_Z + 4.0])], { size: 0.45, tone: 'hi' }),
    });
  });

  // 2 slit calibration index bars across outer frame edges
  addSlab('gate.scale.left', { x: -64, y: -38, w: 3.0, d: 76, r: 0.5 }, RAIL_Z, 1.8, { steps: 2, bevel: 0.1, tone: 'lo' });
  addSlab('gate.scale.right', { x: 61, y: -38, w: 3.0, d: 76, r: 0.5 }, RAIL_Z, 1.8, { steps: 2, bevel: 0.1, tone: 'lo' });

  // --- 4. DUAL CARBON-FIBER CURTAIN BLADE SETS (24 parts) ---
  // Rear curtain (2nd curtain) rides flush on inner rails (z = 34.2) on the -Y side (y = -42..-10), chasing behind the slit!
  // Front curtain (1st curtain) rides flush on outer rails (z = 37.0) on the +Y side (y = +10..+42), leading the slit!
  // Clear 20-unit optical slit in center (y = -10..+10) reveals the silicon sensor die below!
  const REAR_Z = RAIL_Z + 3.2; // 34.2
  const FRONT_Z = RAIL_Z + 6.0; // 37.0

  // 5 rear curtain carbon-fiber blades + 2 end carriage sliders seated on inner rails + 5 drive pins on top of slider = 12 parts
  for (let i = 0; i < 5; i++) {
    const by = -42 + i * 6.4;
    addSlab(`curtain.rear.blade.${i}`, { x: -63, y: by, w: 126, d: 5.4, r: 0.5 }, REAR_Z, 1.5, {
      steps: 2,
      bevel: 0.15,
      tone: i === 4 ? 'hi' : 'mid',
      inner:
        i === 4
          ? D([at([-52, by + 2.7, REAR_Z + 1.5]), at([52, by + 2.7, REAR_Z + 1.5])], { size: 0.42, tone: 'hi' })
          : '',
    });
  }
  addSlab('curtain.rear.slider.l', { x: -76, y: -42, w: 13, d: 31, r: 1.0 }, REAR_Z, 2.0, {
    steps: 2,
    bevel: 0.2,
    tone: 'mid',
  });
  addSlab('curtain.rear.slider.r', { x: 63, y: -42, w: 13, d: 31, r: 1.0 }, REAR_Z, 2.0, {
    steps: 2,
    bevel: 0.2,
    tone: 'mid',
    inner: D([at([69.5, -36, REAR_Z + 2.0]), at([69.5, -17, REAR_Z + 2.0])], { size: 0.42, tone: 'hi' }),
  });
  for (let i = 0; i < 5; i++) {
    const py = -39.3 + i * 6.4;
    addCyl(`curtain.rear.rivet.${i}`, -69.5, py, 1.3, REAR_Z + 2.0, 1.4, { steps: 14, tone: 'hi', crease: 'none' });
  }

  // 5 front curtain carbon-fiber blades (leading slit blade lit!) + 2 sliders seated on outer rails + 5 drive pins on top = 12 parts
  for (let i = 0; i < 5; i++) {
    const by = 10 + i * 6.4;
    addSlab(`curtain.front.blade.${i}`, { x: -75, y: by, w: 150, d: 5.4, r: 0.5 }, FRONT_Z, 1.6, {
      steps: 2,
      bevel: 0.15,
      tone: 'hi',
      lit: i === 0,
      inner:
        i === 0
          ? D([at([-52, by + 2.7, FRONT_Z + 1.6]), at([52, by + 2.7, FRONT_Z + 1.6])], { size: 0.45, tone: 'hi' })
          : '',
    });
  }
  addSlab('curtain.front.slider.l', { x: -88, y: 10, w: 13, d: 31, r: 1.0 }, FRONT_Z, 2.0, {
    steps: 2,
    bevel: 0.2,
    tone: 'hi',
    inner: D([at([-81.5, 16, FRONT_Z + 2.0]), at([-81.5, 35, FRONT_Z + 2.0])], { size: 0.42, tone: 'hi' }),
  });
  addSlab('curtain.front.slider.r', { x: 75, y: 10, w: 13, d: 31, r: 1.0 }, FRONT_Z, 2.0, {
    steps: 2,
    bevel: 0.2,
    tone: 'hi',
  });
  for (let i = 0; i < 5; i++) {
    const py = 12.7 + i * 6.4;
    addCyl(`curtain.front.rivet.${i}`, 81.5, py, 1.3, FRONT_Z + 2.0, 1.4, { steps: 14, tone: 'hi', crease: 'none' });
  }

  // --- 5. TWIN ELECTROMAGNETIC SOLENOID ACTUATORS, LINKAGE & X-SYNC SWITCH (22 parts) ---
  // Left Actuator Tower (drives Front Curtain): seated cleanly at x = -126..-98, y = -28..+28 on base.plate
  addSlab('act.left.pedestal', { x: -128, y: -32, w: 28, d: 64, r: 2.5 }, 0, 12, {
    steps: 4,
    bevel: 0.4,
    tone: 'mid',
    inner: D([at([-123, -27, 12]), at([-105, -27, 12]), at([-123, 27, 12]), at([-105, 27, 12])], { size: 0.42, tone: 'hi' }),
  });
  addCyl('act.left.coil', -114, -10, 9.5, 12, 22, {
    tone: 'hi',
    inner:
      L(k.sideArc(-114, -10, 9.5, 17, P, 24), { tone: 'faint' }) +
      L(k.sideArc(-114, -10, 9.5, 23, P, 24), { tone: 'faint' }) +
      L(k.sideArc(-114, -10, 9.5, 29, P, 24), { tone: 'faint' }),
  });
  addCyl('act.left.cap', -114, -10, 10.6, 34, 3.0, { tone: 'mid' });
  addCyl('act.left.plunger', -114, -10, 4.2, 37, 7.5, { tone: 'hi' });
  addCyl('act.left.pivot', -114, 16, 5.2, 12, 24, {
    tone: 'mid',
    inner: L(k.sideArc(-114, 16, 5.2, 24, P, 18), { tone: 'faint' }),
  });
  addSlab('act.left.arm', { x: -119, y: 12, w: 30, d: 8, r: 1.5 }, 36, 3.6, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
    inner: D([at([-114, 16, 39.6]), at([-94, 16, 39.6])], { size: 0.45, tone: 'mid' }),
  });
  addCyl('act.left.pin', -94, 16, 2.2, 39.6, 3.0, { tone: 'hi', crease: 'none' });

  // Right Actuator Tower (drives Rear Curtain): seated cleanly at x = +100..+128, y = -32..+32 on base.plate
  addSlab('act.right.pedestal', { x: 100, y: -32, w: 28, d: 64, r: 2.5 }, 0, 12, {
    steps: 4,
    bevel: 0.4,
    tone: 'mid',
    inner: D([at([105, -27, 12]), at([123, -27, 12]), at([105, 27, 12]), at([123, 27, 12])], { size: 0.42, tone: 'hi' }),
  });
  addCyl('act.right.coil', 114, -10, 9.5, 12, 22, {
    tone: 'hi',
    inner:
      L(k.sideArc(114, -10, 9.5, 17, P, 24), { tone: 'faint' }) +
      L(k.sideArc(114, -10, 9.5, 23, P, 24), { tone: 'faint' }) +
      L(k.sideArc(114, -10, 9.5, 29, P, 24), { tone: 'faint' }),
  });
  addCyl('act.right.cap', 114, -10, 10.6, 34, 3.0, { tone: 'mid' });
  addCyl('act.right.plunger', 114, -10, 4.2, 37, 7.5, { tone: 'hi' });
  addCyl('act.right.pivot', 114, 16, 5.2, 12, 21, {
    tone: 'mid',
    inner: L(k.sideArc(114, 16, 5.2, 22, P, 18), { tone: 'faint' }),
  });
  addSlab('act.right.arm', { x: 89, y: 12, w: 30, d: 8, r: 1.5 }, 33, 3.6, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
    inner: D([at([114, 16, 36.6]), at([94, 16, 36.6])], { size: 0.45, tone: 'mid' }),
  });
  addCyl('act.right.pin', 94, 16, 2.2, 36.6, 3.0, { tone: 'hi', crease: 'none' });

  // X-Sync Flash Trigger Microswitch Assembly on front-right deck (x = 102..132, y = 44..72)
  addSlab('xsync.housing', { x: 102, y: 44, w: 28, d: 24, r: 2.0 }, 0, 14, {
    steps: 3,
    bevel: 0.35,
    tone: 'mid',
    inner: L(k.planOutline(k.insetPlan({ x: 102, y: 44, w: 28, d: 24, r: 2.0 }, 3.5), 14, P), { tone: 'lo' }),
  });
  addSlab('xsync.lever', { x: 96, y: 52, w: 12, d: 5, r: 0.8 }, 14, 3.2, { steps: 2, bevel: 0.15, tone: 'hi' });
  addCyl('xsync.contact', 116, 56, 3.6, 14, 5.2, { tone: 'hi' });
  addSlab('xsync.term.a', { x: 130, y: 48, w: 7, d: 4.5, r: 0.5 }, 0, 4.0, { steps: 2, bevel: 0.15, tone: 'hi' });
  addSlab('xsync.term.b', { x: 130, y: 59, w: 7, d: 4.5, r: 0.5 }, 0, 4.0, { steps: 2, bevel: 0.15, tone: 'hi' });

  // Spring-Tension Micrometer Dial on rear-right corner (x = 114, y = -76)
  addSlab('dial.base', { x: 102, y: -88, w: 24, d: 24, r: 2.2 }, 0, 8, { steps: 3, bevel: 0.35, tone: 'mid' });
  addCyl('dial.stem', 114, -76, 4.4, 8, 12, { tone: 'mid', crease: 'none' });
  addCyl('dial.knob', 114, -76, 7.2, 20, 7.0, {
    tone: 'hi',
    extraSvg:
      L(k.knurl(114, -76, 7.2, 20, 27.0, 28, P), { tone: 'lo' }) +
      D([at([114, -76, 27.0])], { size: 0.5, tone: 'hi' }),
  });

  A.settle(R, P);
  const sorted = R.items.slice().sort((a, b) => a.key - b.key);

  const halo = `<path class="iso-halo" d="${k.haloOf(PLATE, FLOOR_Z, PLATE_H, P)}" aria-hidden="true"/>`;
  const body = [halo, ...sorted.map((item) => `<g data-part="${item.name}">${item.svg}</g>`)].join('');

  return { R, body, parts: R.solids.length };
}

export async function build() {
  const { R, body, parts } = buildGeometry();
  const label = 'Hero isometric vertical-travel dual-curtain focal-plane shutter assembly with 36x24mm CMOS sensor recess, twin guide rails, 5-blade front and rear carbon curtains, electromagnetic solenoids, and X-Sync microswitch';
  const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label, body });

  return {
    svg,
    view: { w: WIDTH, h: HEIGHT },
    camera: glCamera(P),
    projection: {
      origin: P.origin,
      scale: P.scale,
      azimuth: 40,
      elevation: 33,
    },
    parts,
    liveRefs: {
      frontCurtain: '[data-part^="curtain.front."]',
      rearCurtain: '[data-part^="curtain.rear."]',
      xsyncContact: '[data-part="xsync.contact"]',
    },
    glLayers: [],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig42-shutter] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig42-shutter${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 4.2 · Dual-Curtain Focal-Plane Shutter Assembly',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 4.2',
        title: 'FOCAL-PLANE DUAL-CURTAIN SHUTTER',
        hint: 'FRONT & REAR CARBON BLADES · X-SYNC',
        readout: `${result.parts} PARTS`,
        caption: 'Vertical-travel dual-curtain focal-plane shutter over recessed 36x24mm CMOS sensor, showing z_shutter clearance, guide rails, electromagnetic solenoids, and X-Sync microswitch.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig42-shutter] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
