import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { getGpuHub } from '../../runtime/gpu-hub';
import type { I18nKey } from '../../i18n/zh';
import type { SpecimenAiryParams, SpecimenAiryReadouts } from './manifest';

const VERTEX_SHADER = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uWavelength;
uniform float uFNumber;
uniform float uGain;
uniform float uPair;

// Smooth spectral wavelength (nm) -> linear RGB approximation (Bruton / Wyman style)
vec3 spectralLinearRgb(float nm) {
  float t = clamp((nm - 380.0) / 320.0, 0.0, 1.0);
  float r = smoothstep(0.45, 0.68, t) + 0.28 * (1.0 - smoothstep(0.0, 0.22, t));
  float g = smoothstep(0.14, 0.42, t) * (1.0 - smoothstep(0.68, 0.94, t));
  float b = (1.0 - smoothstep(0.28, 0.55, t)) * smoothstep(0.0, 0.12, t);
  vec3 c = max(vec3(r, g, b), vec3(0.02));
  return pow(c, vec3(2.2));
}

// High-accuracy J1(x)/x approximation for Airy pattern I(x) = [2*J1(x)/x]^2
float besselJ1OverX(float x) {
  float ax = abs(x);
  if (ax < 3.0) {
    float y = (ax / 3.0);
    float y2 = y * y;
    return 0.5
      - 0.56249985 * y2
      + 0.21093573 * y2 * y2
      - 0.03954289 * y2 * y2 * y2
      + 0.00443319 * pow(y2, 4.0)
      - 0.00031761 * pow(y2, 5.0)
      + 0.00001109 * pow(y2, 6.0);
  }
  float z = 3.0 / ax;
  float z2 = z * z;
  float f1 = 0.79788456 + 0.00000156 * z + 0.01659667 * z2
           + 0.00017105 * z2 * z - 0.00249511 * z2 * z2
           + 0.00113653 * z2 * z2 * z - 0.00020033 * pow(z2, 3.0);
  float theta1 = ax - 2.35619449 + 0.12499612 * z + 0.00005650 * z2
               - 0.00637879 * z2 * z + 0.00074348 * z2 * z2
               + 0.00079824 * z2 * z2 * z - 0.00029166 * pow(z2, 3.0);
  return (f1 * cos(theta1)) / pow(ax, 1.5);
}

