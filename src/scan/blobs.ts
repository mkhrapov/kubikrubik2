import type { FrameImage } from './image';

/**
 * A compact, convex, evenly colored region: a candidate sticker. The shape is
 * summarized by the centroid and second moments of its convex hull, which for a
 * sticker seen in perspective encode the two edge directions of its face.
 */
export interface Blob {
  cx: number;
  cy: number;
  area: number;
  sxx: number;
  sxy: number;
  syy: number;
}

/**
 * Neighboring pixels join the same region when they differ by at most this much
 * in every channel. No single value suits both a crisp black-bodied cube and a
 * dim stickerless one with hairline gaps, so several are tried and pooled.
 */
const STEP_THRESHOLDS = [7, 14];

/**
 * The second way of telling stickers apart: pixels whose surroundings change by
 * more than this are walls. Walls close the pinholes through which two tiles of
 * the same color leak into each other, at the price of eating into the tile.
 */
const WALL_THRESHOLDS = [6, 11, 20];
/** How far, in pixels, walls eat into a tile; its outline is grown back by this. */
const WALL_MARGIN = 1;

const MIN_AREA = 24;
/** Largest sticker, as a fraction of the frame (a cube filling the view). */
const MAX_AREA_FRACTION = 0.09;
const MIN_SOLIDITY = 0.86;
/** Holes are allowed (logos on the white center, glare), up to this much. */
const MIN_DENSITY = 0.55;
/** Longest side vs. shortest: beyond this a face is too edge-on to be read. */
const MAX_ELONGATION = 5;

export function findBlobs(image: FrameImage): Blob[] {
  const { width, height } = image;
  const planes = smoothedPlanes(image);
  const pooled: Blob[] = [];
  const finder = new RegionFinder(planes, width, height);
  const relief = localRelief(planes, width, height);
  for (const step of STEP_THRESHOLDS) finder.collect(step, pooled);
  for (const wall of WALL_THRESHOLDS) finder.collect(wall, pooled, relief);
  return mergeDuplicates(pooled);
}

type Planes = readonly [Uint8Array, Uint8Array, Uint8Array];

/** 3×3 binomial smoothing of each channel; borders are copied. */
function smoothedPlanes({ width: w, height: h, data }: FrameImage): Planes {
  const planes = [0, 1, 2].map((c) => {
    const row = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const mid = data[(o + x) * 4 + c]!;
        const left = x > 0 ? data[(o + x - 1) * 4 + c]! : mid;
        const right = x < w - 1 ? data[(o + x + 1) * 4 + c]! : mid;
        row[o + x] = left + 2 * mid + right;
      }
    }
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      const up = y > 0 ? o - w : o;
      const down = y < h - 1 ? o + w : o;
      for (let x = 0; x < w; x++) {
        out[o + x] = (row[up + x]! + 2 * row[o + x]! + row[down + x]! + 8) >> 4;
      }
    }
    return out;
  });
  return planes as unknown as Planes;
}

/** Strongest change across each pixel, over all channels: high on seams, edges and hairlines. */
function localRelief(planes: Planes, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const p of planes) {
    for (let y = 1; y < h - 1; y++) {
      for (let i = y * w + 1, end = y * w + w - 1; i < end; i++) {
        const c = 2 * p[i]!;
        const l = p[i - 1]!;
        const r = p[i + 1]!;
        const u = p[i - w]!;
        const d = p[i + w]!;
        const v = Math.max(
          Math.abs(l - r),
          Math.abs(u - d),
          Math.abs(c - l - r),
          Math.abs(c - u - d),
        );
        if (v > out[i]!) out[i] = v > 255 ? 255 : v;
      }
    }
  }
  return out;
}

class RegionFinder {
  private readonly visited: Uint8Array;
  private readonly stack: Int32Array;
  private readonly rowMin: Int32Array;
  private readonly rowMax: Int32Array;

