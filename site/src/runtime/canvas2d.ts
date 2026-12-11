export interface HiDpiCanvas2D {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  resize(cssW: number, cssH: number, maxDpr?: number): void;
  clear(): void;
}

export function createHiDpiCanvas2D(canvas: HTMLCanvasElement, maxDpr = 2): HiDpiCanvas2D | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  let width = Math.max(1, canvas.clientWidth || 300);
  let height = Math.max(1, canvas.clientHeight || 150);
  let dpr = Math.min(maxDpr, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);

  const resize = (cssW: number, cssH: number, cap = maxDpr) => {
    width = Math.max(1, cssW);
    height = Math.max(1, cssH);
    dpr = Math.min(cap, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize(width, height, maxDpr);

  return {
    ctx,
    get width() { return width; },
    get height() { return height; },
    get dpr() { return dpr; },
    resize,
    clear() {
      ctx.clearRect(0, 0, width, height);
    },
  };
}
