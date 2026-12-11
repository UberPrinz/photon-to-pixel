import {
  cie1931At_nm, MACBETH_REFLECTANCE, spectralSample_nm, STANDARD_ILLUMINANTS, type Tristimulus,
} from '../data/spectral.ts';
import { spectrumToTristimulus } from '../optics/hvsColorimetry.ts';

function assertDimensions(width_px: number, height_px: number): void {
  if (!Number.isSafeInteger(width_px) || !Number.isSafeInteger(height_px)
      || width_px <= 0 || height_px <= 0) throw new RangeError('PATTERN_DIMENSIONS');
}

type LumaSample = (x_px: number, y_px: number) => number;

function lumaPattern(width_px: number, height_px: number, sample: LumaSample, samplesPerAxis: number): Float32Array {
  assertDimensions(width_px, height_px);
  if (!Number.isSafeInteger(samplesPerAxis) || samplesPerAxis < 1) throw new RangeError('PATTERN_SUPERSAMPLING');
  const values = new Float32Array(width_px * height_px);
  for (let y = 0; y < height_px; y += 1) {
    for (let x = 0; x < width_px; x += 1) {
      let sum = 0;
      for (let sy = 0; sy < samplesPerAxis; sy += 1) {
        for (let sx = 0; sx < samplesPerAxis; sx += 1) {
          sum += sample(x + (sx + .5) / samplesPerAxis, y + (sy + .5) / samplesPerAxis);
        }
      }
      values[y * width_px + x] = sum / samplesPerAxis ** 2;
    }
  }
  return values;
}

function rgbPattern(width_px: number, height_px: number, sample: (x_px: number, y_px: number) => Tristimulus) {
  assertDimensions(width_px, height_px);
  const values = new Float32Array(width_px * height_px * 3);
  for (let y = 0; y < height_px; y += 1) {
    for (let x = 0; x < width_px; x += 1) {
      values.set(sample(x, y), (y * width_px + x) * 3);
    }
  }
  return values;
}

/** Scene-linear, one sample per pixel in the output. Spokes counts black/white pairs. */
export function siemensStar(width_px: number, height_px: number, spokes = 72, samplesPerAxis = 2): Float32Array {
  return lumaPattern(width_px, height_px, (x, y) => {
    const dx = x - width_px / 2;
    const dy = y - height_px / 2;
    return dx === 0 && dy === 0 ? .5 : .5 + .5 * Math.cos(spokes * Math.atan2(dy, dx));
  }, samplesPerAxis);
}

/** Angle of the edge normal measured from +x; 0 gives a vertical edge. */
export function slantedEdge(width_px: number, height_px: number, angle_deg = 5, samplesPerAxis = 4): Float32Array {
  const theta = angle_deg * Math.PI / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return lumaPattern(width_px, height_px, (x, y) =>
    Number((x - width_px / 2) * cos + (y - height_px / 2) * sin >= 0), samplesPerAxis);
}

export function slantedGrating(
  width_px: number, height_px: number, angle_deg = 5, start_cycles_px = .02, end_cycles_px = .48, samplesPerAxis = 2,
): Float32Array {
  const theta = angle_deg * Math.PI / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const span_px = width_px * Math.abs(cos) + height_px * Math.abs(sin);
  return lumaPattern(width_px, height_px, (x, y) => {
    const d = (x - width_px / 2) * cos + (y - height_px / 2) * sin + span_px / 2;
    const cycles = d * (start_cycles_px + .5 * (end_cycles_px - start_cycles_px) * d / span_px);
    return .5 + .5 * Math.cos(2 * Math.PI * cycles);
  }, samplesPerAxis);
}

export function grayRamp(width_px: number, height_px: number): Float32Array {
  return lumaPattern(width_px, height_px, x => width_px === 1 ? 0 : (x - .5) / (width_px - 1), 1);
}

export function bayerRggbChannel(x_px: number, y_px: number): 0 | 1 | 2 {
  return ((x_px & 1) + (y_px & 1)) as 0 | 1 | 2;
}

