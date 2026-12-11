import type { ShaderKernelRegistry } from '../spec.ts';
import { MALVAR_KERNELS_16, malvarSample } from '../../../physics/src/isp/demosaic.ts';
import { tetrahedralInterpolation } from '../../../physics/src/isp/lut3d.ts';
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
  int p = (x + period) % period;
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
};
