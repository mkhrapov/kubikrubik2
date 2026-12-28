import type { Blob } from './blobs';
import { fitHomography, project, type Homography } from './homography';
import type { Point } from './image';

/** One cube face located in the image as a 3×3 lattice of stickers. */
export interface FaceGrid {
  /** Maps face coordinates ([0,3]², x right, y down as seen from outside) to pixels. */
  h: Homography;
  /** Outline corners, clockwise in the image: (0,0) (3,0) (3,3) (0,3). */
  corners: [Point, Point, Point, Point];
  /** Row-major: whether a sticker-shaped blob was found in each cell. */
  found: boolean[];
  /** Mean lattice misfit, in units of one cell. */
  misfit: number;
  score: number;
}

interface Candidate extends FaceGrid {
  blobs: number[];
}

const SQRT12 = Math.sqrt(12);
/** Distance between neighboring stickers relative to sticker width. */
const MIN_PITCH = 0.95;
const MAX_PITCH = 1.75;
const MIN_FOUND = 5;
const MAX_MISFIT = 0.09;
/**
 * A window that slipped across an edge takes in a row of the neighboring face.
 * The bend between the faces leaves traces no flat face has: stickers sit off
 * the lattice and fill their cells unevenly. These are the amounts of each at
 * which a window starts to look bent, and how bent it may look overall.
 */
const BENT_MISFIT = 0.03;
const BENT_UNEVENNESS = 0.12;
const MAX_BEND = 2.2;

/** Matrix W with WΣWᵀ = I: maps the sticker's outline to an upright-ish unit square. */
function whitening(b: Blob): [number, number, number, number] {
  const det = b.sxx * b.syy - b.sxy * b.sxy;
  const s = Math.sqrt(det);
  const t = Math.sqrt(b.sxx + b.syy + 2 * s);
  // inverse of the symmetric square root of Σ
  return [(b.syy + s) / (t * s), -b.sxy / (t * s), -b.sxy / (t * s), (b.sxx + s) / (t * s)];
}

/** Whether two blobs could be stickers of the same face: similar outline after perspective. */
function similarShape(w: readonly number[], b: Blob): boolean {
  const [p, q, , r] = w as [number, number, number, number];
  const xx = p * p * b.sxx + 2 * p * q * b.sxy + q * q * b.syy;
  const yy = q * q * b.sxx + 2 * q * r * b.sxy + r * r * b.syy;
  const xy = p * q * b.sxx + (p * r + q * q) * b.sxy + q * r * b.syy;
  const mean = (xx + yy) / 2;
  const spread = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
  return mean + spread < 2.6 && mean - spread > 0.33;
}

/**
 * Finds all cube faces among the blobs.
 *
 * In the "whitened" frame of a sticker its outline is a unit square, so its
 * neighbors on the same face sit at right angles and equal distances. That
 * turns any adjacent pair into a full lattice hypothesis, which is grown over
 * the other blobs and refined into a homography.
 */
export function findFaceGrids(blobs: Blob[]): FaceGrid[] {
  const index = new BlobIndex(blobs);
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  blobs.forEach((a, ai) => {
    const w = whitening(a);
    const size = Math.sqrt(Math.max(a.sxx, a.syy)) * SQRT12;
    for (const bi of index.near(a.cx, a.cy, size * MAX_PITCH * 1.1)) {
      if (bi === ai) continue;
      const b = blobs[bi]!;
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const wx = w[0] * dx + w[1] * dy;
      const wy = w[2] * dx + w[3] * dy;
      const pitch = Math.hypot(wx, wy) / SQRT12;
      if (pitch < MIN_PITCH || pitch > MAX_PITCH) continue;
      if (!similarShape(w, b)) continue;
      // Perpendicular in the whitened frame, mapped back with W⁻¹.
      const det = w[0] * w[3] - w[1] * w[2];
      const vx = (w[3] * -wy - w[1] * wx) / det;
      const vy = (-w[2] * -wy + w[0] * wx) / det;
      const cells = grow(blobs, index, ai, w, { x: dx, y: dy }, { x: vx, y: vy }, pitch);
      if (cells.size < MIN_FOUND) continue;
      const key = [...cells.values()].sort((p, q) => p - q).join();
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(...windows(blobs, cells));
    }
  });

  candidates.sort((p, q) => q.score - p.score);
  const used = new Set<number>();
  const out: FaceGrid[] = [];
  for (const c of candidates) {
    if (c.blobs.some((i) => used.has(i))) continue;
    if (out.some((g) => overlaps(g, c))) continue;
    c.blobs.forEach((i) => used.add(i));
    out.push(c);
  }
  return out;
}

