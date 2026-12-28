import { findBlobs } from './blobs';
import { project } from './homography';
import type { FrameImage, Point } from './image';
import { findFaceGrids, type FaceGrid } from './lattice';
import type { RGB } from './scheme';

export interface CellSample {
  rgb: RGB;
  /** 0..1: how much this reading should count (occluded or patchy cells count little). */
  weight: number;
}

export interface FaceObservation {
  /** Outline in image pixels, clockwise. Side k runs from corner k to corner k+1. */
  corners: readonly [Point, Point, Point, Point];
  /** Row-major as seen in the image, starting at corner 0. */
  cells: CellSample[];
}

/** Two faces of the same frame that share a cube edge. */
export interface SharedEdge {
  a: number;
  /** Side of face `a` (0 top, 1 right, 2 bottom, 3 left in its own grid). */
  sideA: number;
  b: number;
  sideB: number;
}

export interface FrameObservation {
  width: number;
  height: number;
  faces: FaceObservation[];
  edges: SharedEdge[];
}

/** Finds every readable cube face in a frame, its colors, and how the faces touch. */
export function observeFrame(image: FrameImage): FrameObservation {
  const minSide = MIN_FACE_FRACTION * Math.max(image.width, image.height);
  const grids = findFaceGrids(findBlobs(image)).filter((g) => meanSide(g) >= minSide);
  const { kept, edges } = largestCube(grids);
  return {
    width: image.width,
    height: image.height,
    faces: kept.map((g) => ({ corners: g.corners, cells: sampleCells(image, g) })),
    edges,
  };
}

/** Smallest useful face: anything tinier is texture, or a cube too far away to read. */
const MIN_FACE_FRACTION = 0.055;

/** Allowed gap between the shared corners of two adjacent faces, in cells. */
const EDGE_TOLERANCE = 0.45;

function sharedEdge(a: FaceGrid, b: FaceGrid): { sideA: number; sideB: number } | undefined {
  const cell = Math.min(meanSide(a), meanSide(b)) / 3;
  for (let sideA = 0; sideA < 4; sideA++) {
    const a0 = a.corners[sideA]!;
    const a1 = a.corners[(sideA + 1) % 4]!;
    for (let sideB = 0; sideB < 4; sideB++) {
      // Both outlines run clockwise, so the shared edge is traversed in opposite directions.
      const b0 = b.corners[sideB]!;
      const b1 = b.corners[(sideB + 1) % 4]!;
      const gap = Math.max(
        Math.hypot(a0.x - b1.x, a0.y - b1.y),
        Math.hypot(a1.x - b0.x, a1.y - b0.y),
      );
      const length = Math.hypot(a0.x - a1.x, a0.y - a1.y) / 3;
      if (gap < EDGE_TOLERANCE * Math.max(cell, length)) return { sideA, sideB };
    }
  }
  return undefined;
}

function meanSide(g: FaceGrid): number {
  return (
    g.corners.reduce((s, p, i) => {
      const q = g.corners[(i + 1) % 4]!;
      return s + Math.hypot(p.x - q.x, p.y - q.y);
    }, 0) / 4
  );
}

/**
 * Keeps the group of mutually touching faces with the best evidence and drops
 * the rest: there is one cube in view, anything else is background.
 */
function largestCube(grids: FaceGrid[]): { kept: FaceGrid[]; edges: SharedEdge[] } {
  const links: SharedEdge[] = [];
  for (let a = 0; a < grids.length; a++) {
    for (let b = a + 1; b < grids.length; b++) {
      const e = sharedEdge(grids[a]!, grids[b]!);
      if (e) links.push({ a, b, ...e });
    }
  }
  let best: number[] = [];
  let bestScore = -Infinity;
  const visited = new Set<number>();
  for (let s = 0; s < grids.length; s++) {
    if (visited.has(s)) continue;
    const group = [s];
    visited.add(s);
    for (let head = 0; head < group.length; head++) {
      for (const l of links) {
        const other = l.a === group[head] ? l.b : l.b === group[head] ? l.a : -1;
        if (other >= 0 && !visited.has(other)) {
          visited.add(other);
          group.push(other);
        }
      }
    }
    // At most three faces of a cube are visible at once.
    if (group.length > 3) group.length = 3;
    // The cube is held up to the camera, so size counts: clutter grids are small.
    const score = group.reduce((sum, i) => sum + grids[i]!.score * meanSide(grids[i]!), 0);
    if (score > bestScore) {
      best = group;
      bestScore = score;
    }
  }
  const position = new Map(best.map((g, i) => [g, i]));
  return {
    kept: best.map((i) => grids[i]!),
    edges: links
      .filter((l) => position.has(l.a) && position.has(l.b))
      .map((l) => ({ ...l, a: position.get(l.a)!, b: position.get(l.b)! })),
  };
}

const SAMPLES = 7;

/** Reads the color in the middle of each cell from the original pixels. */
function sampleCells(image: FrameImage, grid: FaceGrid): CellSample[] {
  const out: CellSample[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const pixels: [number, number, number, number][] = [];
      for (let i = 0; i < SAMPLES; i++) {
        for (let j = 0; j < SAMPLES; j++) {
          const p = project(
            grid.h,
            col + 0.27 + (0.46 * i) / (SAMPLES - 1),
            row + 0.27 + (0.46 * j) / (SAMPLES - 1),
          );
          const x = Math.round(p.x - 0.5);
          const y = Math.round(p.y - 0.5);
          if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
          const o = (y * image.width + x) * 4;
          const r = image.data[o]!;
          const g = image.data[o + 1]!;
          const b = image.data[o + 2]!;
          pixels.push([0.299 * r + 0.587 * g + 0.114 * b, r, g, b]);
        }
      }
      if (pixels.length < (SAMPLES * SAMPLES) / 2) {
        out.push({ rgb: [128, 128, 128], weight: 0 });
        continue;
      }
      // Glare is the brightest part of a sticker and logo print the darkest:
      // take the median of what lies between.
      pixels.sort((a, b) => a[0] - b[0]);
      const kept = pixels.slice(Math.floor(pixels.length * 0.15), Math.ceil(pixels.length * 0.65));
      const rgb = [1, 2, 3].map((c) => median(kept.map((p) => p[c]!))) as unknown as RGB;
      const spread =
        kept.reduce((s, p) => s + Math.max(...rgb.map((v, c) => Math.abs(v - p[c + 1]!))), 0) /
        kept.length;
      const even = Math.exp(-((spread / 14) ** 2));
      const clipped = Math.min(...rgb) > 250 ? 0.5 : 1;
      out.push({ rgb, weight: (grid.found[row * 3 + col] ? 1 : 0.25) * even * clipped });
    }
  }
  return out;
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}
