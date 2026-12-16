const DRAW_STRIDE = 0x9e3779b9;

function uniform(seed: number, draw: number): number {
  let bits = (seed + Math.imul(draw, DRAW_STRIDE)) >>> 0;
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  bits ^= bits >>> 16;
  return ((bits >>> 9) + .5) / 8388608;
}

function gaussian(seed: number, draw: number): number {
  return Math.sqrt(-2 * Math.log(uniform(seed, draw))) * Math.cos(2 * Math.PI * uniform(seed, draw + 1));
}

/** Electron sample before black level, clipping and quantization. */
export function hashShotReadNoise_e(mean_e: number, readNoise_e: number, seed: number): number {
  let shot_e: number;
  if (mean_e <= 16) {
    const sample = uniform(seed, 0);
    let probability = Math.exp(-mean_e);
    let cdf = probability;
    shot_e = 0;
    while (sample > cdf && shot_e < 64) {
      shot_e += 1;
      probability *= mean_e / shot_e;
      cdf += probability;
    }
  } else {
    shot_e = Math.max(0, Math.round(mean_e + Math.sqrt(mean_e) * gaussian(seed, 0)));
  }
  return shot_e + readNoise_e * gaussian(seed, 2);
}

export const HASH_SHOT_READ_NOISE = `
float ptp_noise_uniform(uint seed, uint draw) {
  uint bits = seed + draw * 0x9e3779b9u;
  bits = (bits ^ (bits >> 16u)) * 0x7feb352du;
  bits = (bits ^ (bits >> 15u)) * 0x846ca68bu;
  bits ^= bits >> 16u;
  return (float(bits >> 9u) + 0.5) / 8388608.0;
}

float ptp_noise_gaussian(uint seed, uint draw) {
  return sqrt(-2.0 * log(ptp_noise_uniform(seed, draw)))
    * cos(6.283185307179586 * ptp_noise_uniform(seed, draw + 1u));
}

float ptp_hash_shot_read_noise(float mean_e, float readNoise_e, uint seed) {
  float shot_e = 0.0;
  if (mean_e <= 16.0) {
    float p = exp(-mean_e);
    float cdf = p;
    float sampleValue = ptp_noise_uniform(seed, 0u);
    for (int i = 1; i <= 64; ++i) {
      if (sampleValue <= cdf) break;
      shot_e = float(i);
      p *= mean_e / shot_e;
      cdf += p;
    }
  } else {
    shot_e = max(0.0, floor(mean_e + sqrt(mean_e) * ptp_noise_gaussian(seed, 0u) + 0.5));
  }
  return shot_e + readNoise_e * ptp_noise_gaussian(seed, 2u);
}
`;