  constructor(
    private readonly planes: Planes,
    private readonly w: number,
    private readonly h: number,
  ) {
    this.visited = new Uint8Array(w * h);
    this.stack = new Int32Array(w * h);
    this.rowMin = new Int32Array(h);
    this.rowMax = new Int32Array(h);
  }

  collect(step: number, out: Blob[], relief?: Uint8Array): void {
    const { visited, stack, rowMin, rowMax, w, h } = this;
    const [R, G, B] = this.planes;
    const maxArea = w * h * MAX_AREA_FRACTION;
    // Also stay near the region's average, so a slow gradient cannot leak far.
    const drift = 14 + 3 * step;
    if (relief) for (let i = 0; i < w * h; i++) visited[i] = relief[i]! > step ? 1 : 0;
    else visited.fill(0);
    for (let seed = 0; seed < w * h; seed++) {
      if (visited[seed]) continue;
      visited[seed] = 1;
      let top = 0;
      stack[top++] = seed;
      let n = 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let minY = h;
      let maxY = -1;
      let touchesBorder = false;
      while (top > 0) {
        const p = stack[--top]!;
        const x = p % w;
        const y = (p - x) / w;
        const r = R[p]!;
        const g = G[p]!;
        const b = B[p]!;
        n++;
        sr += r;
        sg += g;
        sb += b;
        if (y < minY || y > maxY) {
          // Rows are entered contiguously, so a new row extends the range by one.
          rowMin[y] = x;
          rowMax[y] = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        } else {
          if (x < rowMin[y]!) rowMin[y] = x;
          if (x > rowMax[y]!) rowMax[y] = x;
        }
        if (x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2) touchesBorder = true;
        for (let k = 0; k < 4; k++) {
          let q: number;
          if (k === 0) {
            if (x === 0) continue;
            q = p - 1;
          } else if (k === 1) {
            if (x === w - 1) continue;
            q = p + 1;
          } else if (k === 2) {
            if (y === 0) continue;
            q = p - w;
          } else {
            if (y === h - 1) continue;
            q = p + w;
          }
          if (visited[q]) continue;
          const qr = R[q]!;
          const qg = G[q]!;
          const qb = B[q]!;
          if (Math.abs(qr - r) > step || Math.abs(qg - g) > step || Math.abs(qb - b) > step) {
            continue;
          }
          if (
            Math.abs(qr * n - sr) > drift * n ||
            Math.abs(qg * n - sg) > drift * n ||
            Math.abs(qb * n - sb) > drift * n
          ) {
            continue;
          }
          visited[q] = 1;
          stack[top++] = q;
        }
      }
      if (n < MIN_AREA || n > maxArea || touchesBorder) continue;
      const blob = this.describe(n, minY, maxY, relief ? WALL_MARGIN : 0);
      if (blob) out.push(blob);
    }
  }

  private describe(count: number, minY: number, maxY: number, margin: number): Blob | undefined {
    const { rowMin, rowMax } = this;
    let filled = 0;
    for (let y = minY; y <= maxY; y++) filled += rowMax[y]! - rowMin[y]! + 1;
    if (count < filled * MIN_DENSITY) return undefined;
    const hull = hullOfRows(rowMin, rowMax, minY, maxY);
    let m = polygonMoments(hull);
    if (m.area <= 0 || filled < m.area * MIN_SOLIDITY) return undefined;
    if (margin > 0) m = polygonMoments(offsetPolygon(hull, margin, m));
    const det = m.sxx * m.syy - m.sxy * m.sxy;
    if (det <= 0) return undefined;
    // 1 for any parallelogram, 1.05 for an ellipse, 0.87 for a triangle.
    const squareness = m.area / (12 * Math.sqrt(det));
    if (squareness < 0.92) return undefined;
    const mean = (m.sxx + m.syy) / 2;
    const spread = Math.sqrt(((m.sxx - m.syy) / 2) ** 2 + m.sxy ** 2);
    if (mean + spread > (mean - spread) * MAX_ELONGATION ** 2) return undefined;
    return m;
  }
}

