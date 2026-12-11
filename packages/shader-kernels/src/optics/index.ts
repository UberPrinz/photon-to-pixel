import { circularMtf, airyIntensityAtPhase, sampleAiryLut1D } from '../../../physics/src/optics/diffractionMtf.ts';
import { naturalVignetting } from '../../../physics/src/optics/doubleGauss.ts';
import { fresnelDielectric } from '../../../physics/src/optics/fresnel.ts';
import { wavelengthToXyzWyman, WYMAN_LOBES } from '../../../physics/src/optics/hvsColorimetry.ts';
import { sampleSeidelPsfGrid, seidelOpd_um } from '../../../physics/src/optics/seidel.ts';
import type { ShaderKernelRegistry, ShaderKernelSpec } from '../spec.ts';

const wymanChannels = WYMAN_LOBES.map(lobes => lobes.map(([gain, center, left, right]) =>
  `ptp_wyman_lobe(nm, ${gain}, ${center.toFixed(1)}, ${left}, ${right})`).join(' + '));

const wyman = `
float ptp_wyman_lobe(float nm, float gain, float center, float left, float right) {
  float t = (nm - center) * (nm < center ? left : right);
  return gain * exp(-0.5 * t * t);
}

vec3 ptp_wavelength_to_xyz_wyman(float nm) {
  return vec3(
    ${wymanChannels.join(',\n    ')}
  );
}
`;

const airy = `
// J1 rational approximation on [0, 8), then the oscillatory asymptotic form.
float ptp_bessel_j1_positive(float x) {
  if (x < 8.0) {
    float y = x * x;
    float numerator = 72362614232.0 + y * (-7895059235.0 + y * (242396853.1 +
      y * (-2972611.439 + y * (15704.48260 - 30.16036606 * y))));
    float denominator = 144725228442.0 + y * (2300535178.0 + y * (18583304.74 +
      y * (99447.43394 + y * (376.9991397 + y))));
    return x * (numerator / denominator);
  }
  float z = 8.0 / x;
  float y = z * z;
  float p = 1.0 + y * (0.00183105 + y * (-0.00003516396496 +
    y * (0.000002457520174 - 0.000000240337019 * y)));
  float q = 0.04687499995 + y * (-0.0002002690873 + y * (0.000008449199096 +
    y * (-0.00000088228987 + 0.000000105787412 * y)));
  float s = sin(x);
  float c = cos(x);
  return (p * (s - c) + z * q * (s + c)) * sqrt(0.3183098861837907 / x);
}
float ptp_airy_intensity(float phase_rad) {
  float x = abs(phase_rad);
  if (x < 0.0001) return 1.0;
  float amplitude = 2.0 * ptp_bessel_j1_positive(x) / x;
  return amplitude * amplitude;
}
`;

const circular = `
float ptp_circular_mtf(float normalizedFrequency) {
  float u = abs(normalizedFrequency);
  if (u >= 1.0) return 0.0;
  float delta = 1.0 - u;
  if (delta < 0.01) {
    return 1.800632632314212 * delta * sqrt(delta)
      * (0.666666666666667 - delta * (0.1 + delta * (0.008928571428571 + delta / 576.0)));
  }
  return 0.6366197723675813 * (acos(u) - u * sqrt((1.0 - u) * (1.0 + u)));
}
`;

const airyLut = `
float ptp_airy_lut(highp sampler2D lut, float radiusX, float maxRadiusX) {
  float r = abs(radiusX);
  if (r > maxRadiusX) return 0.0;
  int size = textureSize(lut, 0).x;
  float grid = (r / maxRadiusX) * float(size - 1);
  int i = min(int(floor(grid)), size - 2);
  return mix(texelFetch(lut, ivec2(i, 0), 0).r, texelFetch(lut, ivec2(i + 1, 0), 0).r, grid - float(i));
}
`;

