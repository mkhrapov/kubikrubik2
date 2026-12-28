import { applyMove } from './moves';
import {
  FACE_NORMALS,
  cubiePositionOfSticker,
  faceOfIndex,
  stickerIndexAt,
  type Vec3,
} from './net';
import { formatMove, parseMove } from './notation';
import { FACES, type Face, type Facelets, type Move } from './types';

/** Whole-cube rotation: x turns like R, y like U, z like F. */
export type Axis = 'x' | 'y' | 'z';

export interface Rotation {
  axis: Axis;
  turns: 1 | 2 | 3;
}

/** Anything the person can do with the cube: turn one face, or turn the whole cube in the hands. */
export type Action = Move | Rotation;

export function isRotation(action: Action): action is Rotation {
  return 'axis' in action;
}

export const AXIS_VECTORS: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** One clockwise quarter turn, as seen looking at the face the axis points to. */
export function rotateVec(axis: Axis, [x, y, z]: Vec3): Vec3 {
  // `+ 0` turns -0 into 0 so that results compare equal.
  switch (axis) {
    case 'x':
      return [x, z, -y + 0];
    case 'y':
      return [-z + 0, y, x];
    case 'z':
      return [y, -x + 0, z];
  }
}

/** DESTINATION[axis][i]: where the sticker at i ends up after one quarter turn. */
const DESTINATION = Object.fromEntries(
  (['x', 'y', 'z'] as const).map((axis) => [
    axis,
    Array.from({ length: 54 }, (_, i) => {
      const normal = rotateVec(axis, FACE_NORMALS[faceOfIndex(i)]);
      const face = FACES.find((f) => FACE_NORMALS[f].every((c, k) => c === normal[k]))!;
      return stickerIndexAt(rotateVec(axis, cubiePositionOfSticker(i)), face)!;
    }),
  ]),
) as Record<Axis, number[]>;

export function applyRotation(facelets: Facelets, rotation: Rotation): Facelets {
  let current = facelets;
  for (let k = 0; k < rotation.turns; k++) {
    const next = current.slice();
    DESTINATION[rotation.axis].forEach((to, from) => (next[to] = current[from]!));
    current = next;
  }
  return current;
}

/**
 * Applies a face turn or a whole-cube rotation. Facelets keep naming colors by
 * their home face, so after a rotation the centers are no longer U R F D L B.
 */
export function applyAction(facelets: Facelets, action: Action): Facelets {
  return isRotation(action) ? applyRotation(facelets, action) : applyMove(facelets, action);
}

export function applyActions(facelets: Facelets, actions: readonly Action[]): Facelets {
  return actions.reduce(applyAction, facelets);
}

export function formatAction(action: Action): string {
  if (!isRotation(action)) return formatMove(action);
  return action.axis + (action.turns === 1 ? '' : action.turns === 2 ? '2' : "'");
}

export function formatActions(actions: readonly Action[]): string {
  return actions.map(formatAction).join(' ');
}

export function parseActions(alg: string): Action[] {
  return alg
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .map((token) => {
      const m = /^([xyz])(2|'|2')?$/.exec(token);
      if (!m) return parseMove(token);
      const suffix = m[2] ?? '';
      return { axis: m[1] as Axis, turns: suffix === '' ? 1 : suffix === "'" ? 3 : 2 };
    });
}

/** The face letter whose center currently sits on each face. */
export function centersOf(facelets: Facelets): Record<Face, Face> {
  return Object.fromEntries(FACES.map((f, i) => [f, facelets[i * 9 + 4]!])) as Record<Face, Face>;
}