float airyIntensity(vec2 p_um, float r1_um) {
  float r = length(p_um);
  // First zero of J1(x) is at x = 3.83170597
  float x = 3.83170597 * (r / max(r1_um, 0.2));
  float a = 2.0 * besselJ1OverX(x);
  return a * a;
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  // 28 um total vertical field of view on sensor plane (shows 4.3 um pixel grid clearly)
  vec2 p_um = (vUv - 0.5) * 28.0 * aspect;

  float lambda_um = uWavelength * 0.001;
  float r1_um = 1.21967 * lambda_um * uFNumber;

  float I = 0.0;
  if (uPair > 0.5) {
    float sep = r1_um * 1.0; // Exact Rayleigh separation
    I = airyIntensity(p_um - vec2(sep * 0.5, 0.0), r1_um)
      + airyIntensity(p_um + vec2(sep * 0.5, 0.0), r1_um);
  } else {
    I = airyIntensity(p_um, r1_um);
  }

  // Soft boost to reveal diffraction rings while staying physically monotonic
  float exposure = pow(2.0, uGain);
  float ringLift = uThemeParams.x > 0.5
    ? pow(max(I, 0.0), 0.35) * 0.30 * exposure
    : pow(max(I, 0.0), 0.42) * 0.16 * exposure;
  float fieldVal = I * exposure + ringLift;

  // Sensor 4.3 um pixel pitch reference reticle
  vec2 grid = abs(fract((p_um / 4.3) + 0.5) - 0.5) * 4.3;
  float pxUm = 28.0 / max(uRes.y, 1.0);
  float gridLine = 1.0 - smoothstep(0.0, pxUm * 1.15, min(grid.x, grid.y));

  // Crosshair optical axis + first dark ring indicator circle
  float axisLine = (1.0 - smoothstep(0.0, pxUm * 1.1, abs(p_um.x))) * 0.35
                 + (1.0 - smoothstep(0.0, pxUm * 1.1, abs(p_um.y))) * 0.35;
  float ringDist = abs(length(p_um) - r1_um);
  float ringMark = (1.0 - smoothstep(0.0, pxUm * 1.35, ringDist)) * (1.0 - uPair * 0.7);

  // Soft spatial envelope so canvas edges fade cleanly to zero
  vec2 edge = smoothstep(vec2(0.0), vec2(0.06), vUv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - vUv);
  float vignette = edge.x * edge.y;

  vec3 spec = spectralLinearRgb(uWavelength);
  vec3 radiance = spec * fieldVal * vignette;

  // Present primary optical field through shared Dark/Light ink contract
  vec4 optical = ptp_present(radiance, 0.0);

  // Subtle precision sensor pixel grid & Airy r1 ring gauge
  vec3 guideCol = uThemeParams.x > 0.5
    ? vec3(0.32, 0.29, 0.25)
    : vec3(0.55, 0.62, 0.74);
  float guideAlpha = clamp(gridLine * 0.14 + axisLine * 0.22, 0.0, 0.35);
  vec4 guide = vec4(guideCol * guideAlpha, guideAlpha);

  vec3 ringCol = uThemeParams.x > 0.5
    ? vec3(0.66, 0.32, 0.0)
    : vec3(0.96, 0.65, 0.14);
  float ringAlpha = ringMark * 0.55;
  vec4 ring = vec4(ringCol * ringAlpha, ringAlpha);

  fragColor = ptp_over(ring, ptp_over(optical, guide));
}
`;

export function createView(): LabView<SpecimenAiryParams, SpecimenAiryReadouts, I18nKey> {
  let ctx: LabContext<SpecimenAiryParams, SpecimenAiryReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('specimen.airy-field.v1', {
      vs: VERTEX_SHADER,
      fs: FRAGMENT_SHADER,
      libs: ['ink'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uWavelength: gl.getUniformLocation(program, 'uWavelength'),
      uFNumber: gl.getUniformLocation(program, 'uFNumber'),
      uGain: gl.getUniformLocation(program, 'uGain'),
      uPair: gl.getUniformLocation(program, 'uPair'),
    };
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();

      const canvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      if (canvas && ctx.surface && typeof ResizeObserver !== 'undefined') {
        const syncSize = () => {
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            ctx?.surface?.resize(rect.width, rect.height);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        resizeObs = new ResizeObserver(syncSize);
        resizeObs.observe(canvas);
        syncSize();
      }

      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
      dirty = true;
      ctx.requestFrame();
    },

    render(_frame: LabFrame) {
      if (!ctx?.surface || !program) return;
      const surface = ctx.surface;
      if (!surface.begin()) return;
      const gl = surface.gl;
      const p = ctx.store.get();

      gl.useProgram(program);
      if (locs.uRes) gl.uniform2f(locs.uRes, surface.width, surface.height);
      if (locs.uWavelength) gl.uniform1f(locs.uWavelength, p.wavelength_nm);
      if (locs.uFNumber) gl.uniform1f(locs.uFNumber, p.fNumber);
      if (locs.uGain) gl.uniform1f(locs.uGain, p.gain_ev);
      if (locs.uPair) gl.uniform1f(locs.uPair, p.mode === 'pair' ? 1.0 : 0.0);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      surface.end();
      dirty = false;
    },

    needsFrame() {
      return dirty;
    },

    onTheme(_theme: ThemeMode) {
      dirty = true;
      ctx?.requestFrame();
    },

    setReducedMotion(_on: boolean) {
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
      unsubscribe = null;
      resizeObs?.disconnect();
      resizeObs = null;
      program = null;
      ctx = null;
    },
  };
}
