import { checkRaster, reflect } from './bayer.ts';

const directions = [[3, 4], [1, 6], [0, 7], [2, 5]] as const;

export function repairDefect(center: number, neighbors: readonly number[], abs: number, rel: number, force = false) {
  const min = Math.min(...neighbors);
  const max = Math.max(...neighbors);
  const isHot = center - max > Math.max(abs, rel * max);
  const isDead = min - center > Math.max(abs, rel * min);
  let value = center;
  if (force || isHot || isDead) {
    const gradients = directions.map(([a, b]) => Math.abs(neighbors[a]! - neighbors[b]!));
    const smallest = Math.min(...gradients);
    const winners = directions.filter((_, i) => gradients[i] === smallest);
    if (winners.length === 1) {
      const [a, b] = winners[0]!;
      value = (neighbors[a]! + neighbors[b]!) / 2;
    } else {
      const sorted = [...neighbors].sort((a, b) => a - b);
      value = (sorted[3]! + sorted[4]!) / 2;
    }
  }
  return { value, isHot, isDead };
}

const offsets = [[-2, -2], [0, -2], [2, -2], [-2, 0], [2, 0], [-2, 2], [0, 2], [2, 2]] as const;

export function correctDefects(
  raw: ArrayLike<number>, w_px: number, h_px: number,
  { abs = 0.05, rel = 0.25, staticPixels = [] as readonly number[], dynamic = true } = {},
): Float64Array {
  checkRaster(raw, w_px, h_px);
  const forced = new Set(staticPixels);
  return Float64Array.from(raw, (center, i) => {
    if (!dynamic && !forced.has(i)) return center;
    const x = i % w_px;
    const y = Math.floor(i / w_px);
    const neighbors = offsets.map(([dx, dy]) => {
      const j = reflect(y + dy, h_px) * w_px + reflect(x + dx, w_px);
      return j !== i && !forced.has(j) ? raw[j]! : undefined;
    });
    const valid = neighbors.filter((value): value is number => value !== undefined);
    if (!valid.length) return center;
    const sorted = [...valid].sort((a, b) => a - b);
    const median = (sorted[(sorted.length - 1) >> 1]! + sorted[sorted.length >> 1]!) / 2;
    return repairDefect(center, neighbors.map(value => value ?? median), abs, rel, forced.has(i)).value;
  });
}
