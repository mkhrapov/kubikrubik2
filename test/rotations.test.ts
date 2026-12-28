import { describe, expect, it } from 'vitest';
import {
  applyActions,
  centersOf,
  formatActions,
  isSolved,
  parseActions,
  solvedFacelets,
} from '../src/cube';

const run = (alg: string) => applyActions(solvedFacelets(), parseActions(alg));

describe('whole-cube rotations', () => {
  it('turn the centers the way the notation says', () => {
    // y follows U: what was on the right comes to the front.
    expect(centersOf(run('y'))).toMatchObject({ U: 'U', D: 'D', F: 'R', L: 'F', B: 'L', R: 'B' });
    // x follows R: the front goes to the top.
    expect(centersOf(run('x'))).toMatchObject({ R: 'R', L: 'L', U: 'F', F: 'D' });
    // z follows F: the top goes to the right.
    expect(centersOf(run('z'))).toMatchObject({ F: 'F', B: 'B', R: 'U', U: 'L' });
  });

  it('do not change whether the cube is solved', () => {
    expect(isSolved(run("x y' z2 y x'"))).toBe(true);
  });

  it('four quarter turns are the identity', () => {
    for (const axis of ['x', 'y', 'z']) {
      expect(run(`${axis} ${axis} ${axis} ${axis}`)).toEqual(solvedFacelets());
    }
  });

  it('carry the faces with them: turning R after y is turning the old B', () => {
    expect(run("y R y'")).toEqual(run('B'));
    expect(run("x U x'")).toEqual(run('F'));
    expect(run("z R z'")).toEqual(run('U'));
  });

  it('round-trip through notation', () => {
    expect(formatActions(parseActions("y R U2 x' F' z2"))).toBe("y R U2 x' F' z2");
  });
});
