import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as k from '../../../../vendor/anatomy-kit/kit/iso-kit.mjs';
import * as G from '../../../../vendor/anatomy-kit/kit/lathe.mjs';
import * as A from '../../../../vendor/anatomy-kit/kit/audit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');

const WIDTH = 680;
const HEIGHT = 410;

const FOOT_H = 5;
const PLATE_H = 12;
const FLOOR_Z = -PLATE_H - FOOT_H; // -17
const PLATE = { x: -164, y: -74, w: 328, d: 148, r: 8 };

export const PROJECTION = k.fitProjection(
  [
    ...k.boxCorners(PLATE, FLOOR_Z, 0),
    [-144, -56, 86],
    [144, 56, 86],
  ],
  WIDTH,
  HEIGHT,
  { pad: 24, azimuth: 41, elevation: 31 },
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
    { steps = 5, bevel = 0.45, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {},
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
    { steps = 26, bevel = 0, tone = 'mid', crease = 'faint', lit = false, inner = '', extraSvg = '' } = {},
  ) => {
    const F = G.frameAlong([cx, cy, z], [0, 0, 1]);
    const shape = R.solid(A.solid(F, [[0, r], [h, r]], { name }));
    const svg = S(k.cylinder(cx, cy, r, z, h, P, steps, bevel), { tone, crease, lit, inner }) + extraSvg;
    R.put({ name, svg, shapes: [shape] });
  };

  // --- 1. METROLOGY BASEPLATE, FEET & DIVIDING BULKHEAD ---
  k.corners(PLATE, 20).forEach(([fx, fy], idx) => {
    addCyl(`foot.pad.${idx}`, fx, fy, 8.4, FLOOR_Z, 2.0, { tone: 'lo', crease: 'none' });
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

  // Front subpixel pitch scale strip (microns)
  const ruler = { x: -136, y: PLATE.y + PLATE.d - 16, w: 272, d: 8.5, r: 1.2 };
  const ticks = k.topTicks(ruler.x + 8, ruler.x + ruler.w - 8, 4, 5, ruler.y, 0.9, [2.2, 4.3], P);
  addSlab('base.ruler', ruler, 0, 0.9, {
    steps: 3,
    bevel: 0,
    tone: 'mid',
    crease: 'none',
    inner:
      L(ticks.minor, { tone: 'lo' }) +
      L(ticks.major, { tone: 'mid' }) +
      D([at([ruler.x + 3.5, ruler.y + 4.25, 0.9]), at([ruler.x + ruler.w - 3.5, ruler.y + 4.25, 0.9])], {
        size: 0.45,
        tone: 'hi',
      }),
  });

  // Engraved bench specification nameplate (rear-left)
  const nameplate = { x: -148, y: PLATE.y + 8, w: 50, d: 14, r: 1.4 };
  const npLines = [3.6, 7.0, 10.4]
    .map((dy, i) =>
      L(
        k.lineOnTop(
          [nameplate.x + 5, nameplate.y + dy],
          [nameplate.x + (i === 0 ? 40 : i === 1 ? 32 : 24), nameplate.y + dy],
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
      D([at([nameplate.x + 2.5, nameplate.y + 7.0, 0.9]), at([nameplate.x + nameplate.w - 2.5, nameplate.y + 7.0, 0.9])], {
        size: 0.4,
        tone: 'mid',
      }),
  });

  // Central optical isolation bulkhead between LCD bay (left) and OLED bay (right)
  addSlab('bulkhead.foot', { x: -6.5, y: -48, w: 13, d: 92, r: 1.5 }, 0, 6.0, {
    steps: 3,
    bevel: 0.35,
    tone: 'mid',
  });
  addSlab('bulkhead.wall', { x: -3.2, y: -44, w: 6.4, d: 84, r: 1.0 }, 6.0, 48.0, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    inner: D([at([0, -34, 54.0]), at([0, 0, 54.0]), at([0, 34, 54.0])], { size: 0.45, tone: 'hi' }),
  });
  addSlab('bulkhead.cap', { x: -5.0, y: -45.5, w: 10, d: 87, r: 1.2 }, 54.0, 3.2, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
  });

  // --- 2. LEFT BAY: LCD TRANSMISSIVE STACK (ALWAYS-ON BACKLIGHT -> POLARIZER -> LC -> RGB CFA -> ANALYZER) ---
  const lcdX = -142;
  const lcdW = 122;
  const lcdY = -44;
  const lcdD = 86;
  const lcdPlan = { x: lcdX, y: lcdY, w: lcdW, d: lcdD, r: 3.0 };

  // Aluminum backlight housing + always-on white LED diffuser light-guide
  addSlab('lcd.chassis', lcdPlan, 0, 8.0, {
    steps: 4,
    bevel: 0.6,
    tone: 'lo',
    inner: D(k.corners(lcdPlan, 6).map(([x, y]) => at([x, y, 8.0])), { size: 0.45, tone: 'hi' }),
  });

  // Always-on LED backlight bar (lit) + 4 discrete LED emitter dies along left edge
  addSlab('lcd.backlight.lit', { x: lcdX + 8, y: lcdY + 8, w: lcdW - 16, d: lcdD - 16, r: 1.8 }, 8.0, 4.0, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
    lit: true,
  });
  for (let i = 0; i < 4; i += 1) {
    const ly = lcdY + 14 + i * 19;
    addSlab(`lcd.led.${i}`, { x: lcdX + 2.2, y: ly - 3, w: 5.2, d: 6, r: 0.7 }, 8.0, 4.2, {
      steps: 2,
      bevel: 0.15,
      tone: 'hi',
      lit: true,
    });
  }

  // 4 corner guide posts rising through the LCD stack (physically supporting each layer cleanly)
  const lcdPosts = [
    [lcdX + 5.5, lcdY + 5.5],
    [lcdX + lcdW - 5.5, lcdY + 5.5],
    [lcdX + 5.5, lcdY + lcdD - 5.5],
    [lcdX + lcdW - 5.5, lcdY + lcdD - 5.5],
  ];
  // Lower segment of posts: z = 8 -> 20 (supports lower polarizer at z = 20)
  lcdPosts.forEach(([px, py], idx) => {
    addCyl(`lcd.post.a.${idx}`, px, py, 2.3, 8.0, 12.0, { tone: 'mid', crease: 'none' });
  });

  // Lower polarizer film (z = 20..24) with ruled polarization axis grooves (edge-to-edge)
  const lcdLayerPlan = { x: lcdX + 2, y: lcdY + 2, w: lcdW - 4, d: lcdD - 4, r: 2.2 };
  const polBotLines = [-28, -14, 0, 14, 28]
    .map((dy) =>
      L(
        k.lineOnTop([lcdLayerPlan.x + 0.3, dy - 1], [lcdLayerPlan.x + lcdLayerPlan.w - 0.3, dy - 1], 24.0, P),
        { tone: 'lo' },
      ),
    )
    .join('');
  addSlab('lcd.polarizer.bot', lcdLayerPlan, 20.0, 4.0, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    inner: polBotLines,
  });

  // Mid segment of posts: z = 24 -> 36 (supports LC + TFT deck)
  lcdPosts.forEach(([px, py], idx) => {
    addCyl(`lcd.post.b.${idx}`, px, py, 2.1, 24.0, 12.0, { tone: 'mid', crease: 'none' });
  });

  // TFT glass + Liquid Crystal cell frame (z = 36..41)
  addSlab('lcd.tft.plate', lcdLayerPlan, 36.0, 4.5, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
    inner: L(k.planOutline(k.insetPlan(lcdLayerPlan, 5), 40.5, P), { tone: 'lo' }),
  });

  // 6 Liquid-crystal twisted-nematic cell modulator pillars seated on TFT plate (z = 40.5..48.5)
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const cx = lcdX + 28 + col * 32;
      const cy = lcdY + 24 + row * 36;
      addCyl(`lcd.lc.cell.${row}.${col}`, cx, cy, 5.2, 40.5, 8.0, {
        tone: col === 1 ? 'hi' : 'mid',
        crease: 'faint',
        inner: D([at([cx, cy, 48.5])], { size: 0.4, tone: 'hi' }),
      });
    }
  }

  // Upper segment of posts: z = 40.5 -> 56 (supports RGB CFA deck)
  lcdPosts.forEach(([px, py], idx) => {
    addCyl(`lcd.post.c.${idx}`, px, py, 2.0, 40.5, 15.5, { tone: 'mid', crease: 'none' });
  });

  // RGB Stripe Color Filter Array substrate (z = 56..60)
  addSlab('lcd.cfa.base', lcdLayerPlan, 56.0, 4.0, {
    steps: 3,
    bevel: 0.3,
    tone: 'mid',
  });

  // 6 RGB vertical stripe subpixel filter bars seated flush on CFA base (z = 60..64.5)
  const stripeW = 13.5;
  const stripeGap = 3.2;
  const stripeStartX = lcdX + 12.5;
  for (let i = 0; i < 6; i += 1) {
    const sx = stripeStartX + i * (stripeW + stripeGap);
    const ch = i % 3; // 0: R, 1: G, 2: B
    const stripePlan = { x: sx, y: lcdY + 12, w: stripeW, d: lcdD - 24, r: 1.1 };
    addSlab(`lcd.cfa.stripe.${i}`, stripePlan, 60.0, 4.2, {
      steps: 2,
      bevel: 0.25,
      tone: ch === 1 ? 'hi' : ch === 0 ? 'mid' : 'lo',
      lit: ch === 1 && i === 1,
      inner: D([at([sx + stripeW / 2, lcdY + 18, 64.2]), at([sx + stripeW / 2, lcdY + lcdD - 18, 64.2])], {
        size: 0.4,
        tone: 'hi',
      }),
    });
  }

  // Top post finials & upper analyzer bezel corners (z = 60..73)
  lcdPosts.forEach(([px, py], idx) => {
    addCyl(`lcd.post.d.${idx}`, px, py, 1.9, 60.0, 12.0, { tone: 'hi', crease: 'none' });
    addCyl(`lcd.post.cap.${idx}`, px, py, 3.0, 72.0, 2.5, {
      tone: 'hi',
      crease: 'none',
      inner: D([at([px, py, 74.5])], { size: 0.4, tone: 'hi' }),
    });
  });

  // --- 3. RIGHT BAY: OLED SELF-EMISSIVE PENTILE DIAMOND STAGE (ZERO BACKLIGHT -> PURE BLACK) ---
  const oledX = 20;
  const oledW = 122;
  const oledY = -44;
  const oledD = 86;
  const oledPlan = { x: oledX, y: oledY, w: oledW, d: oledD, r: 3.0 };

  // Optical-black silicon TFT anode backplane (directly on bench — NO backlight underneath!)
  addSlab('oled.backplane', oledPlan, 0, 9.0, {
    steps: 4,
    bevel: 0.6,
    tone: 'lo',
    inner:
      L(k.planOutline(k.insetPlan(oledPlan, 5.5), 9.0, P), { tone: 'lo' }) +
      D(k.corners(oledPlan, 6.5).map(([x, y]) => at([x, y, 9.0])), { size: 0.45, tone: 'hi' }),
  });

  // Side driver IC bus bar & 4 copper-anodized micro-terminals along right edge
  addSlab('oled.driver.bus', { x: oledX + oledW - 10, y: oledY + 10, w: 7.5, d: oledD - 20, r: 1.0 }, 9.0, 4.5, {
    steps: 2,
    bevel: 0.25,
    tone: 'mid',
  });
  for (let i = 0; i < 4; i += 1) {
    const ty = oledY + 18 + i * 16.5;
    addCyl(`oled.pin.${i}`, oledX + oledW - 6.2, ty, 1.7, 13.5, 4.2, { tone: 'hi', crease: 'none' });
  }

  // Pixel Defining Layer (PDL) cathode-cavity matrix base (z = 9..15)
  const pdlPlan = { x: oledX + 9, y: oledY + 10, w: oledW - 24, d: oledD - 20, r: 2.0 };
  addSlab('oled.pdl.matrix', pdlPlan, 9.0, 6.0, {
    steps: 3,
    bevel: 0.35,
    tone: 'lo',
    inner: L(k.planOutline(k.insetPlan(pdlPlan, 3.5), 15.0, P), { tone: 'lo' }),
  });

  // Organic self-emissive PenTile Diamond subpixel array seated on PDL (z = 15..22.5)
  // Double-density small Green subpixels + shared larger Red/Blue subpixels;
  // Left half active-lit (self-emitting), right column powered OFF (true zero-emission black!)
  const gridOx = pdlPlan.x + 14;
  const gridOy = pdlPlan.y + 13;
  const pitchX = 24;
  const pitchY = 20;

  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const cx = gridOx + col * pitchX;
      const cy = gridOy + row * pitchY;
      const isActive = col < 2; // Right column intentionally dark (OFF = pure black OLED)
      // Small high-density green subpixel emitter
      addCyl(`oled.sub.g.${row}.${col}`, cx - 5.5, cy, 3.6, 15.0, isActive ? 6.5 : 3.2, {
        tone: isActive ? 'hi' : 'lo',
        lit: isActive,
        crease: 'faint',
      });
      // Shared larger R/B PenTile partner emitter (checkerboard R/B alternation)
      const isBlue = (row + col) % 2 === 1;
      const rbW = isBlue ? 9.2 : 7.8;
      const rbD = isBlue ? 9.2 : 7.8;
      addSlab(
        `oled.sub.rb.${row}.${col}`,
        { x: cx + 1.5, y: cy - rbD / 2, w: rbW, d: rbD, r: 1.4 },
        15.0,
        isActive ? 5.6 : 2.8,
        {
          steps: 2,
          bevel: 0.25,
          tone: isActive ? (isBlue ? 'mid' : 'hi') : 'lo',
          lit: isActive && !isBlue && row === 1,
        },
      );
    }
  }

  // 4 corner encapsulation glass micro-pillars rising from OLED backplane (z = 9..44)
  const oledPosts = [
    [oledX + 5.5, oledY + 5.5],
    [oledX + oledW - 5.5, oledY + 5.5],
    [oledX + 5.5, oledY + oledD - 5.5],
    [oledX + oledW - 5.5, oledY + oledD - 5.5],
  ];
  oledPosts.forEach(([px, py], idx) => {
    addCyl(`oled.pillar.${idx}`, px, py, 2.2, 9.0, 35.0, { tone: 'mid', crease: 'none' });
  });

  // Thin-Film Encapsulation (TFE) top glass frame rails (open center window so PenTile array stays clearly visible!)
  const capZ = 44.0;
  const capH = 4.2;
  addSlab('oled.encap.back', { x: oledX + 2, y: oledY + 2, w: oledW - 4, d: 9.5, r: 1.4 }, capZ, capH, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
  });
  addSlab('oled.encap.front', { x: oledX + 2, y: oledY + oledD - 11.5, w: oledW - 4, d: 9.5, r: 1.4 }, capZ, capH, {
    steps: 3,
    bevel: 0.25,
    tone: 'hi',
  });
  addSlab('oled.encap.left', { x: oledX + 2, y: oledY + 11.5, w: 9.5, d: oledD - 23, r: 1.0 }, capZ, capH, {
    steps: 2,
    bevel: 0.2,
    tone: 'mid',
  });
  addSlab('oled.encap.right', { x: oledX + oledW - 11.5, y: oledY + 11.5, w: 9.5, d: oledD - 23, r: 1.0 }, capZ, capH, {
    steps: 2,
    bevel: 0.2,
    tone: 'mid',
  });

  // Top knurled PWM / duty-cycle calibration dial seated on front-right frame corner
  addCyl('oled.dial.stem', oledX + oledW - 6.8, oledY + oledD - 6.8, 3.0, capZ + capH, 4.0, {
    tone: 'mid',
    crease: 'none',
  });
  addCyl('oled.dial.cap', oledX + oledW - 6.8, oledY + oledD - 6.8, 5.4, capZ + capH + 4.0, 5.0, {
    tone: 'hi',
    extraSvg:
      L(k.knurl(oledX + oledW - 6.8, oledY + oledD - 6.8, 5.4, capZ + capH + 4.0, capZ + capH + 9.0, 22, P), {
        tone: 'lo',
      }) + D([at([oledX + oledW - 6.8, oledY + oledD - 6.8, capZ + capH + 9.0])], { size: 0.5, tone: 'hi' }),
  });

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
    label:
      'Isometric cutaway comparing an LCD transmissive RGB-stripe stack with continuous backlight against a self-emissive OLED PenTile diamond micro-array',
    body,
  });

  return {
    svg,
    view: { w: WIDTH, h: HEIGHT },
    parts,
    projection: P,
    liveRefs: {
      lcdBacklight: '[data-part^="lcd.backlight"], [data-part^="lcd.led."]',
      lcdStripes: '[data-part^="lcd.cfa.stripe."]',
      oledEmitters: '[data-part^="oled.sub."]',
    },
    glLayers: [],
    _auditRecorder: R,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await build();
  const R = result._auditRecorder;
  console.log(`[fig94-subpixel] built ${result.parts} solid parts (${result.view.w}x${result.view.h})`);

  if (process.argv.includes('--audit')) {
    A.auditOrExit(R, P);
  }

  if (process.argv.includes('--preview')) {
    const theme = process.argv.includes('--light') ? 'light' : 'dark';
    const previewDir = path.join(ROOT, '.figures-preview');
    mkdirSync(previewDir, { recursive: true });
    const outFile = path.join(previewDir, `fig94-subpixel${theme === 'light' ? '-light' : ''}.html`);
    const html = k.pageHtml({
      title: 'Fig 9.4 · LCD Transmissive Stack vs OLED PenTile Self-Emission',
      theme,
      width: 720,
      body: k.plateHtml({
        fig: 'Fig 9.4',
        title: 'LCD BACKLIGHT STACK VS OLED PENTILE',
        hint: 'COMPARE SUBPIXEL GEOMETRY & DARK-FIELD LEAKAGE',
        readout: `${result.parts} PARTS`,
        caption:
          'Left: passive LCD stack with always-on LED backlight, polarizers, liquid crystal modulators, and RGB stripe color filters. Right: self-emissive OLED PenTile diamond matrix with zero-emission powered-off subpixels.',
        body: result.svg,
      }),
    });
    writeFileSync(outFile, html);
    console.log(`[fig94-subpixel] preview written to ${path.relative(ROOT, outFile)}`);
  }
}
