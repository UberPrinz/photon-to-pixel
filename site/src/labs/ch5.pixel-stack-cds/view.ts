import type { LabContext, LabFrame, LabView, RenderSurface, ThemeMode } from '@ptp/lab-contract';
import { camera, data } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import type { IsoCameraProjection, IsoGlCamera } from '../../runtime/iso-gl-layer';
import { setSvgTranslate } from '../../runtime/iso-live';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { PixelStackParams, PixelStackReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// 3-layer IsoGlLayer sandwich fragment shader inside fig51-cmos's exact isometric camera!
// Calls @ptp/shader-kernels ptp_silicon_transmission & ptp_wavelength_to_xyz_wyman directly!
// Renders Beer-Lambert 450/550/650 nm photon absorption inside the 3.0 um BSI silicon photodiode wells (z = 29..56)
// and oblique Chief Ray Angle (CRA) entry beams descending from the microlens deck (z = 74) into silicon.
const ISO_CMOS_FRAGMENT = `
out vec4 fragColor;

uniform float uWavelength;
uniform float uAlphaCmInv;
uniform float uCraRad;
uniform float uFsi;

vec3 spectralLinearRgb(float nm) {
  vec3 xyz = ptp_wavelength_to_xyz_wyman(nm);
  mat3 M = mat3(
     3.24096994, -0.96924364,  0.05563008,
    -1.53738318,  1.87596750, -0.20397696,
    -0.49861076,  0.04155506,  1.05697151
  );
  vec3 rgb = max(M * xyz, vec3(0.02));
  float mx = max(max(rgb.r, rgb.g), max(rgb.b, 1e-4));
  return rgb / mx;
}

void main() {
  vec2 vb = viewOf(gl_FragCoord.xy);
  // Sample front cutaway vertical cross-section plane through the two front RGGB wells (y = 22, z = 29..74)
  vec3 p = onWallY(vb, 22.0);
  // Also sample floor glow inside the silicon depletion well (z = 41.2)
  vec3 pf = onFloor(vb, 41.2);

  float zDeck = 74.0;
  float zSiTop = 56.0;
  float zSiBot = 29.0;
  float siHeightUnits = zSiTop - zSiBot; // 27 world units = 3.5 um BSI silicon

  vec3 specCol = spectralLinearRgb(uWavelength);
  float centers[2] = float[2](-41.0, 41.0);
  float tanIn = tan(asin(sin(uCraRad) / 1.5));

  vec3 rad = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    float cx = centers[i];
    // Oblique ray centerline shifts laterally as z descends
    float xBeam = cx + (zDeck - p.z) * tanIn * 0.42;
    float dx = abs(p.x - xBeam);

    // 1) Air/CFA converging cone between microlens deck (z=74) and silicon top (z=56)
    float inGap = smoothstep(zSiTop - 1.5, zSiTop + 2.0, p.z) * (1.0 - smoothstep(zDeck - 2.5, zDeck + 1.5, p.z));
    float tGap = clamp((zDeck - p.z) / (zDeck - zSiTop), 0.0, 1.0);
    float coneW = mix(15.5, 9.5, tGap);
    // In FSI mode, metal wiring blocks outer rays near silicon surface
    float fsiBlock = uFsi > 0.5 ? (1.0 - 0.52 * smoothstep(0.55, 0.95, tGap) * smoothstep(3.0, 9.0, dx)) : 1.0;
    float airGlow = exp(-(dx * dx) / (coneW * coneW)) * inGap * fsiBlock * 0.78;

    // 2) Beer-Lambert exponential silicon penetration (z = 56 down to z = 29 -> depth 0..3.5 um)
    float inSi = smoothstep(zSiBot - 1.5, zSiBot + 2.5, p.z) * (1.0 - smoothstep(zSiTop - 1.5, zSiTop + 1.5, p.z));
    float depth_um = max(0.0, (zSiTop - p.z) / siHeightUnits * 3.5);
    float trans = ptp_silicon_transmission(uAlphaCmInv, depth_um);
    // Absorbed local photon density proportional to Beer-Lambert attenuation inside the well
    float widthSi = mix(10.5, 16.0, depth_um / 3.5);
    float siGlow = exp(-(dx * dx) / (widthSi * widthSi)) * (0.14 + 1.45 * trans) * inSi * (uFsi > 0.5 ? 0.65 : 1.05);

    // 3) Horizontal charge pool illumination on top of PPD depletion plate (z = 41.2)
    float inWellX = smoothstep(cx - 31.0, cx - 26.0, pf.x) * (1.0 - smoothstep(cx + 26.0, cx + 31.0, pf.x));
    float inWellY = smoothstep(4.0, 8.0, pf.y) * (1.0 - smoothstep(35.0, 39.0, pf.y));
    float depthAtPpd = (zSiTop - 41.2) / siHeightUnits * 3.5;
    float transPpd = ptp_silicon_transmission(uAlphaCmInv, depthAtPpd);
    float floorSpot = exp(-dot(pf.xy - vec2(cx, 21.5), pf.xy - vec2(cx, 21.5)) / 240.0)
      * inWellX * inWellY * (0.25 + 1.15 * transPpd);

    float themeGain = uThemeParams.x > 0.5 ? 2.35 : 1.65;
    rad += specCol * (airGlow + siGlow + floorSpot) * themeGain;
  }

  vec2 uv = gl_FragCoord.xy / max(uCanvas, vec2(1.0));
  vec2 edge = smoothstep(vec2(0.0), vec2(0.06), uv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - uv);
  fragColor = ptp_present(rad * edge.x * edge.y, 0.0);
}
`;

export function createView(): LabView<PixelStackParams, PixelStackReadouts, I18nKey> {
  let ctx: LabContext<PixelStackParams, PixelStackReadouts, I18nKey> | null = null;
  let isoSurface: RenderSurface | null = null;
  let isoProgram: WebGLProgram | null = null;
  let isoLocs: Record<string, WebGLUniformLocation | null> = {};
  let isoCamera: IsoGlCamera | null = null;
  let isoView: [number, number] = [680, 430];
  let projection: IsoCameraProjection | null = null;
  let microlensEls: Element[] = [];
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const mountIsoGl = () => {
    if (!ctx) return;
    const isoCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas][data-iso-gl="true"]');
    const isoPane = ctx.root.querySelector<HTMLElement>('[data-iso-camera]');
    if (!isoCanvas || !isoPane?.dataset.isoCamera || !isoPane.dataset.isoView) return;
    isoCamera = JSON.parse(isoPane.dataset.isoCamera) as IsoGlCamera;
    isoView = JSON.parse(isoPane.dataset.isoView) as [number, number];
    const hub = getGpuHub();
    isoSurface = hub.acquireSurface({
      labId: 'ch5.pixel-stack-cds',
      canvas: isoCanvas,
      blend: 'screen',
      maxDpr: 1.5,
    });
    if (!isoSurface) return;
    isoCanvas.setAttribute('data-blend', 'screen');
    isoProgram = hub.program('ch5.cmos-penetration.v1', {
      vs: VS,
      fs: ISO_CMOS_FRAGMENT,
      libs: ['iso', 'ink', 'camera', 'optics'],
    });
    const gl = isoSurface.gl;
    isoLocs = {
      uCanvas: gl.getUniformLocation(isoProgram, 'uCanvas'),
      uView: gl.getUniformLocation(isoProgram, 'uView'),
      uOrigin: gl.getUniformLocation(isoProgram, 'uOrigin'),
      uK: gl.getUniformLocation(isoProgram, 'uK'),
      uCam: gl.getUniformLocation(isoProgram, 'uCam'),
      uTime: gl.getUniformLocation(isoProgram, 'uTime'),
      uWavelength: gl.getUniformLocation(isoProgram, 'uWavelength'),
      uAlphaCmInv: gl.getUniformLocation(isoProgram, 'uAlphaCmInv'),
      uCraRad: gl.getUniformLocation(isoProgram, 'uCraRad'),
      uFsi: gl.getUniformLocation(isoProgram, 'uFsi'),
    };
  };

  const syncAnatomy = () => {
    if (!ctx || !projection) return;
    const p = ctx.store.get();
    const ml = camera.microlensShift(p.imageHeight_mm, 45.0, 2.0, 1.5);
    // Shift microlens domes inward up to ~8 world units proportional to real CRA shift (0..603 nm)
    const dx = -(ml.shift_exact_nm / 650) * 7.5;
    for (const el of microlensEls) {
      setSvgTranslate(el, dx, 0, 0, projection);
    }
  };

  const drawTimingAndDepth = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 34;
    const padR = 14;
    const pw = Math.max(80, W - padL - padR);

    // --- TOP HALF: BEER-LAMBERT SILICON PENETRATION CURVES (450 / 550 / 650 nm + ACTIVE) ---
    const topY = 26;
    const topH = Math.max(60, Math.round(H * 0.35));
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'SILICON ABSORPTION I(z)=exp(-αz) · 0..4 µm' : '硅层比尔-朗伯光穿透曲线（0–4 µm 深度）',
      12,
      17,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, topY, pw, topH);

    // 3.0 um BSI silicon back boundary
    const x3um = padL + (3.0 / 4.0) * pw;
    g.save();
    g.setLineDash([3, 3]);
    g.strokeStyle = pal.muted;
    g.beginPath();
    g.moveTo(x3um, topY);
    g.lineTo(x3um, topY + topH);
    g.stroke();
    g.restore();

    const refWaves: Array<{ nm: number; col: string }> = [
      { nm: 450, col: pal.cyan },
      { nm: 550, col: pal.emerald },
      { nm: 650, col: pal.crimson },
    ];
    for (const rw of refWaves) {
      const alpha = data.siliconAbsorptionCoefficient_cm_inv(rw.nm);
      const isSelected = Math.abs(p.wavelength_nm - rw.nm) <= 15;
      g.beginPath();
      for (let i = 0; i <= 60; i++) {
        const z = (i / 60) * 4.0;
        const t = camera.siliconTransmission(alpha, z);
        const x = padL + (z / 4.0) * pw;
        const y = topY + topH - t * (topH - 8) - 4;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = rw.col;
      g.lineWidth = isSelected ? 2.6 : 1.2;
      g.globalAlpha = isSelected ? 1.0 : 0.45;
      g.stroke();
      g.globalAlpha = 1.0;
    }

    // Active wavelength curve highlight
    const alphaCur = data.siliconAbsorptionCoefficient_cm_inv(p.wavelength_nm);
    const lAlpha = camera.siliconAbsorptionDepth_um(alphaCur);
    if (lAlpha <= 4.0) {
      const lx = padL + (lAlpha / 4.0) * pw;
      const ly = topY + topH - Math.exp(-1) * (topH - 8) - 4;
      g.fillStyle = pal.amber;
      g.beginPath();
      g.arc(lx, ly, 4.2, 0, Math.PI * 2);
      g.fill();
    }

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    g.fillText('100%', padL - 4, topY + 10);
    g.fillText('37%', padL - 4, topY + topH - Math.exp(-1) * (topH - 8));
    g.fillText('0%', padL - 4, topY + topH);
    g.textAlign = 'center';
    g.fillText('0 µm', padL, topY + topH + 12);
    g.fillText('2 µm', padL + pw * 0.5, topY + topH + 12);
    g.fillText('3 µm BSI', x3um, topY + topH + 12);

    // --- BOTTOM HALF: 4T-APS + CDS TIMING & kTC CANCELLATION WAVEFORM ---
    const botY = topY + topH + 40;
    const botH = Math.max(62, H - botY - 22);
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      p.cdsEnabled
        ? (isEn ? '4T-APS + CDS: V_rst − V_sig CANCELS kTC!' : '4T-APS + CDS 差分：精准抵消 18 e⁻ kTC 复位噪声')
        : (isEn ? 'CDS OFF: RANDOM kTC NOISE FROZEN ON FD!' : '关闭 CDS：FD 节点直接残留 18 e⁻ kTC 热噪声！'),
      12,
      botY - 8,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, botY, pw, botH);

    // Plot 4-step FD voltage waveform (Step 1 Integrate -> Step 2 RST + kTC jitter -> Step 3 TG Drop -> Step 4 CDS Diff)
    // Show 3 overlaid frames with different random frozen kTC offsets to prove CDS cancels them identically!
    const ktcOffsets = [-0.14, 0.0, 0.16];
    const sigDrop = 0.34;
    for (let f = 0; f < ktcOffsets.length; f++) {
      const ktc = ktcOffsets[f]!;
      const yBase = botY + botH * (0.28 + ktc);
      const ySig = yBase + botH * sigDrop;
      g.beginPath();
      g.moveTo(padL, botY + botH * 0.16);
      g.lineTo(padL + pw * 0.22, botY + botH * 0.16); // RST high
      g.lineTo(padL + pw * 0.26, yBase);              // RST off -> frozen kTC!
      g.lineTo(padL + pw * 0.54, yBase);              // Sample V_rst
      g.lineTo(padL + pw * 0.60, ySig);               // TG pulse -> signal drop
      g.lineTo(padL + pw * 0.96, ySig);               // Sample V_sig
      g.strokeStyle = f === 1 ? pal.cyan : pal.amber;
      g.lineWidth = f === 1 ? 2.1 : 1.2;
      g.globalAlpha = f === 1 ? 1.0 : 0.55;
      g.stroke();
      g.globalAlpha = 1.0;
    }

    // Highlight V_rst and V_sig sampling windows
    const xRst = padL + pw * 0.42;
    const xSig = padL + pw * 0.78;
    g.strokeStyle = p.cdsEnabled ? pal.emerald : pal.crimson;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(xRst, botY + botH * 0.28);
    g.lineTo(xSig, botY + botH * 0.28);
    g.moveTo(xSig, botY + botH * 0.28);
    g.lineTo(xSig, botY + botH * (0.28 + sigDrop));
    g.stroke();

    g.fillStyle = p.cdsEnabled ? pal.emerald : pal.crimson;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText('1.RST', padL + pw * 0.12, botY + botH + 13);
    g.fillText('2.V_rst (+kTC)', padL + pw * 0.40, botY + botH + 13);
    g.fillText('3.TG', padL + pw * 0.60, botY + botH + 13);
    g.fillText(p.cdsEnabled ? '4.CDS=ΔV (0 kTC)' : '4.Raw (+18e⁻ kTC)', padL + pw * 0.83, botY + botH + 13);
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      mountIsoGl();

      const isoPane = ctx.root.querySelector<HTMLElement>('[data-iso-projection]');
      if (isoPane?.dataset.isoProjection) {
        projection = JSON.parse(isoPane.dataset.isoProjection) as IsoCameraProjection;
      }
      microlensEls = Array.from(ctx.root.querySelectorAll('[data-part^="microlens."]'));

      const isoCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas][data-iso-gl="true"]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas, 2);

      const sync = () => {
        if (isoCanvas && isoSurface) {
          const r = isoCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) isoSurface.resize(r.width, r.height);
        }
        if (c2dCanvas && c2d) {
          const r = c2dCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) c2d.resize(r.width, r.height, 2);
        }
        dirty = true;
        ctx?.requestFrame();
      };
      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(sync);
        if (isoCanvas) resizeObs.observe(isoCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
      }
      sync();
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(frame: LabFrame) {
      if (!ctx) return;
      const p = ctx.store.get();
      syncAnatomy();
      if (isoSurface && isoProgram && isoCamera && isoSurface.begin()) {
        const gl = isoSurface.gl;
        gl.useProgram(isoProgram);
        const alpha = data.siliconAbsorptionCoefficient_cm_inv(p.wavelength_nm);
        const craRad = Math.atan2(p.imageHeight_mm, 45.0);
        if (isoLocs.uCanvas) gl.uniform2f(isoLocs.uCanvas, isoSurface.width, isoSurface.height);
        if (isoLocs.uView) gl.uniform2f(isoLocs.uView, isoView[0], isoView[1]);
        if (isoLocs.uOrigin) gl.uniform2f(isoLocs.uOrigin, isoCamera.origin[0], isoCamera.origin[1]);
        if (isoLocs.uK) gl.uniform1f(isoLocs.uK, isoCamera.k);
        if (isoLocs.uCam) gl.uniform4f(isoLocs.uCam, isoCamera.cam[0], isoCamera.cam[1], isoCamera.cam[2], isoCamera.cam[3]);
        if (isoLocs.uTime) gl.uniform1f(isoLocs.uTime, frame.now * 0.001);
        if (isoLocs.uWavelength) gl.uniform1f(isoLocs.uWavelength, p.wavelength_nm);
        if (isoLocs.uAlphaCmInv) gl.uniform1f(isoLocs.uAlphaCmInv, alpha);
        if (isoLocs.uCraRad) gl.uniform1f(isoLocs.uCraRad, craRad);
        if (isoLocs.uFsi) gl.uniform1f(isoLocs.uFsi, p.arch === 'fsi' ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        isoSurface.end();
      }
      drawTimingAndDepth();
      dirty = false;
    },
    needsFrame() {
      return dirty;
    },
    onTheme(next: ThemeMode) {
      theme = next;
      dirty = true;
      ctx?.requestFrame();
    },
    setReducedMotion() {
      dirty = true;
    },
    onGpuLost() {
      isoSurface = null;
      isoProgram = null;
    },
    async onGpuRestored() {
      mountIsoGl();
      dirty = true;
      ctx?.requestFrame();
    },
    suspend() {
      dirty = false;
    },
    resume() {
      dirty = true;
      ctx?.requestFrame();
    },
    dispose() {
      unsubscribe?.();
      resizeObs?.disconnect();
      isoSurface = null;
      isoProgram = null;
      c2d = null;
      ctx = null;
    },
  };
}
