import type { LabContext, LabFrame, LabView } from '@ptp/lab-contract';
import { getGpuHub } from '../../runtime/gpu-hub';
import type { I18nKey } from '../../i18n/zh';
import type { SeidelParams, SeidelReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Left half: Pupil Wavefront OPD Interferogram via @ptp/shader-kernels ptp_seidel_opd
// Right half: Live aberrated star point-spread function (Coma seagull, Spherical halo, Astigmatic cross + LoCA fringe)
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uSph;
uniform float uComa;
uniform float uAstig;
uniform float uApo;

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  float split = 0.5;

  // Divider line
  float divD = abs(vUv.x - split) * uRes.x;
  float divLine = 1.0 - smoothstep(0.5, 1.5, divD);

  vec3 rad = vec3(0.0);
  float guideAlpha = 0.0;

  if (vUv.x < split) {
    // Left: Pupil Wavefront OPD heatmap + Twyman-Green interference fringes
    vec2 localUv = vec2(vUv.x / split, vUv.y);
    vec2 subAspect = vec2((uRes.x * split) / max(uRes.y, 1.0), 1.0);
    vec2 q = (localUv - 0.5) * 2.4 * subAspect;
    float r = length(q);
    float mask = 1.0 - smoothstep(0.98, 1.02, r);
    float ring = 1.0 - smoothstep(0.015, 0.03, abs(r - 1.0));

    float opd = ptp_seidel_opd(q.x, q.y, 0.85, uSph, uComa, uAstig, 0.0, 0.0);
    float fringes = 0.5 + 0.5 * cos(6.2831853 * opd / 0.55);
    vec3 heat = mix(vec3(0.18, 0.62, 1.0), vec3(1.0, 0.58, 0.14), clamp(0.5 + opd * 0.45, 0.0, 1.0));
    rad = heat * (0.35 + 0.85 * fringes) * mask;
    guideAlpha = ring * 0.45;
  } else {
    // Right: Geometric + Wavefront PSF density accumulated from 196 pupil sub-rays (analytical gradient of ptp_seidel_opd!)
    vec2 localUv = vec2((vUv.x - split) / (1.0 - split), vUv.y);
    vec2 subAspect = vec2((uRes.x * (1.0 - split)) / max(uRes.y, 1.0), 1.0);
    vec2 img = (localUv - 0.5) * 6.4 * subAspect;

    vec3 psf = vec3(0.0);
    float eps = 0.02;
    float chromaSpread = mix(0.24, 0.03, uApo);
    for (int iy = -4; iy <= 4; iy++) {
      for (int ix = -4; ix <= 4; ix++) {
        vec2 pup = vec2(float(ix), float(iy)) / 4.2;
        if (dot(pup, pup) > 1.0) continue;
        // Ray transverse aberration is proportional to gradient of wavefront OPD!
        float w0 = ptp_seidel_opd(pup.x, pup.y, 0.85, uSph, uComa, uAstig, 0.0, 0.0);
        float wx = ptp_seidel_opd(pup.x + eps, pup.y, 0.85, uSph, uComa, uAstig, 0.0, 0.0);
        float wy = ptp_seidel_opd(pup.x, pup.y + eps, 0.85, uSph, uComa, uAstig, 0.0, 0.0);
        vec2 grad = vec2(wx - w0, wy - w0) / eps;

        vec2 rayG = grad * 0.48;
        vec2 rayR = rayG - pup * chromaSpread * 0.55;
        vec2 rayB = rayG + pup * chromaSpread * 1.15;

        float sig = 0.16;
        psf.r += exp(-dot(img - rayR, img - rayR) / (2.0 * sig * sig));
        psf.g += exp(-dot(img - rayG, img - rayG) / (2.0 * sig * sig));
        psf.b += exp(-dot(img - rayB, img - rayB) / (2.0 * sig * sig));
      }
    }
    rad = psf * (uThemeParams.x > 0.5 ? 0.24 : 0.095);
    float crossHair = (1.0 - smoothstep(0.0, 0.035, min(abs(img.x), abs(img.y)))) * 0.22;
    guideAlpha = crossHair;
  }

  vec2 edge = smoothstep(vec2(0.0), vec2(0.04), vUv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - vUv);
  vec4 optical = ptp_present(rad * edge.x * edge.y, 0.0);
  vec3 gCol = uThemeParams.x > 0.5 ? vec3(0.32, 0.29, 0.25) : vec3(0.55, 0.62, 0.74);
  float ga = clamp(guideAlpha + divLine * 0.35, 0.0, 0.55);
  fragColor = ptp_over(optical, vec4(gCol * ga, ga));
}
`;

export function createView(): LabView<SeidelParams, SeidelReadouts, I18nKey> {
  let ctx: LabContext<SeidelParams, SeidelReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch2.seidel-psf.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'optics'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uSph: gl.getUniformLocation(program, 'uSph'),
      uComa: gl.getUniformLocation(program, 'uComa'),
      uAstig: gl.getUniformLocation(program, 'uAstig'),
      uApo: gl.getUniformLocation(program, 'uApo'),
    };
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const canvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      if (canvas && ctx.surface && typeof ResizeObserver !== 'undefined') {
        const syncSize = () => {
          const r = canvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            ctx?.surface?.resize(r.width, r.height);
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
    },
    render(_frame: LabFrame) {
      if (!ctx?.surface || !program || !ctx.surface.begin()) return;
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const effSph = p.asphere ? p.spherical_um * 0.12 : p.spherical_um;
      gl.useProgram(program);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uSph) gl.uniform1f(locs.uSph, effSph);
      if (locs.uComa) gl.uniform1f(locs.uComa, p.coma_um);
      if (locs.uAstig) gl.uniform1f(locs.uAstig, p.astigmatism_um);
      if (locs.uApo) gl.uniform1f(locs.uApo, p.glassPair === 'apo' ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.surface.end();
      dirty = false;
    },
    needsFrame() {
      return dirty;
    },
    onTheme() {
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
      resizeObs?.disconnect();
      program = null;
      ctx = null;
    },
  };
}
