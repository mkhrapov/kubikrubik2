import { describe, expect, it } from 'vitest';
import { applyMoves, parseMoves, solvedFacelets } from '../src/cube';
import type { FrameObservation } from '../src/scan/detect';
import { fuse, toFaceGroup, type Fusion } from '../src/scan/fusion';
import { SCHEME_NAMES } from '../src/scan/scheme';
import { REAL_SCANS } from './fixtures/realScans';
import { ObservedCube } from './support/observations';
import { makeRng, randomScramble } from './support/random';

function fuseFrames(frames: FrameObservation[]): Fusion {
  return fuse(frames.map((f) => toFaceGroup(f)!))!;
}

function randomCube(seed: number) {
  const rng = makeRng(seed);
  const truth = applyMoves(solvedFacelets(), parseMoves(randomScramble(rng)));
  return { rng, truth };
}

describe.each(SCHEME_NAMES)('piecing together a %s cube', (scheme) => {
  it('needs only two opposite corner views', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { rng, truth } = randomCube(seed);
      const cube = ObservedCube.of(truth, scheme, rng);
      const f = fuseFrames([cube.frame('URF'), cube.frame('DBL')]);
      expect(f.scheme).toBe(scheme);
      expect(f.facelets.join('')).toBe(truth.join(''));
      expect(f.margin).toBeGreaterThan(12);
      expect(f.connected).toBe(true);
    }
  });

  it('fits a face seen alone to the neighbors it is seen with later', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { rng, truth } = randomCube(seed);
      // Dim pictures: no single view is conclusive by itself.
      const cube = ObservedCube.of(truth, scheme, rng, 0.6);
      const f = fuseFrames(
        ['FD', 'LD', 'R', 'R', 'R', 'R', 'R', 'U', 'U', 'UR', 'LB', 'B'].map((x) => cube.frame(x)),
      );
      expect(f.scheme).toBe(scheme);
      expect(f.facelets.join('')).toBe(truth.join(''));
      expect(f.connected).toBe(true);
    }
  });

  it('ignores grids that slipped onto the neighboring face', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { rng, truth } = randomCube(seed);
      const cube = ObservedCube.of(truth, scheme, rng);
      const f = fuseFrames([
        ...Array.from({ length: 12 }, () => cube.slipped('F', 'U')),
        ...['UF', 'FR', 'RB', 'BL', 'LD', 'DF', 'UL'].map((x) => cube.frame(x)),
      ]);
      expect(f.scheme).toBe(scheme);
      expect(f.facelets.join('')).toBe(truth.join(''));
    }
  });
});

it('reads a real webcam scan of a Japanese cube, shown one side at a time', () => {
  for (const scan of REAL_SCANS) {
    const cube = new ObservedCube(makeRng(1), scan.samples);
    const f = fuseFrames([...'URFDLB'].map((x) => cube.frame(x)));
    expect(f.scheme).toBe('japanese');
    expect(f.facelets.join('')).toBe(scan.truth);
  }
});