/** Convex hull (counter-clockwise in image axes) of a region given by its row extents. */
function hullOfRows(rowMin: Int32Array, rowMax: Int32Array, minY: number, maxY: number): number[] {
  // Left chain walked downwards, right chain upwards; pixels are unit squares.
  const left: number[] = [];
  const right: number[] = [];
  const push = (chain: number[], x: number, y: number, sign: 1 | -1) => {
    while (chain.length >= 4) {
      const k = chain.length;
      const ax = chain[k - 4]!;
      const ay = chain[k - 3]!;
      const bx = chain[k - 2]!;
      const by = chain[k - 1]!;
      const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      if (cross * sign < 0) break;
      chain.length = k - 2;
    }
    chain.push(x, y);
  };
  for (let y = minY; y <= maxY; y++) {
    push(left, rowMin[y]!, y, 1);
    push(left, rowMin[y]!, y + 1, 1);
    push(right, rowMax[y]! + 1, y, -1);
    push(right, rowMax[y]! + 1, y + 1, -1);
  }
  const out = left;
  for (let k = right.length - 2; k >= 0; k -= 2) out.push(right[k]!, right[k + 1]!);
  return out;
}

/** Pushes the outline of a convex polygon outwards by about `margin` pixels. */
function offsetPolygon(poly: number[], margin: number, center: Blob): number[] {
  // Growing about the centroid by a fixed distance per principal direction keeps
  // a square a square; the ratio is what a parallelogram's half-widths call for.
  const det = Math.sqrt(center.sxx * center.syy - center.sxy ** 2);
  const halfWidth = (axis: number) => (Math.sqrt(3) * det) / Math.sqrt(axis);
  const kx = 1 + margin / halfWidth(center.syy);
  const ky = 1 + margin / halfWidth(center.sxx);
  return poly.map((v, i) =>
    i % 2 === 0 ? center.cx + (v - center.cx) * kx : center.cy + (v - center.cy) * ky,
  );
}

function polygonMoments(poly: number[]): Blob {
  let a = 0;
  let mx = 0;
  let my = 0;
  let mxx = 0;
  let mxy = 0;
  let myy = 0;
  // Relative to the first vertex, for numerical stability.
  const ox = poly[0]!;
  const oy = poly[1]!;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = poly[2 * i]! - ox;
    const y0 = poly[2 * i + 1]! - oy;
    const x1 = poly[2 * j]! - ox;
    const y1 = poly[2 * j + 1]! - oy;
    const c = x0 * y1 - x1 * y0;
    a += c;
    mx += (x0 + x1) * c;
    my += (y0 + y1) * c;
    mxx += (x0 * x0 + x0 * x1 + x1 * x1) * c;
    myy += (y0 * y0 + y0 * y1 + y1 * y1) * c;
    mxy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c;
  }
  const area = a / 2;
  const cx = mx / (6 * area);
  const cy = my / (6 * area);
  return {
    cx: cx + ox,
    cy: cy + oy,
    area: Math.abs(area),
    sxx: mxx / (12 * area) - cx * cx,
    sxy: mxy / (24 * area) - cx * cy,
    syy: myy / (12 * area) - cy * cy,
  };
}

/** The same sticker is usually found at several thresholds: keep its fullest outline. */
function mergeDuplicates(blobs: Blob[]): Blob[] {
  const sorted = blobs.slice().sort((a, b) => b.area - a.area);
  const kept: Blob[] = [];
  for (const b of sorted) {
    const duplicate = kept.some((k) => {
      const near = (k.cx - b.cx) ** 2 + (k.cy - b.cy) ** 2 < 0.06 * k.area;
      return near && b.area > 0.4 * k.area;
    });
    if (!duplicate) kept.push(b);
  }
  return kept;
}
