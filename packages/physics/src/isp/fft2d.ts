import { checkRaster } from './bayer.ts';

export interface ComplexSpectrum {
  re: Float64Array;
  im: Float64Array;
}

interface FftPlan {
  order: Uint32Array;
  cos: Float64Array;
  sin: Float64Array;
}

const plans = new Map<number, FftPlan>();

function plan(size: number): FftPlan {
  const existing = plans.get(size);
  if (existing) return existing;
  const order = new Uint32Array(size);
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let i = 1; i < size; i++) order[i] = (order[i >> 1]! >> 1) | ((i & 1) * (size >> 1));
  for (let i = 0; i < cos.length; i++) {
    const angle = -2 * Math.PI * i / size;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }
  const result = { order, cos, sin };
  if (plans.size === 12) plans.delete(plans.keys().next().value!);
  plans.set(size, result);
  return result;
}

function transformLine(
  { re, im }: ComplexSpectrum, start: number, stride: number, fft: FftPlan, inverse: boolean,
): void {
  const size = fft.order.length;
  for (let i = 0; i < size; i++) {
    const reversed = fft.order[i]!;
    if (reversed <= i) continue;
    const a = start + i * stride;
    const b = start + reversed * stride;
    const real = re[a]!;
    const imag = im[a]!;
    re[a] = re[b]!;
    im[a] = im[b]!;
    re[b] = real;
    im[b] = imag;
  }
  for (let span = 2; span <= size; span *= 2) {
    const half = span / 2;
    for (let block = 0; block < size; block += span) {
      for (let j = 0; j < half; j++) {
        const a = start + (block + j) * stride;
        const b = a + half * stride;
        const twiddle = j * size / span;
        const c = fft.cos[twiddle]!;
        const s = inverse ? -fft.sin[twiddle]! : fft.sin[twiddle]!;
        const r = c * re[b]! - s * im[b]!;
        const i = s * re[b]! + c * im[b]!;
        re[b] = re[a]! - r;
        im[b] = im[a]! - i;
        re[a] = re[a]! + r;
        im[a] = im[a]! + i;
      }
    }
  }
}

const powerOfTwo = (n: number) => Number.isInteger(Math.log2(n));

/** Forward unnormalized DFT or inverse normalized DFT, in place, row major. */
export function transformFft2d(spectrum: ComplexSpectrum, w_px: number, h_px: number, inverse = false): void {
  checkRaster(spectrum.re, w_px, h_px);
  checkRaster(spectrum.im, w_px, h_px);
  if (!powerOfTwo(w_px) || !powerOfTwo(h_px)) throw new RangeError('FFT_SHAPE');
  const widthPlan = plan(w_px);
  const heightPlan = plan(h_px);
  for (let y = 0; y < h_px; y++) transformLine(spectrum, y * w_px, 1, widthPlan, inverse);
  for (let x = 0; x < w_px; x++) transformLine(spectrum, x, w_px, heightPlan, inverse);
  if (inverse) {
    const size = w_px * h_px;
    for (let i = 0; i < size; i++) {
      spectrum.re[i] = spectrum.re[i]! / size;
      spectrum.im[i] = spectrum.im[i]! / size;
    }
  }
}

/** Zero-pad to powers of two and place DC at the center of the returned raster. */
export function fft2dMagnitude(samples: ArrayLike<number>, w_px: number, h_px: number) {
  checkRaster(samples, w_px, h_px);
  const width = 2 ** Math.ceil(Math.log2(w_px));
  const height = 2 ** Math.ceil(Math.log2(h_px));
  const re = new Float64Array(width * height);
  const im = new Float64Array(re.length);
  for (let y = 0; y < h_px; y++) {
    for (let x = 0; x < w_px; x++) re[y * width + x] = samples[y * w_px + x]!;
  }
  transformFft2d({ re, im }, width, height);
  const magnitude = new Float64Array(re.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = ((y + (height >> 1)) % height) * width + (x + (width >> 1)) % width;
      magnitude[y * width + x] = Math.hypot(re[i]!, im[i]!) / samples.length;
    }
  }
  return { magnitude, w_px: width, h_px: height };
}
