import { describe, expect, it } from 'vitest';
import {
  FACES,
  FACE_NORMALS,
  applyMove,
  cubiePositionOfSticker,
  faceletIndex,
  solvedFacelets,
  stickerIndexAt,
  stickerPosition,
  type Face,
} from '../src/cube';

/** The 21 facelets that belong to the layer of a face. */
function layerStickerIndices(face: Face): number[] {
  const n = FACE_NORMALS[face];
  return Array.from({ length: 54 }, (_, i) => i).filter((i) => {
    const p = cubiePositionOfSticker(i);
    return p[0] * n[0] + p[1] * n[1] + p[2] * n[2] === 1;
  });
}

describe('net geometry', () => {
  it('faceletIndex and stickerPosition are inverses', () => {
    for (let i = 0; i < 54; i++) {
      const p = stickerPosition(i);
      expect(faceletIndex(p.face, p.row, p.col)).toBe(i);
    }
  });

  it('every sticker sits on an outer cubie facing its own face', () => {
    for (let i = 0; i < 54; i++) {
      const face = FACES[Math.floor(i / 9)]!;
      expect(stickerIndexAt(cubiePositionOfSticker(i), face)).toBe(i);
    }
  });

  it('assigns exactly 54 stickers to 26 cubies with the right counts', () => {
    const perCubie = new Map<string, number>();
    for (let i = 0; i < 54; i++) {
      const key = cubiePositionOfSticker(i).join(',');
      perCubie.set(key, (perCubie.get(key) ?? 0) + 1);
    }
    expect(perCubie.size).toBe(26);
    const counts = [...perCubie.values()].sort();
    expect(counts.filter((c) => c === 1)).toHaveLength(6);
    expect(counts.filter((c) => c === 2)).toHaveLength(12);
    expect(counts.filter((c) => c === 3)).toHaveLength(8);
  });

  it('a face turn only changes stickers in that layer', () => {
    for (const face of FACES) {
      const before = solvedFacelets();
      const after = applyMove(applyMove(before, { face: 'R', turns: 1 }), { face, turns: 1 });
      const mid = applyMove(before, { face: 'R', turns: 1 });
      const layer = new Set(layerStickerIndices(face));
      expect(layer.size).toBe(21);
      for (let i = 0; i < 54; i++) {
        if (!layer.has(i)) expect(after[i], `${face} moved sticker ${i}`).toBe(mid[i]);
      }
    }
  });
});
