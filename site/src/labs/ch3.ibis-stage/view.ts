import type { LabContext, LabFrame, LabView } from '@ptp/lab-contract';
import { getGpuHub } from '../../runtime/gpu-hub';
import { setSvgTranslate } from '../../runtime/iso-live';
import type { IsoCameraProjection } from '../../runtime/iso-gl-layer';
import type { I18nKey } from '../../i18n/zh';
import type { IbisParams, IbisReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Real-time directional motion-blur convolution of a precision optical resolution target (Siemens star + fine ruling)
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform vec2 uBlurVec; // UV-space directional shake smear vector

float targetLuminance(vec2 p) {
  // Siemens star at left-center + crisp resolution test bars on right
  vec2 starP = p - vec2(-0.34, 0.0);
  float r = length(starP);
  float ang = atan(starP.y, starP.x);
  float spokes = smoothstep(-0.12, 0.12, cos(ang * 24.0)) * smoothstep(0.06, 0.09, r) * (1.0 - smoothstep(0.56, 0.59, r));
  float ring = 1.0 - smoothstep(0.012, 0.024, abs(r - 0.58));

  // Resolution grating bars (horizontal & vertical) on right side
  float boxH = step(0.18, p.x) * step(p.x, 0.84) * step(0.08, p.y) * step(p.y, 0.52);
  float barsH = smoothstep(-0.1, 0.1, sin(p.y * 120.0)) * boxH;
  float boxV = step(0.18, p.x) * step(p.x, 0.84) * step(-0.52, p.y) * step(p.y, -0.08);
  float barsV = smoothstep(-0.1, 0.1, sin(p.x * 120.0)) * boxV;

  // Point streetlamp specular dots to highlight shake streaks
  float dot1 = exp(-dot(p - vec2(0.0, 0.52), p - vec2(0.0, 0.52)) * 900.0) * 1.6;
  float dot2 = exp(-dot(p - vec2(0.0, -0.52), p - vec2(0.0, -0.52)) * 900.0) * 1.6;

  return clamp(spokes * 0.85 + ring * 0.65 + barsH * 0.85 + barsV * 0.85 + dot1 + dot2, 0.0, 1.8);
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv - 0.5) * 1.65 * aspect;

  // 17-tap shutter motion integration along shake trajectory
  float acc = 0.0;
  for (int i = -8; i <= 8; i++) {
    float t = float(i) / 8.0;
    vec2 offset = uBlurVec * t;
    acc += targetLuminance(p + offset);
  }
  acc /= 17.0;

  vec2 edge = smoothstep(vec2(0.0), vec2(0.04), vUv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - vUv);
  vec3 tint = mix(vec3(0.92, 0.88, 0.80), vec3(0.98, 0.70, 0.24), smoothstep(0.85, 1.4, acc));
  fragColor = ptp_present(tint * acc * 1.15 * edge.x * edge.y, 0.0);
}
`;

export function createView(): LabView<IbisParams, IbisReadouts, I18nKey> {
  let ctx: LabContext<IbisParams, IbisReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let projection: IsoCameraProjection | null = null;
  let stageParts: Element[] = [];
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch3.ibis-blur.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uBlurVec: gl.getUniformLocation(program, 'uBlurVec'),
    };
  };

  const syncAnatomy = () => {
    if (!ctx || !projection) return;
    const p = ctx.store.get();
    // Counter-shift floating magnetic carrier to demonstrate sensor-shift compensation
    const dx = p.ibisOn ? Math.min(8, p.pitch_deg * 22) : 0;
    const dy = p.ibisOn ? Math.min(8, p.shift_mm * 12) : 0;
    for (const el of stageParts) {
      setSvgTranslate(el, dx, dy, 0, projection);
    }
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const isoPane = ctx.root.querySelector<HTMLElement>('[data-iso-projection]');
      if (isoPane?.dataset.isoProjection) {
        projection = JSON.parse(isoPane.dataset.isoProjection) as IsoCameraProjection;
      }
      stageParts = Array.from(ctx.root.querySelectorAll('[data-part^="stage."]'));

      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      if (glCanvas && ctx.surface && typeof ResizeObserver !== 'undefined') {
        const syncSize = () => {
          const r = glCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            ctx?.surface?.resize(r.width, r.height);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        resizeObs = new ResizeObserver(syncSize);
        resizeObs.observe(glCanvas);
        syncSize();
      }
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx?.surface || !program || !ctx.surface.begin()) return;
      syncAnatomy();
      const r = ctx.store.readouts();
      const blurUv = Math.min(0.28, (r.blurPx / 140) * 0.24);
      const gl = ctx.surface.gl;
      gl.useProgram(program);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uBlurVec) gl.uniform2f(locs.uBlurVec, blurUv * 0.35, blurUv);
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
