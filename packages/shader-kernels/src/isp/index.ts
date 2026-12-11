import type { ShaderKernelRegistry } from '../spec.ts';
import { MALVAR_KERNELS_16, malvarSample } from '../../../physics/src/isp/demosaic.ts';
import { sampleLut3d, teachingLut, tetrahedralInterpolation } from '../../../physics/src/isp/lut3d.ts';
import { evaluateIspProbe, SYNTHETIC_ISP_PARAMS } from '../../../physics/src/isp/ispPipeline.ts';
import type { Rgb } from '../../../physics/src/isp/bayer.ts';

const malvar = /* glsl */ `
const int ptp_malvar_weights[100] = int[100](${MALVAR_KERNELS_16.flat().join(', ')});

float ptp_malvar_demosaic(float taps[25], int kernel) {
  float value = 0.0;
  for (int i = 0; i < 25; ++i) value += float(ptp_malvar_weights[25 * kernel + i]) * taps[i];
  return value / 16.0;
}

int ptp_malvar_reflect(int x, int n) {
  if (n == 1) return 0;
  int period = 2 * (n - 1);
  // GLSL leaves % with a negative operand undefined.
  int p = abs(x) % period;
  return min(p, period - p);
}

vec3 ptp_malvar_demosaic(highp sampler2D raw, ivec2 pixel) {
  float taps[25];
  ivec2 size = textureSize(raw, 0);
  for (int i = 0; i < 25; ++i) {
    ivec2 p = pixel + ivec2(i % 5 - 2, i / 5 - 2);
    p = ivec2(ptp_malvar_reflect(p.x, size.x), ptp_malvar_reflect(p.y, size.y));
    taps[i] = texelFetch(raw, p, 0).r;
  }
  int phase = 2 * (pixel.y & 1) + (pixel.x & 1);
  if (phase == 0) return vec3(taps[12], ptp_malvar_demosaic(taps, 0), ptp_malvar_demosaic(taps, 3));
  if (phase == 1) return vec3(ptp_malvar_demosaic(taps, 1), taps[12], ptp_malvar_demosaic(taps, 2));
  if (phase == 2) return vec3(ptp_malvar_demosaic(taps, 2), taps[12], ptp_malvar_demosaic(taps, 1));
  return vec3(ptp_malvar_demosaic(taps, 3), ptp_malvar_demosaic(taps, 0), taps[12]);
}
`;

const tetrahedral = /* glsl */ `
vec3 ptp_tetrahedral_lut3d(vec3 corners[8], vec3 f) {
  ivec3 axis;
  if (f.r >= f.g) {
    if (f.g >= f.b) axis = ivec3(0, 1, 2);
    else if (f.r >= f.b) axis = ivec3(0, 2, 1);
    else axis = ivec3(2, 0, 1);
  } else {
    if (f.r >= f.b) axis = ivec3(1, 0, 2);
    else if (f.g >= f.b) axis = ivec3(1, 2, 0);
    else axis = ivec3(2, 1, 0);
  }
  vec3 p = corners[0];
  vec3 q = corners[1 << axis.x];
  vec3 r = corners[(1 << axis.x) | (1 << axis.y)];
  return p + f[axis.x] * (q - p) + f[axis.y] * (r - q) + f[axis.z] * (corners[7] - r);
}

vec3 ptp_tetrahedral_lut3d(highp sampler3D lut, vec3 rgb) {
  ivec3 size = textureSize(lut, 0);
  vec3 grid = clamp(rgb, 0.0, 1.0) * vec3(size - 1);
  ivec3 base = min(ivec3(floor(grid)), size - 2);
  vec3 corners[8];
  for (int i = 0; i < 8; ++i) {
    corners[i] = texelFetch(lut, base + ivec3(i & 1, (i >> 1) & 1, (i >> 2) & 1), 0).rgb;
  }
  return ptp_tetrahedral_lut3d(corners, grid - vec3(base));
}
`;

