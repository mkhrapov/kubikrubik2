import { FACES, FACE_NORMALS, stickerIndexAt, type Face, type Facelets, type Vec3 } from '../cube';

/** A piece position named by the faces it touches, e.g. "UF" or "UFR" (U/D first, then F/B). */
export type Slot = string;

export const EDGE_SLOTS: readonly Slot[] = 'UF UR UB UL FR FL BR BL DF DR DB DL'.split(' ');
export const CORNER_SLOTS: readonly Slot[] = 'UFR UFL UBR UBL DFR DFL DBR DBL'.split(' ');

function sortSlot(slot: Slot): Slot {
  return [...slot].sort((a, b) => 'UDFBRL'.indexOf(a) - 'UDFBRL'.indexOf(b)).join('');
}

const STICKER = new Map<string, number>();
for (const slot of [...EDGE_SLOTS, ...CORNER_SLOTS]) {
  const pos = [0, 1, 2].map((k) =>
    [...slot].reduce((s, f) => s + FACE_NORMALS[f as Face][k]!, 0),
  ) as unknown as Vec3;
  for (const f of slot) STICKER.set(`${slot}/${f}`, stickerIndexAt(pos, f as Face)!);
}

/** Facelet index of the sticker on `face` of the piece at `slot`. */
export function stickerAt(slot: Slot, face: Face): number {
  const index = STICKER.get(`${sortSlot(slot)}/${face}`);
  if (index === undefined) throw new Error(`No sticker on ${face} of ${slot}`);
  return index;
}

export function stickersOfSlot(slot: Slot): number[] {
  return [...slot].map((f) => stickerAt(slot, f as Face));
}

/** Where a piece is, and which way each of its colors faces. */
export interface Located {
  slot: Slot;
  /** facing[color] = the face that color's sticker is on. */
  facing: Partial<Record<Face, Face>>;
}

/** Finds the edge or corner that carries exactly these colors (given by home face). */
export function findPiece(state: Facelets, colors: readonly Face[]): Located {
  for (const slot of colors.length === 2 ? EDGE_SLOTS : CORNER_SLOTS) {
    const facing: Partial<Record<Face, Face>> = {};
    for (const f of slot) facing[state[stickerAt(slot, f as Face)]!] = f as Face;
    if (colors.every((c) => facing[c])) return { slot, facing };
  }
  throw new Error(`No piece with colors ${colors.join('')}`);
}

/** The face whose center currently has the given color. */
export function centerFace(state: Facelets, color: Face): Face {
  return FACES[FACES.findIndex((_, i) => state[i * 9 + 4] === color)]!;
}

/** The slot a piece belongs to, given where the centers are right now. */
export function homeSlot(state: Facelets, colors: readonly Face[]): Slot {
  return sortSlot(colors.map((c) => centerFace(state, c)).join(''));
}

/** Whether the piece is in its slot with every color on the matching side. */
export function isPlaced(state: Facelets, colors: readonly Face[]): boolean {
  const { facing } = findPiece(state, colors);
  return colors.every((c) => facing[c] === centerFace(state, c));
}
