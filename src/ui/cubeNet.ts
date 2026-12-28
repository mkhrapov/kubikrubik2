import { FACES, type Face } from '../cube';

/** Column and row (1-based) of each face's first sticker on the unfolded net. */
const NET_ORIGIN: Record<Face, [number, number]> = {
  U: [4, 1],
  L: [1, 4],
  F: [4, 4],
  R: [7, 4],
  B: [10, 4],
  D: [4, 7],
};

/** Grid placement of facelet `i` on a 12×9 CSS grid. */
export function netCell(i: number): { gridColumn: string; gridRow: string } {
  const [column, row] = NET_ORIGIN[FACES[Math.floor(i / 9)]!];
  return {
    gridColumn: String(column + (i % 3)),
    gridRow: String(row + Math.floor((i % 9) / 3)),
  };
}
