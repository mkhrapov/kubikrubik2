import type { Point } from './image';

/** Projective map from face coordinates to image pixels, row-major 3×3. */
export type Homography = readonly number[];

export function project(h: Homography, x: number, y: number): Point {
  const w = h[6]! * x + h[7]! * y + h[8]!;
  return { x: (h[0]! * x + h[1]! * y + h[2]!) / w, y: (h[3]! * x + h[4]! * y + h[5]!) / w };
}

/**
 * Least-squares map taking `from[i]` to `to[i]`. Uses a full homography when
 * there are enough points to pin down perspective, an affine map otherwise.
 */
export function fitHomography(from: Point[], to: Point[]): Homography | undefined {
  const n = from.length;
  const projective = n >= 6;
  const unknowns = projective ? 8 : 6;
  if (n < 3) return undefined;
  // Work in shifted, scaled image coordinates so the system is well conditioned.
  const ox = to.reduce((s, p) => s + p.x, 0) / n;
  const oy = to.reduce((s, p) => s + p.y, 0) / n;
  const scale = Math.max(1e-6, ...to.map((p) => Math.hypot(p.x - ox, p.y - oy)));
  const ata = Array.from({ length: unknowns }, () => new Array<number>(unknowns + 1).fill(0));
  const add = (row: number[], rhs: number) => {
    for (let i = 0; i < unknowns; i++) {
      for (let j = 0; j < unknowns; j++) ata[i]![j]! += row[i]! * row[j]!;
      ata[i]![unknowns]! += row[i]! * rhs;
    }
  };
  for (let k = 0; k < n; k++) {
    const { x, y } = from[k]!;
    const u = (to[k]!.x - ox) / scale;
    const v = (to[k]!.y - oy) / scale;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const s = solve(ata);
  if (!s) return undefined;
  const [a, b, c, d, e, f, g = 0, h = 0] = s as [number, number, number, number, number, number];
  // Undo the shift and scale: T · H with T = [scale 0 ox; 0 scale oy; 0 0 1].
  return [
    scale * a + ox * g,
    scale * b + ox * h,
    scale * c + ox,
    scale * d + oy * g,
    scale * e + oy * h,
    scale * f + oy,
    g,
    h,
    1,
  ];
}

/** Gaussian elimination with partial pivoting on an augmented matrix. */
function solve(m: number[][]): number[] | undefined {
  const n = m.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-10) return undefined;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const k = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c++) m[r]![c]! -= k * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}
