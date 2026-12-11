import { bayerChannel, checkRaster, reflect } from './bayer.ts';

export function correctGreenImbalance(raw: ArrayLike<number>, w_px: number, h_px: number, threshold: number) {
  checkRaster(raw, w_px, h_px);
  if (!(threshold >= 0)) throw new RangeError('GIC_THRESHOLD');
  return Float64Array.from(raw, (value, i) => {
    const x = i % w_px;
    const y = Math.floor(i / w_px);
    const channel = bayerChannel(x, y);
    if (!threshold || channel === 0 || channel === 3 || w_px < 2 || h_px < 2) return value;
    let opposite = 0;
    for (const dy of [-1, 1]) {
      for (const dx of [-1, 1]) opposite += raw[reflect(y + dy, h_px) * w_px + reflect(x + dx, w_px)]!;
    }
    const delta = opposite / 4 - value;
    return value + 0.5 * Math.exp(-0.5 * (delta / threshold) ** 2) * delta;
  });
}

export function anscombe(value: number, alpha: number, sigma: number): number {
  if (!(alpha > 0 && sigma >= 0)) throw new RangeError('GAT_NOISE_MODEL');
  return 2 / alpha * Math.sqrt(Math.max(0, alpha * value + 3 / 8 * alpha ** 2 + sigma ** 2));
}

export function inverseAnscombe(value: number, alpha: number, sigma: number): number {
  if (!(alpha > 0 && sigma >= 0)) throw new RangeError('GAT_NOISE_MODEL');
  return alpha * value ** 2 / 4 - 3 / 8 * alpha - sigma ** 2 / alpha;
}
