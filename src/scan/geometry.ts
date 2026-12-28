import { FACES, cubiePositionOfSticker } from '../cube';

/**
 * How the faces of the net touch. A face seen in the image is a 3×3 grid whose
 * own "top" may be any side of the net face, so a placement of an observed
 * face is (net face, turns): observed side k is net side (k + turns) % 4.
 * Sides are numbered 0 top, 1 right, 2 bottom, 3 left.
 */
export interface Placement {
  face: number;
  turns: number;
}

/** NET_CELL[turns][observed cell] = cell of the net face. */
export const NET_CELL: readonly number[][] = (() => {
  const once = Array.from({ length: 9 }, (_, i) => (i % 3) * 3 + 2 - Math.floor(i / 3));
  const out = [Array.from({ length: 9 }, (_, i) => i)];
  for (let t = 1; t < 4; t++) out.push(out[t - 1]!.map((c) => once[c]!));
  return out;
})();

/** Corner cubies along each side of a face, clockwise: side k runs from corner k to k+1. */
const CORNER_CELLS = [0, 2, 8, 6];

/** ACROSS[face][side]: the face on the other side of that edge, and which of its sides it is. */
export const ACROSS: readonly { face: number; side: number }[][] = FACES.map((_, f) => {
  const corner = (face: number, k: number) =>
    cubiePositionOfSticker(face * 9 + CORNER_CELLS[k % 4]!).join();
  return [0, 1, 2, 3].map((side) => {
    for (let g = 0; g < 6; g++) {
      if (g === f) continue;
      for (let s = 0; s < 4; s++) {
        // Both faces list corners clockwise, so a shared edge is run in opposite directions.
        if (corner(f, side) === corner(g, s + 1) && corner(f, side + 1) === corner(g, s)) {
          return { face: g, side: s };
        }
      }
    }
    throw new Error('unreachable: every side borders a face');
  });
});