const seidelPsf = `
vec3 ptp_seidel_psf_lut(highp sampler2D lut, vec2 imagePosition, float maxRadius) {
  if (any(greaterThan(abs(imagePosition), vec2(maxRadius)))) return vec3(0.0);
  ivec2 size = textureSize(lut, 0);
  vec2 grid = (0.5 * (imagePosition / maxRadius + 1.0)) * vec2(size - 1);
  ivec2 base = min(ivec2(floor(grid)), size - 2);
  vec2 f = grid - vec2(base);
  vec3 a = texelFetch(lut, base, 0).rgb;
  vec3 b = texelFetch(lut, base + ivec2(1, 0), 0).rgb;
  vec3 c = texelFetch(lut, base + ivec2(0, 1), 0).rgb;
  vec3 d = texelFetch(lut, base + ivec2(1, 1), 0).rgb;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

const seidel = `
float ptp_seidel_opd(float x, float y, float field, float spherical_um, float coma_um,
    float astigmatism_um, float fieldCurvature_um, float distortion_um) {
  float rho2 = x * x + y * y;
  float hx = field * x;
  return spherical_um * rho2 * rho2 + coma_um * hx * rho2 + astigmatism_um * hx * hx
    + fieldCurvature_um * field * field * rho2 + distortion_um * field * field * hx;
}
`;

const fresnel = `
vec3 ptp_fresnel_dielectric(float angle_deg, float ni, float nt) {
  if (ni == nt) return vec3(0.0);
  float angle = radians(angle_deg);
  float st = ni * sin(angle) / nt;
  if (abs(st) >= 1.0) return vec3(1.0);
  float ci = cos(angle);
  float ct = sqrt(1.0 - st * st);
  float rs = (ni * ci - nt * ct) / (ni * ci + nt * ct);
  float rp = (nt * ci - ni * ct) / (nt * ci + ni * ct);
  return vec3(rs * rs, rp * rp, 0.5 * (rs * rs + rp * rp));
}
`;

const vignetting = `
float ptp_natural_vignetting(float field_deg) {
  float c = cos(radians(field_deg));
  float c2 = c * c;
  return c2 * c2;
}
`;

const kernels: readonly ShaderKernelSpec[] = [
  { id: 'ptp_wavelength_to_xyz_wyman', group: 'optics', glsl: wyman, reference: wavelengthToXyzWyman },
  { id: 'ptp_airy_intensity', group: 'optics', glsl: airy, reference: airyIntensityAtPhase },
  { id: 'ptp_airy_lut', group: 'optics', glsl: airyLut,
    reference: (radiusX = 0, maxRadiusX = 32, ...lut) => sampleAiryLut1D(lut, radiusX, maxRadiusX) },
  { id: 'ptp_seidel_psf_lut', group: 'optics', glsl: seidelPsf,
    reference: (x = 0, y = 0, maxRadius = 4, ...grid) => [sampleSeidelPsfGrid(grid, x, y, maxRadius), 0, 0] },
  { id: 'ptp_circular_mtf', group: 'optics', glsl: circular, reference: circularMtf },
  { id: 'ptp_natural_vignetting', group: 'optics', glsl: vignetting, reference: naturalVignetting },
  { id: 'ptp_fresnel_dielectric', group: 'optics', glsl: fresnel, reference: (angle = 0, ni = 1, nt = 1) => {
    const { Rs, Rp, Ravg } = fresnelDielectric(angle, ni, nt);
    return [Rs, Rp, Ravg];
  } },
  { id: 'ptp_seidel_opd', group: 'optics', glsl: seidel,
    reference: (x = 0, y = 0, field = 0, spherical_um = 0, coma_um = 0,
      astigmatism_um = 0, fieldCurvature_um = 0, distortion_um = 0) =>
      seidelOpd_um(x, y, field, { spherical_um, coma_um, astigmatism_um, fieldCurvature_um, distortion_um }) },
];

export const optics: ShaderKernelRegistry = Object.fromEntries(kernels.map(kernel => [kernel.id, kernel]));
