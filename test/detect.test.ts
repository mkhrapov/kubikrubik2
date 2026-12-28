import { describe, expect, it } from 'vitest';
import { applyMoves, parseMoves, solvedFacelets, type Facelets } from '../src/cube';
import { observeFrame } from '../src/scan/detect';
import { fuse, toFaceGroup } from '../src/scan/fusion';
import {
  CLEAN_LOOK,
  SyntheticCamera,
  quatFromAxisAngle,
  quatMultiply,
  type CameraLook,
  type Pose,
} from './support/syntheticCamera';

const CUBE = applyMoves(solvedFacelets(), parseMoves("R U2 F' L D B' R2 U F"));

/** Seen across a corner: three sides at once. */
const CORNER: Pose = {
  rotation: quatMultiply(quatFromAxisAngle([1, 0, 0], 0.62), quatFromAxisAngle([0, 1, 0], -0.78)),
  position: [0.3, -0.2, -11],
};

/** Mostly from the front, as people hold it. */
const FRONT: Pose = {
  rotation: quatMultiply(quatFromAxisAngle([1, 0, 0], 0.4), quatFromAxisAngle([0, 1, 0], -0.25)),
  position: [0.3, -0.2, -11],
};

function shoot(look: Partial<CameraLook>, pose: Pose, cube: Facelets = CUBE) {
  return new SyntheticCamera(640, 360, cube, 'western', { ...CLEAN_LOOK, ...look }, 7).shoot([
    pose,
  ]);
}

describe('finding the cube in a picture', () => {
  it.each<[string, Partial<CameraLook>]>([
    ['black', {}],
    ['white', { body: 'white' }],
    ['stickerless', { body: 'stickerless' }],
  ])('sees three connected sides of a %s cube', (_, look) => {
    const frame = observeFrame(shoot(look, CORNER));
    expect(frame.faces).toHaveLength(3);
    expect(frame.edges).toHaveLength(3);
    // The three sides show 27 stickers; all of them have to be read correctly.
    const read = fuse([toFaceGroup(frame)!])!;
    const shown = read.evidence.flatMap((w, i) => (w > 0.3 ? [i] : []));
    expect(shown.length).toBeGreaterThanOrEqual(24);
    expect(shown.map((i) => read.facelets[i])).toEqual(shown.map((i) => CUBE[i]));
  });

  it('copes with fingers, a busy background and warm light', () => {
    const look = { fingers: true, clutter: true, noise: 4, tint: [1.2, 0.95, 0.65] as const };
    const frame = observeFrame(shoot(look, FRONT));
    expect(frame.faces.length).toBeGreaterThanOrEqual(1);
    // Whatever was found has to be a real side of the cube, not a pattern in the background.
    for (const { corners } of frame.faces) {
      const x = corners.reduce((s, p) => s + p.x, 0) / 4;
      const y = corners.reduce((s, p) => s + p.y, 0) / 4;
      expect(Math.hypot(x - 330, y - 175)).toBeLessThan(110);
    }
  });

  it('sees nothing where there is no cube', () => {
    const away: Pose = { ...CORNER, position: [60, 0, -11] };
    expect(observeFrame(shoot({ clutter: true }, away)).faces).toHaveLength(0);
  });
});
