import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { camera, REFERENCE_SHOT } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createIsoGlLayer, type IsoGlCamera, type IsoGlLayerHandle } from '../../runtime/iso-gl-layer';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { PdafParams, PdafReadouts } from './manifest';

// IsoGlLayer fragment shader rendered inside fig32-pdaf's exact isometric camera!
// Draws Left (cyan) & Right (amber) sub-pupil light cones converging from the front hero microlens (z = 72)
// down into the split PD-A & PD-B photodiode wells (z = 37). Focus shift moves the beam waist above/at/below silicon.
const ISO_PDAF_FRAGMENT = `
out vec4 fragColor;

uniform float uDefocus;

float sdSeg2(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(1e-6, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec2 vb = viewOf(gl_FragCoord.xy);
  // 1) Volumetric left/right sub-pupil light cones descending across the open cutaway cavity (y = 32, z = 37..68)
  vec3 p = onWallY(vb, 32.0);
  // 2) Illuminated PD-A / PD-B landing footprints right on top of the silicon photodiodes (z = 37.2)
  vec3 pFloor = onFloor(vb, 37.2);

  float zTop = 69.0;
  float zBot = 37.0;
  float zMask = smoothstep(zBot - 2.0, zBot + 3.0, p.z) * (1.0 - smoothstep(zTop - 3.0, zTop + 2.0, p.z));

  vec3 rad = vec3(0.0);
  float centers[2] = float[2](-39.5, 39.5);
  // Defocus shifts the left/right landing spots symmetrically across the central septum
  float shiftX = clamp(uDefocus * 38.0, -15.0, 15.0);

  for (int i = 0; i < 2; i++) {
    float cx = centers[i];
    vec2 topL = vec2(cx - 18.0, zTop);
    vec2 topR = vec2(cx + 18.0, zTop);
    vec2 botL = vec2(cx + 11.0 + shiftX, zBot);
    vec2 botR = vec2(cx - 11.0 - shiftX, zBot);

    float dL = sdSeg2(p.xz, topL, botL);
    float dR = sdSeg2(p.xz, topR, botR);
    float tZ = clamp((zTop - p.z) / (zTop - zBot), 0.0, 1.0);
    float beamW = mix(10.5, 5.2, tZ);

    float gL = exp(-(dL * dL) / (beamW * beamW)) * zMask;
    float gR = exp(-(dR * dR) / (beamW * beamW)) * zMask;

    // Illuminated footprints on PD-A (left) & PD-B (right) wells at y = 26.5, z = 37.2
    float inWellY = smoothstep(4.0, 9.0, pFloor.y) * (1.0 - smoothstep(44.0, 49.0, pFloor.y));
    float inWellX = smoothstep(cx - 34.0, cx - 29.0, pFloor.x) * (1.0 - smoothstep(cx + 29.0, cx + 34.0, pFloor.x));
    float wellMask = inWellX * inWellY;
    float spotL = exp(-dot(pFloor.xy - vec2(botL.x, 26.5), pFloor.xy - vec2(botL.x, 26.5)) / 180.0) * wellMask;
    float spotR = exp(-dot(pFloor.xy - vec2(botR.x, 26.5), pFloor.xy - vec2(botR.x, 26.5)) / 180.0) * wellMask;

    float gain = uThemeParams.x > 0.5 ? 2.4 : 1.75;
    rad += vec3(0.14, 0.80, 1.0) * (gL * 1.15 + spotL * 0.95) * gain;
    rad += vec3(1.0, 0.58, 0.12) * (gR * 1.15 + spotR * 0.95) * gain;
  }

  // Smooth fade to zero near canvas bounds (no hard cut-offs!)
  vec2 uv = gl_FragCoord.xy / max(uCanvas, vec2(1.0));
  vec2 edge = smoothstep(vec2(0.0), vec2(0.06), uv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - uv);
  fragColor = ptp_present(rad * edge.x * edge.y, 0.0);
}
`;