const key = (i: number, j: number) => (i + 8) * 32 + (j + 8);

/** Breadth-first growth of the lattice from blob `ai`, up to 5 cells each way. */
function grow(
  blobs: Blob[],
  index: BlobIndex,
  ai: number,
  w: readonly number[],
  u: Point,
  v: Point,
  pitch: number,
): Map<number, number> {
  const cells = new Map<number, number>([[key(0, 0), ai]]);
  const taken = new Set([ai]);
  // Each entry carries its local basis so perspective can bend the lattice gradually.
  const queue: { i: number; j: number; at: number; u: Point; v: Point }[] = [
    { i: 0, j: 0, at: ai, u, v },
  ];
  const tolerance = 0.3 * pitch * SQRT12;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    const from = blobs[cur.at]!;
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const i = cur.i + di;
      const j = cur.j + dj;
      if (Math.abs(i) > 4 || Math.abs(j) > 4 || cells.has(key(i, j))) continue;
      const px = from.cx + di * cur.u.x + dj * cur.v.x;
      const py = from.cy + di * cur.u.y + dj * cur.v.y;
      const reach = Math.hypot(cur.u.x, cur.u.y) + Math.hypot(cur.v.x, cur.v.y);
      let best = -1;
      let bestD = tolerance;
      for (const c of index.near(px, py, reach * 0.35)) {
        if (taken.has(c)) continue;
        const b = blobs[c]!;
        const ex = b.cx - px;
        const ey = b.cy - py;
        const d = Math.hypot(w[0]! * ex + w[1]! * ey, w[2]! * ex + w[3]! * ey);
        if (d < bestD && similarShape(w, b)) {
          best = c;
          bestD = d;
        }
      }
      if (best < 0) continue;
      const b = blobs[best]!;
      const step = { x: (b.cx - from.cx) * (di + dj), y: (b.cy - from.cy) * (di + dj) };
      const blend = (old: Point) => ({ x: (old.x + step.x) / 2, y: (old.y + step.y) / 2 });
      cells.set(key(i, j), best);
      taken.add(best);
      queue.push({
        i,
        j,
        at: best,
        u: di !== 0 ? blend(cur.u) : cur.u,
        v: dj !== 0 ? blend(cur.v) : cur.v,
      });
    }
  }
  return cells;
}

/** Every way of reading the grown lattice as a 3×3 face, fitted and scored. */
function windows(blobs: Blob[], cells: Map<number, number>): Candidate[] {
  const out: Candidate[] = [];
  let [i0, i1, j0, j1] = [9, -9, 9, -9];
  for (const k of cells.keys()) {
    const i = Math.floor(k / 32) - 8;
    const j = (k % 32) - 8;
    i0 = Math.min(i0, i);
    i1 = Math.max(i1, i);
    j0 = Math.min(j0, j);
    j1 = Math.max(j1, j);
  }
  // Two faces can line up into a 6×3 strip, but nothing on a cube is larger.
  if (Math.min(i1 - i0, j1 - j0) > 3) return out;
  for (let i = i0; i + 2 <= i1; i++) {
    for (let j = j0; j + 2 <= j1; j++) {
      const members: { col: number; row: number; blob: number }[] = [];
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          const blob = cells.get(key(i + col, j + row));
          if (blob !== undefined) members.push({ col, row, blob });
        }
      }
      const c = fitWindow(blobs, members);
      if (c) out.push(c);
    }
  }
  return out;
}