const trilinear = /* glsl */ `
vec3 ptp_lut3d_uv(highp sampler3D lut, vec3 rgb) {
  vec3 size = vec3(textureSize(lut, 0));
  return (clamp(rgb, 0.0, 1.0) * (size - 1.0) + 0.5) / size;
}

vec3 ptp_trilinear_lut3d(highp sampler3D lut, vec3 rgb) {
  ivec3 size = textureSize(lut, 0);
  vec3 grid = clamp(rgb, 0.0, 1.0) * vec3(size - 1);
  ivec3 base = min(ivec3(floor(grid)), size - 2);
  vec3 f = grid - vec3(base);
  vec3 result = vec3(0.0);
  for (int i = 0; i < 8; ++i) {
    ivec3 corner = ivec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    vec3 weight = mix(1.0 - f, f, vec3(corner));
    result += texelFetch(lut, base + corner, 0).rgb * (weight.x * weight.y * weight.z);
  }
  return result;
}
`;

// Stage 8 calls the shared display kernels. Include both the isp and display libraries.
const pipeline = /* glsl */ `
vec3 ptp_agx_tonemap(vec3 rgb);
vec3 ptp_srgb_oetf(vec3 rgb);

int ptp_isp_phase(ivec2 px) {
  return 2 * (px.y & 1) + (px.x & 1);
}

float ptp_isp_dpc(highp sampler2D raw, ivec2 px, vec2 thresholds, bool dynamicDpc) {
  vec2 center = texelFetch(raw, px, 0).rg;
  bool forced = center.g > 0.5;
  if (!dynamicDpc && !forced) return center.r;
  ivec2 size = textureSize(raw, 0);
  const ivec2 offsets[8] = ivec2[8](ivec2(-2,-2), ivec2(0,-2), ivec2(2,-2), ivec2(-2,0),
    ivec2(2,0), ivec2(-2,2), ivec2(0,2), ivec2(2,2));
  float neighbors[8];
  float sorted[8];
  bool valid[8];
  int count = 0;
  float low = 1e30, high = -1e30;
  for (int i = 0; i < 8; ++i) {
    ivec2 p = px + offsets[i];
    p = ivec2(ptp_malvar_reflect(p.x, size.x), ptp_malvar_reflect(p.y, size.y));
    vec2 sampleValue = texelFetch(raw, p, 0).rg;
    neighbors[i] = sampleValue.r;
    valid[i] = any(notEqual(p, px)) && sampleValue.g <= 0.5;
    if (valid[i]) {
      sorted[count++] = sampleValue.r;
      low = min(low, sampleValue.r);
      high = max(high, sampleValue.r);
    }
  }
  if (count == 0) return center.r;
  if (!forced && center.r - high <= max(thresholds.x, thresholds.y * high)
      && low - center.r <= max(thresholds.x, thresholds.y * low)) return center.r;
  for (int i = 1; i < count; ++i) {
    float value = sorted[i];
    int j = i;
    while (j > 0) {
      if (sorted[j - 1] <= value) break;
      sorted[j] = sorted[j - 1];
      --j;
    }
    sorted[j] = value;
  }
  float median = 0.5 * (sorted[(count - 1) / 2] + sorted[count / 2]);
  for (int i = 0; i < 8; ++i) {
    if (!valid[i]) neighbors[i] = median;
  }
  const ivec2 pairs[4] = ivec2[4](ivec2(3,4), ivec2(1,6), ivec2(0,7), ivec2(2,5));
  float best = 1e30;
  float repaired = median;
  for (int i = 0; i < 4; ++i) {
    float a = neighbors[pairs[i].x], b = neighbors[pairs[i].y];
    float gradient = abs(a - b);
    if (gradient < best) {
      best = gradient;
      repaired = 0.5 * (a + b);
    } else if (gradient == best) {
      repaired = median;
    }
  }
  return repaired;
}

float ptp_isp_lsc(highp sampler2D mesh, ivec2 px, ivec2 rawSize) {
  ivec2 size = textureSize(mesh, 0);
  vec2 grid = (vec2(px) / vec2(max(rawSize - 1, ivec2(1)))) * vec2(size - 1);
  ivec2 base = min(ivec2(floor(grid)), size - 2);
  vec2 f = grid - vec2(base);
  int phase = ptp_isp_phase(px);
  float a = texelFetch(mesh, base, 0)[phase];
  float b = texelFetch(mesh, base + ivec2(1, 0), 0)[phase];
  float c = texelFetch(mesh, base + ivec2(0, 1), 0)[phase];
  float d = texelFetch(mesh, base + ivec2(1, 1), 0)[phase];
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Input is RAW DN in R, with an optional static defect mask in G.
// Pass 1 preserves the mask in G for pass 2. Passes 1–4 return the mosaic in R.
vec4 ptp_isp_stage(int stage, ivec2 px, highp sampler2D previous, highp sampler2D mesh,
    highp sampler3D lut, vec4 black_DN, float white_DN, vec2 dpcThresholds,
    bool dynamicDpc, vec3 wb, mat3 ccm, bool trilinear, bool agx) {
  vec4 value = texelFetch(previous, px, 0);
  int phase = ptp_isp_phase(px);
  if (stage == 1) {
    float black = black_DN[phase];
    return vec4((value.r - black) / (white_DN - black), value.g, 0.0, 1.0);
  }
  if (stage == 2) return vec4(ptp_isp_dpc(previous, px, dpcThresholds, dynamicDpc), 0.0, 0.0, 1.0);
  if (stage == 3) {
    return vec4(value.r * ptp_isp_lsc(mesh, px, textureSize(previous, 0)), 0.0, 0.0, 1.0);
  }
  if (stage == 4) return vec4(value.r * wb[phase == 3 ? 2 : (phase == 0 ? 0 : 1)], 0.0, 0.0, 1.0);
  if (stage == 5) return vec4(ptp_malvar_demosaic(previous, px), 1.0);
  if (stage == 6) return vec4(ccm * value.rgb, 1.0);
  if (stage == 7) return vec4(trilinear ? ptp_trilinear_lut3d(lut, value.rgb) : ptp_tetrahedral_lut3d(lut, value.rgb), 1.0);
  vec3 linear = agx ? ptp_agx_tonemap(value.rgb) : value.rgb;
  return vec4(ptp_srgb_oetf(clamp(linear, 0.0, 1.0)), 1.0);
}
`;

