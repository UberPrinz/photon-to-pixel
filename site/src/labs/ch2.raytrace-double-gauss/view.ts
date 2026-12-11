import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { DoubleGaussParams, DoubleGaussReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Real-time Cat's-Eye Entrance/Exit Pupil Intersection & cos^4(theta) Illumination Field
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uFNumber;
uniform float uFieldDeg;
uniform float uDefocus;

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv - 0.5) * 2.2 * aspect;
  float px = 2.2 / max(uRes.y, 1.0);

  // Stop radius normalized (f/2 -> 0.72, f/16 -> 0.09)
  float rStop = clamp(1.44 / uFNumber, 0.09, 0.76);
  // Front & rear barrel rims shift apart with tan(field_deg)
  float shift = 0.72 * tan(radians(uFieldDeg));
  float rFront = 0.78;
  float rRear = 0.66;

  float dStop = length(p) - rStop;
  float dFront = length(p - vec2(shift, 0.0)) - rFront;
  float dRear = length(p + vec2(shift * 0.85, 0.0)) - rRear;
  float dPupil = max(dStop, max(dFront, dRear));

  float inside = 1.0 - smoothstep(-px * 1.4, px * 1.4, dPupil);
  float vig = ptp_natural_vignetting(uFieldDeg);

  // Spherical aberration ring tint when wide open + defocus
  float rho = length(p) / max(rStop, 0.05);
  float edgeGlow = 1.0 + (0.35 / max(uFNumber - 1.1, 0.4)) * smoothstep(0.62, 0.98, rho) * (1.0 + abs(uDefocus));
  vec3 tint = mix(vec3(0.98, 0.72, 0.30), vec3(0.45, 0.80, 1.0), smoothstep(0.4, 1.0, rho));
  vec3 rad = tint * inside * vig * edgeGlow * 1.25;

  vec4 body = ptp_present(rad, 0.0);

  // Mechanical rim outline rings (Front surface 1 & Rear surface 11)
  float ringF = (1.0 - smoothstep(px * 0.6, px * 1.8, abs(dFront))) * 0.42;
  float ringR = (1.0 - smoothstep(px * 0.6, px * 1.8, abs(dRear))) * 0.42;
  float axis = (1.0 - smoothstep(0.0, px * 1.1, min(abs(p.x), abs(p.y)))) * 0.16;

  vec3 fCol = uThemeParams.x > 0.5 ? vec3(0.75, 0.12, 0.24) : vec3(0.98, 0.45, 0.52);
  vec3 rCol = uThemeParams.x > 0.5 ? vec3(0.02, 0.42, 0.65) : vec3(0.25, 0.76, 1.0);
  vec3 gCol = uThemeParams.x > 0.5 ? vec3(0.35, 0.32, 0.28) : vec3(0.55, 0.62, 0.74);

  vec4 guides = ptp_over(
    vec4(fCol * ringF, ringF),
    ptp_over(vec4(rCol * ringR, ringR), vec4(gCol * axis, axis))
  );
  fragColor = ptp_over(body, guides);
}
`;

export function createView(): LabView<DoubleGaussParams, DoubleGaussReadouts, I18nKey> {
  let ctx: LabContext<DoubleGaussParams, DoubleGaussReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let spotPoints: Float64Array | null = null;
  let spotRms_mm = 0;
  let workerSeq = 0;
  let unsubWorker: (() => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch2.double-gauss-pupil.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'optics'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uFNumber: gl.getUniformLocation(program, 'uFNumber'),
      uFieldDeg: gl.getUniformLocation(program, 'uFieldDeg'),
      uDefocus: gl.getUniformLocation(program, 'uDefocus'),
    };
  };

  const dispatchSpotJob = () => {
    if (!ctx?.pixel) return;
    const p = ctx.store.get();
    const parD = optics.doubleGaussParaxial(data.FRAUNHOFER_nm.d);
    const pupilRadius_mm = parD.EFL_mm / (2 * p.fNumber);
    workerSeq += 1;
    ctx.pixel.submit({
      labId: 'ch2.raytrace-double-gauss',
      op: 'raytrace.spot',
      seq: workerSeq,
      scale: 'full',
      params: {
        field_deg: p.field_deg,
        pupilRadius_mm,
        wavelength_nm: data.FRAUNHOFER_nm.d,
        grid: 19,
      },
    });
  };

  const drawCrossSection = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const surfaces = data.DOUBLE_GAUSS_50MM;
    const parD = optics.doubleGaussParaxial(data.FRAUNHOFER_nm.d);
    const imageZ = parD.imageZ_mm + p.defocus_mm;

    // Map z [-12 .. 74 mm] to [14 .. W - 14], y [-18 .. +18 mm] centered
    const zMin = -12;
    const zMax = 75;
    const padX = 16;
    const scaleX = (W - padX * 2) / (zMax - zMin);
    const scaleY = Math.min(scaleX, (H - 54) / 38);
    const cx = (z: number) => padX + (z - zMin) * scaleX;
    const cy = (y: number) => H * 0.54 - y * scaleY;

    // Optical axis
    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    g.setLineDash([4, 3]);
    g.beginPath();
    g.moveTo(padX, cy(0));
    g.lineTo(W - padX, cy(0));
    g.stroke();
    g.setLineDash([]);

    // Draw principal planes H1 and H2
    for (const [zH, label, col] of [[parD.H1_mm, 'H₁', pal.amber], [parD.H2_mm, 'H₂', pal.cyan]] as const) {
      g.strokeStyle = col;
      g.lineWidth = 1;
      g.setLineDash([2, 3]);
      g.beginPath();
      g.moveTo(cx(zH), cy(16));
      g.lineTo(cx(zH), cy(-16));
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = col;
      g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.textAlign = 'center';
      g.fillText(label, cx(zH), cy(16) - 4);
    }

    // Draw 11 spherical lens surfaces & glass elements
    let zVertex = 0;
    const vertices: number[] = [];
    for (const surf of surfaces) {
      vertices.push(zVertex);
      zVertex += surf.gap_mm;
    }

    const stopRadius = 8.55 * (2.0 / p.fNumber);

    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i]!;
      const zv = vertices[i]!;
      if (s.stop) {
        // Draw physical aperture stop blades
        g.strokeStyle = pal.amber;
        g.lineWidth = 2.6;
        g.beginPath();
        g.moveTo(cx(zv), cy(15));
        g.lineTo(cx(zv), cy(stopRadius));
        g.moveTo(cx(zv), cy(-15));
        g.lineTo(cx(zv), cy(-stopRadius));
        g.stroke();
        continue;
      }

      // Draw glass surface arc
      g.beginPath();
      const samples = 24;
      for (let k = 0; k <= samples; k++) {
        const y = -s.semiDiameter_mm + (2 * s.semiDiameter_mm * k) / samples;
        const R = s.radius_mm;
        const sag = Number.isFinite(R)
          ? R - Math.sign(R) * Math.sqrt(Math.max(0, R * R - y * y))
          : 0;
        const px = cx(zv + sag);
        const py = cy(y);
        if (k === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.strokeStyle = pal.axis;
      g.lineWidth = 1.4;
      g.stroke();

      // Connect element rim if mediumAfter is a glass
      if (typeof s.mediumAfter === 'string' && i + 1 < surfaces.length) {
        const next = surfaces[i + 1]!;
        const zv2 = vertices[i + 1]!;
        const sag1 = Number.isFinite(s.radius_mm)
          ? s.radius_mm - Math.sign(s.radius_mm) * Math.sqrt(Math.max(0, s.radius_mm ** 2 - s.semiDiameter_mm ** 2))
          : 0;
        const sag2 = Number.isFinite(next.radius_mm)
          ? next.radius_mm - Math.sign(next.radius_mm) * Math.sqrt(Math.max(0, next.radius_mm ** 2 - next.semiDiameter_mm ** 2))
          : 0;
        g.strokeStyle = pal.grid;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx(zv + sag1), cy(s.semiDiameter_mm));
        g.lineTo(cx(zv2 + sag2), cy(next.semiDiameter_mm));
        g.moveTo(cx(zv + sag1), cy(-s.semiDiameter_mm));
        g.lineTo(cx(zv2 + sag2), cy(-next.semiDiameter_mm));
        g.stroke();
      }
    }

    // Sensor / image plane vertical line
    g.strokeStyle = pal.emerald;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx(imageZ), cy(16));
    g.lineTo(cx(imageZ), cy(-16));
    g.stroke();

    // Exact non-paraxial 3D Snell ray tracing through all 11 surfaces
    const wavelengths = p.spectrum === 'rgb'
      ? [
          { nm: data.FRAUNHOFER_nm.C, col: pal.crimson },
          { nm: data.FRAUNHOFER_nm.d, col: pal.amber },
          { nm: data.FRAUNHOFER_nm.F, col: pal.cyan },
        ]
      : [{ nm: data.FRAUNHOFER_nm.d, col: pal.amber }];

    const numRays = 7;
    const radAngle = (p.field_deg * Math.PI) / 180;
    const halfPupil = Math.min(12.2, (parD.entranceDiameter_mm / 2) * (2.0 / p.fNumber));
    const startZ = -10;

    for (const wl of wavelengths) {
      g.strokeStyle = wl.col;
      g.lineWidth = p.spectrum === 'rgb' ? 1.1 : 1.4;
      for (let i = 0; i < numRays; i++) {
        const frac = (i / (numRays - 1)) * 2 - 1;
        const yEP = frac * halfPupil;
        const y0 = yEP + (startZ - parD.entranceZ_mm) * Math.tan(radAngle);
        const trace = optics.traceLens(
          { origin_mm: [0, y0, startZ], direction: [0, Math.sin(radAngle), Math.cos(radAngle)] },
          surfaces,
          wl.nm,
          { stopRadius_mm: stopRadius },
        );
        g.globalAlpha = trace.status === 'transmitted' ? 0.92 : 0.28;
        g.beginPath();
        trace.points_mm.forEach((pt, idx) => {
          const px = cx(pt[2]);
          const py = cy(pt[1]);
          if (idx === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        });
        if (trace.status === 'transmitted') {
          const hitImg = optics.projectRayToZ_mm(trace.ray, imageZ);
          g.lineTo(cx(hitImg[2]), cy(hitImg[1]));
        }
        g.stroke();
      }
    }
    g.globalAlpha = 1;

    // Header & Worker Spot Diagram inset (bottom right)
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(isEn ? '6-ELEMENT SCHOTT RAYTRACE + SPOT' : '6 片双高斯精确非近轴追迹 + 点列图', 14, 20);

    if (spotPoints && spotPoints.length >= 2) {
      const box = 54;
      const bx = 14;
      const by = H - box - 12;
      g.fillStyle = pal.panel;
      g.fillRect(bx, by, box, box);
      g.strokeStyle = pal.axis;
      g.strokeRect(bx, by, box, box);

      let meanX = 0;
      let meanY = 0;
      const count = spotPoints.length / 2;
      for (let i = 0; i < spotPoints.length; i += 2) {
        meanX += spotPoints[i]!;
        meanY += spotPoints[i + 1]!;
      }
      meanX /= count;
      meanY /= count;
      const spotScale = (box * 0.38) / Math.max(0.05, spotRms_mm * 3.2);
      g.fillStyle = pal.amber;
      for (let i = 0; i < spotPoints.length; i += 2) {
        const dx = (spotPoints[i]! - meanX) * spotScale;
        const dy = (spotPoints[i + 1]! - meanY) * spotScale;
        if (Math.abs(dx) < box * 0.48 && Math.abs(dy) < box * 0.48) {
          g.fillRect(bx + box * 0.5 + dx - 0.8, by + box * 0.5 - dy - 0.8, 1.6, 1.6);
        }
      }
      g.fillStyle = pal.muted;
      g.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.textAlign = 'left';
      g.fillText(`SPOT RMS ${(spotRms_mm * 1000).toFixed(0)}µm`, bx, by - 4);
    }

    dirty = false;
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      compile();

      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas, 2);

      const syncSize = () => {
        if (glCanvas && ctx?.surface) {
          const r = glCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) ctx.surface.resize(r.width, r.height);
        }
        if (c2dCanvas && c2d) {
          const r = c2dCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) c2d.resize(r.width, r.height, 2);
        }
        dirty = true;
        ctx?.requestFrame();
      };

      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(syncSize);
        if (glCanvas) resizeObs.observe(glCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
      }
      syncSize();

      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch2.raytrace-double-gauss' || res.op !== 'raytrace.spot') return;
          const out = res.outputs[0];
          if (out) {
            spotPoints = new Float64Array(out.buffer);
            spotRms_mm = typeof res.scalars?.rms_mm === 'number' ? res.scalars.rms_mm : 0;
            dirty = true;
            ctx?.requestFrame();
          }
        });
      }

      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        dispatchSpotJob();
        ctx?.requestFrame();
      });
      dispatchSpotJob();
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      const p = ctx.store.get();
      if (ctx.surface && program && ctx.surface.begin()) {
        const gl = ctx.surface.gl;
        gl.useProgram(program);
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        if (locs.uFNumber) gl.uniform1f(locs.uFNumber, p.fNumber);
        if (locs.uFieldDeg) gl.uniform1f(locs.uFieldDeg, p.field_deg);
        if (locs.uDefocus) gl.uniform1f(locs.uDefocus, p.defocus_mm);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawCrossSection();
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
      program = null;
    },
    async onGpuRestored() {
      compile();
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
      unsubWorker?.();
      resizeObs?.disconnect();
      ctx?.pixel?.dispose('ch2.raytrace-double-gauss');
      program = null;
      c2d = null;
      ctx = null;
    },
  };
}