function fitWindow(
  blobs: Blob[],
  members: { col: number; row: number; blob: number }[],
): Candidate | undefined {
  if (members.length < MIN_FOUND) return undefined;
  // Without a sticker in every row and column the window could be shifted.
  for (let k = 0; k < 3; k++) {
    if (!members.some((m) => m.row === k) || !members.some((m) => m.col === k)) return undefined;
  }
  const h = fitHomography(
    members.map((m) => ({ x: m.col + 0.5, y: m.row + 0.5 })),
    members.map((m) => ({ x: blobs[m.blob]!.cx, y: blobs[m.blob]!.cy })),
  );
  if (!h) return undefined;
  const corners = [
    project(h, 0, 0),
    project(h, 3, 0),
    project(h, 3, 3),
    project(h, 0, 3),
  ] as FaceGrid['corners'];
  const area = signedArea(corners);
  if (area <= 0 || !isConvex(corners)) return undefined;
  let err = 0;
  const covers: number[] = [];
  for (const m of members) {
    const p = project(h, m.col + 0.5, m.row + 0.5);
    const right = project(h, m.col + 1, m.row + 0.5);
    const left = project(h, m.col, m.row + 0.5);
    const down = project(h, m.col + 0.5, m.row + 1);
    const up = project(h, m.col + 0.5, m.row);
    const ux = right.x - left.x;
    const uy = right.y - left.y;
    const vx = down.x - up.x;
    const vy = down.y - up.y;
    const det = ux * vy - uy * vx;
    const b = blobs[m.blob]!;
    // A sticker covers most of its cell; the bounds leave room for a rough fit.
    const cover = b.area / Math.abs(det);
    if (cover < 0.22 || cover > 1.35) return undefined;
    covers.push(Math.log(cover));
    const ex = b.cx - p.x;
    const ey = b.cy - p.y;
    err += Math.hypot((ex * vy - ey * vx) / det, (ux * ey - uy * ex) / det);
  }
  const misfit = err / members.length;
  if (misfit > MAX_MISFIT) return undefined;
  const bend = Math.hypot(misfit / BENT_MISFIT, deviation(covers) / BENT_UNEVENNESS);
  if (bend > MAX_BEND) return undefined;
  const found = new Array<boolean>(9).fill(false);
  for (const m of members) found[m.row * 3 + m.col] = true;
  return {
    h,
    corners,
    found,
    misfit,
    score: members.length - 1.5 * bend,
    blobs: members.map((m) => m.blob),
  };
}

function deviation(values: number[]): number {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

export function signedArea(p: readonly Point[]): number {
  let a = 0;
  p.forEach((q, i) => {
    const r = p[(i + 1) % p.length]!;
    a += q.x * r.y - r.x * q.y;
  });
  return a / 2;
}

function isConvex(p: readonly Point[]): boolean {
  return p.every((b, i) => {
    const a = p[(i + 3) % 4]!;
    const c = p[(i + 1) % 4]!;
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0;
  });
}

/** Whether either face's center cell lies inside the other: impossible for real faces. */
function overlaps(a: FaceGrid, b: FaceGrid): boolean {
  return [1.5, 0.5, 2.5].some(
    (x) =>
      [1.5, 0.5, 2.5].some((y) => contains(a.corners, project(b.h, x, y))) ||
      contains(b.corners, project(a.h, x, 1.5)),
  );
}

export function contains(poly: readonly Point[], p: Point): boolean {
  return poly.every((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0;
  });
}

/** Uniform hash grid for "which blobs are near this point". */
class BlobIndex {
  private readonly cell = 24;
  private readonly buckets = new Map<number, number[]>();

  constructor(private readonly blobs: Blob[]) {
    blobs.forEach((b, i) => {
      const k = this.bucket(Math.floor(b.cx / this.cell), Math.floor(b.cy / this.cell));
      const list = this.buckets.get(k);
      if (list) list.push(i);
      else this.buckets.set(k, [i]);
    });
  }

  private bucket(x: number, y: number): number {
    return y * 4096 + x;
  }

  near(x: number, y: number, radius: number): number[] {
    const out: number[] = [];
    const r2 = radius * radius;
    const x1 = Math.floor((x + radius) / this.cell);
    const y1 = Math.floor((y + radius) / this.cell);
    for (let by = Math.floor((y - radius) / this.cell); by <= y1; by++) {
      for (let bx = Math.floor((x - radius) / this.cell); bx <= x1; bx++) {
        for (const i of this.buckets.get(this.bucket(bx, by)) ?? []) {
          const b = this.blobs[i]!;
          if ((b.cx - x) ** 2 + (b.cy - y) ** 2 <= r2) out.push(i);
        }
      }
    }
    return out;
  }
}