export const isp: ShaderKernelRegistry = {
  ptp_malvar_demosaic: {
    id: 'ptp_malvar_demosaic', group: 'isp', glsl: malvar,
    reference: (kernel, ...taps) => malvarSample(taps, kernel as 0 | 1 | 2 | 3),
  },
  ptp_tetrahedral_lut3d: {
    id: 'ptp_tetrahedral_lut3d', group: 'isp', glsl: tetrahedral,
    reference: (r, g, b, ...values) => {
      const corners = Array.from({ length: 8 }, (_, i): Rgb => [values[3 * i]!, values[3 * i + 1]!, values[3 * i + 2]!]);
      return tetrahedralInterpolation(corners, [r!, g!, b!]);
    },
  },
  ptp_trilinear_lut3d: {
    id: 'ptp_trilinear_lut3d', group: 'isp', glsl: trilinear,
    reference: (r, g, b, ...values) => sampleLut3d({ size: 2, data: Float64Array.from(values) },
      [r!, g!, b!], 'trilinear'),
  },
  ptp_isp_stage: {
    id: 'ptp_isp_stage', group: 'isp', glsl: pipeline,
    reference: (stage, w, h, x, y, interpolate, ...raw) => {
      const p = evaluateIspProbe(raw, w!, h!, x!, y!, {
        ...SYNTHETIC_ISP_PARAMS, lut: teachingLut('teal-orange'),
        interpolation: interpolate ? 'trilinear' : 'tetrahedral',
      });
      return [p.black, p.defect, p.shading, p.balanced, p.demosaiced, p.color, p.graded, p.output][stage! - 1]!;
    },
  },
};