/** RGB-interleaved linear buffer or a single-channel neutral target. Origin offsets preserve CFA phase on crops. */
export function sampleBayerRggb(
  image: ArrayLike<number>, width_px: number, height_px: number, originX_px = 0, originY_px = 0,
): Float32Array {
  assertDimensions(width_px, height_px);
  const size = width_px * height_px;
  if (image.length === size) return Float32Array.from(image);
  if (image.length !== 3 * size) throw new RangeError('PATTERN_RGB_SIZE');
  const values = new Float32Array(size);
  for (let y = 0; y < height_px; y += 1) {
    for (let x = 0; x < width_px; x += 1) {
      const pixel = y * width_px + x;
      values[pixel] = image[3 * pixel + bayerRggbChannel(x + originX_px, y + originY_px)]!;
    }
  }
  return values;
}

export function macbethPatchXyz(illuminant: keyof typeof STANDARD_ILLUMINANTS = 'D65'): readonly Tristimulus[] {
  const incident = (wavelength_nm: number) => spectralSample_nm(STANDARD_ILLUMINANTS[illuminant], wavelength_nm);
  const start_nm = 380;
  const end_nm = 730;
  const white = spectrumToTristimulus(incident, cie1931At_nm, start_nm, end_nm, 1);
  return MACBETH_REFLECTANCE.map(samples => {
    const table = { start_nm, step_nm: 10, channels: 1, samples };
    const xyz = spectrumToTristimulus(
      wavelength_nm => incident(wavelength_nm) * spectralSample_nm(table, wavelength_nm),
      cie1931At_nm, start_nm, end_nm, 1,
    );
    return [xyz[0] / white[1], xyz[1] / white[1], xyz[2] / white[1]];
  });
}

/** Scene-linear sRGB primaries, D65 white. Alternate lights preserve their color cast. */
export function macbethColorChecker(
  width_px: number, height_px: number, illuminant: keyof typeof STANDARD_ILLUMINANTS = 'D65',
): Float32Array {
  const colors = macbethPatchXyz(illuminant).map(([X, Y, Z]): Tristimulus => [
    Math.max(0, 3.24096994 * X - 1.53738318 * Y - .49861076 * Z),
    Math.max(0, -.96924364 * X + 1.8759675 * Y + .04155506 * Z),
    Math.max(0, .05563008 * X - .20397696 * Y + 1.05697151 * Z),
  ]);
  return rgbPattern(width_px, height_px, (x, y) => {
    const col = Math.floor((x + .5) * 6 / width_px);
    const row = Math.floor((y + .5) * 4 / height_px);
    return colors[row * 6 + col]!;
  });
}

/** Scene-linear RGB. Tubes combine bright cores with a weaker broad halo. */
export function hdrNeonScene(width_px: number, height_px: number): Float32Array {
  return rgbPattern(width_px, height_px, (x, y) => {
    const u = (x + .5) / width_px;
    const v = (y + .5) / height_px;
    const tube = (center: number, slope: number) => {
      const d = Math.hypot(v - center - slope * (u - .5), Math.max(0, Math.abs(u - .5) - .37));
      return Math.exp(-.5 * (d / .010) ** 2) + .045 * Math.exp(-.5 * (d / .045) ** 2);
    };
    const red = tube(.31, .14);
    const blue = tube(.64, -.11);
    const ambient = .006 + .009 * v;
    return [ambient + 20 * red + .11 * blue, ambient + .5 * red + .2 * blue, ambient + .2 * red + 28 * blue];
  });
}

// Repeated element of a 5×7 bitmap font. One-pixel strokes stress subsampled chroma.
const CHROMA_GLYPHS = [
  ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
] as const;

/** Byte RGB red background and blue text, with mixed alignment against the 2×2 chroma grid. */
export function chroma420Target(width_px: number, height_px: number): Uint8Array {
  assertDimensions(width_px, height_px);
  const rgb = new Uint8Array(width_px * height_px * 3);
  for (let y = 0; y < height_px; y += 1) {
    for (let x = 0; x < width_px; x += 1) {
      const textX = (x + Math.floor(y / 9)) % 25;
      const letter = CHROMA_GLYPHS[Math.floor(textX / 6)];
      const blue = letter?.[y % 9]?.[textX % 6] === '1';
      rgb[(y * width_px + x) * 3 + (blue ? 2 : 0)] = 255;
    }
  }
  return rgb;
}