export function createView(): LabView<PdafParams, PdafReadouts, I18nKey> {
  let ctx: LabContext<PdafParams, PdafReadouts, I18nKey> | null = null;
  let isoLayer: IsoGlLayerHandle | null = null;
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const mountIsoLayer = () => {
    if (!ctx) return;
    const isoCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas][data-iso-gl="true"]');
    const isoPane = ctx.root.querySelector<HTMLElement>('[data-iso-camera]');
    if (!isoCanvas || !isoPane?.dataset.isoCamera || !isoPane.dataset.isoView) return;
    const cameraData = JSON.parse(isoPane.dataset.isoCamera) as IsoGlCamera;
    const view = JSON.parse(isoPane.dataset.isoView) as [number, number];
    isoLayer = createIsoGlLayer({
      hub: getGpuHub(),
      labId: 'ch3.pdaf-cdaf',
      canvas: isoCanvas,
      blend: 'screen',
      maxDpr: 1.5,
      programKey: 'ch3.pdaf-cones.v1',
      fragment: ISO_PDAF_FRAGMENT,
      view,
      camera: cameraData,
      uniforms: ['uDefocus'],
    });
  };

  const drawWaveforms = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 22;
    const padR = 16;
    const pw = Math.max(80, W - padL - padR);

    // Top half: Dual-Pixel Left (PD-A) & Right (PD-B) 1D Phase Waveforms
    const topY = 28;
    const topH = Math.max(60, Math.round(H * 0.42));

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(isEn ? 'LEFT / RIGHT PHASE SIGNALS (PD-A vs PD-B)' : '左右子像素相位波形 (PD-A vs PD-B)', 14, 18);

    const dispPx = camera.pdafDisparity_um(p.defocus_mm, 5.6) / REFERENCE_SHOT.pixelPitch_um;
    const samples = 96;
    const drawWave = (shift: number, color: string) => {
      g.beginPath();
      for (let i = 0; i < samples; i++) {
        const u = (i / (samples - 1)) * 2 - 1; // -1..1
        const s = u - shift * 0.032;
        const val = 0.85 * Math.exp(-((s + 0.18) ** 2) / 0.018)
          + 0.65 * Math.exp(-((s - 0.22) ** 2) / 0.025)
          + p.noise * 0.14 * Math.sin(i * 1.9 + shift * 5.0);
        const x = padL + (i / (samples - 1)) * pw;
        const y = topY + topH - Math.max(0.02, Math.min(1, val)) * (topH - 8);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = color;
      g.lineWidth = 2.0;
      g.stroke();
    };

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, topY, pw, topH);
    drawWave(-dispPx * 0.5, pal.cyan);
    drawWave(dispPx * 0.5, pal.amber);

    // Phase delta indicator bar
    const midX = padL + pw * 0.5;
    g.strokeStyle = Math.abs(p.defocus_mm) < 0.02 ? pal.emerald : pal.crimson;
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(midX - dispPx * 2.4, topY + 12);
    g.lineTo(midX + dispPx * 2.4, topY + 12);
    g.stroke();

    // Bottom half: CDAF Tenengrad Contrast Hill-Climbing Curve
    const botY = topY + topH + 30;
    const botH = Math.max(54, H - botY - 24);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      p.afMode === 'pdaf'
        ? (isEn ? 'PDAF: 1-STEP VECTOR LOCK (NO HUNTING)' : 'PDAF：一步算准方向与距离（零拉风箱）')
        : (isEn ? 'CDAF: CONTRAST HILL-CLIMB (MUST OVERSHOOT)' : 'CDAF：反差爬山曲线（必越峰试探）'),
      14,
      botY - 8,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, botY, pw, botH);

    // Draw symmetric Tenengrad bell curve over defocus [-0.40 .. +0.40 mm]
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const dz = -0.40 + (i / 80) * 0.80;
      const sharp = 1 / (1 + (dz / 0.09) ** 2) + p.noise * 0.08 * Math.sin(i * 1.4);
      const x = padL + (i / 80) * pw;
      const y = botY + botH - Math.max(0.05, Math.min(1, sharp)) * (botH - 10);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.emerald;
    g.lineWidth = 2;
    g.stroke();

    // Current focus position marker
    const curX = padL + ((p.defocus_mm + 0.40) / 0.80) * pw;
    const curSharp = 1 / (1 + (p.defocus_mm / 0.09) ** 2);
    const curY = botY + botH - Math.max(0.05, Math.min(1, curSharp)) * (botH - 10);
    g.fillStyle = Math.abs(p.defocus_mm) < 0.02 ? pal.emerald : pal.amber;
    g.beginPath();
    g.arc(curX, curY, 4.5, 0, Math.PI * 2);
    g.fill();

    // X labels
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(isEn ? 'Front (-0.4 mm)' : '焦前 (-0.4 mm)', padL, botY + botH + 14);
    g.textAlign = 'center';
    g.fillText('0.0 (Peak)', padL + pw * 0.5, botY + botH + 14);
    g.textAlign = 'right';
    g.fillText(isEn ? 'Back (+0.4 mm)' : '焦后 (+0.4 mm)', padL + pw, botY + botH + 14);
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      mountIsoLayer();

      const isoCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas][data-iso-gl="true"]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas, 2);

      const syncSize = () => {
        if (isoCanvas && isoLayer) {
          const r = isoCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) isoLayer.resize(r.width, r.height);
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
        if (isoCanvas) resizeObs.observe(isoCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
      }
      syncSize();
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(frame: LabFrame) {
      if (!ctx) return;
      const p = ctx.store.get();
      if (isoLayer) {
        isoLayer.draw({ uDefocus: p.defocus_mm }, frame.now * 0.001);
      }
      drawWaveforms();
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
      isoLayer = null;
    },
    async onGpuRestored() {
      mountIsoLayer();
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
      isoLayer = null;
      c2d = null;
      ctx = null;
    },
  };
}
