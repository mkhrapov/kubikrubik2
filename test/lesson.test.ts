import { describe, expect, it } from 'vitest';
import {
  applyActions,
  isRotation,
  isSolved,
  parseActions,
  parseMoves,
  solvedFacelets,
  applyMoves,
  type Face,
  type Facelets,
} from '../src/cube';
import { SCHEMES } from '../src/scan/scheme';
import { ALGORITHMS, algorithmActions } from '../src/teach/algorithms';
import { buildLesson, lessonActions, type LessonStage, type StageId } from '../src/teach/lesson';
import {
  CORNER_SLOTS,
  EDGE_SLOTS,
  centerFace,
  findPiece,
  isPlaced,
  stickerAt,
  stickersOfSlot,
} from '../src/teach/pieces';
import { makeRng, randomScramble } from './support/random';

const scrambled = (alg: string): Facelets => applyMoves(solvedFacelets(), parseMoves(alg));

const rng = makeRng(2024);
const SCRAMBLES = Array.from({ length: 400 }, () => randomScramble(rng));

const SIDES: Face[] = ['F', 'R', 'B', 'L'];
const firstEdges = SIDES.map((s): Face[] => ['U', s]);
const firstCorners = SIDES.map((s, i): Face[] => ['U', s, SIDES[(i + 1) % 4]!]);
const middleEdges = SIDES.map((s, i): Face[] => [s, SIDES[(i + 1) % 4]!]);

/** What must be true of the cube when each stage ends. */
const GOALS: Record<StageId, (s: Facelets) => boolean> = {
  daisy: (s) =>
    firstEdges.every((e) => findPiece(s, e).facing.U === 'U') ||
    firstEdges.every((e) => isPlaced(s, e)),
  cross: (s) => firstEdges.every((e) => isPlaced(s, e)),
  corners: (s) => [...firstEdges, ...firstCorners].every((p) => isPlaced(s, p)),
  middle: (s) => [...firstEdges, ...firstCorners, ...middleEdges].every((p) => isPlaced(s, p)),
  'last-cross': (s) => SIDES.every((f) => s[stickerAt(`U${f}`, 'U')] === 'D'),
  'last-edges': (s) => SIDES.every((f) => isPlaced(s, ['D', f])),
  'last-corners': (s) =>
    CORNER_SLOTS.filter((c) => c.includes('U')).every((slot) => {
      const have = stickersOfSlot(slot)
        .map((i) => s[i])
        .sort()
        .join('');
      const want = [...slot]
        .map((f) => s['URFDLB'.indexOf(f) * 9 + 4])
        .sort()
        .join('');
      return have === want;
    }),
  'last-twist': isSolved,
};

function play(stage: LessonStage, state: Facelets): Facelets {
  return stage.steps.reduce(
    (s, step) =>
      applyActions(
        s,
        step.parts.flatMap((p) => p.actions),
      ),
    state,
  );
}

describe('buildLesson', () => {
  it('solves every scramble and reaches the goal of each stage on the way', () => {
    for (const scramble of SCRAMBLES) {
      const lesson = buildLesson(scrambled(scramble), SCHEMES.western);
      let state = lesson.start;
      for (const stage of lesson.stages) {
        state = play(stage, state);
        expect(GOALS[stage.id](state), `${stage.id} after ${scramble}`).toBe(true);
      }
      expect(isSolved(state), scramble).toBe(true);
    }
  });

  it('keeps the last color on top from start to finish', () => {
    for (const scramble of SCRAMBLES.slice(0, 40)) {
      const lesson = buildLesson(scrambled(scramble), SCHEMES.western);
      expect(centerFace(lesson.start, 'D')).toBe('U');
      expect(lessonActions(lesson).every((a) => !isRotation(a) || a.axis === 'y')).toBe(true);
    }
  });

  it('stays within a length a person will put up with', () => {
    const turns = SCRAMBLES.map(
      (s) =>
        lessonActions(buildLesson(scrambled(s), SCHEMES.western)).filter((a) => !isRotation(a))
          .length,
    ).sort((a, b) => a - b);
    expect(turns[200]).toBeLessThan(150);
    expect(turns[399]).toBeLessThan(230);
  });

  it('never repeats a last-layer case more often than the method promises', () => {
    for (const scramble of SCRAMBLES) {
      const { stages } = buildLesson(scrambled(scramble), SCHEMES.western);
      const steps = Object.fromEntries(stages.map((s) => [s.id, s.steps.length]));
      expect(steps['last-cross']).toBeLessThanOrEqual(3); // dot, L, line
      expect(steps['last-edges']).toBeLessThanOrEqual(3); // opposite, adjacent, line up
      expect(steps['last-corners']).toBeLessThanOrEqual(3); // none, then up to two rounds
      expect(steps['last-twist']).toBeLessThanOrEqual(5); // four corners and the final turn
    }
  });

  it('has nothing to do on a solved cube', () => {
    const lesson = buildLesson(solvedFacelets(), SCHEMES.western);
    expect(lessonActions(lesson)).toEqual([]);
  });

  it('talks about the colors of the actual cube', () => {
    const text = (scheme: 'western' | 'japanese') =>
      JSON.stringify(buildLesson(scrambled(SCRAMBLES[0]!), SCHEMES[scheme]).stages.slice(4));
    expect(text('western')).toContain('{yellow}');
    expect(text('western')).not.toContain('{white}');
    // On a Japanese cube blue is opposite white, so the last layer is blue.
    expect(text('japanese')).toContain('{blue}');
    expect(text('japanese')).not.toContain('{white}');
  });
});

describe('what the algorithm cards claim', () => {
  const run = (alg: string, times = 1) =>
    applyActions(solvedFacelets(), Array.from({ length: times }, () => parseActions(alg)).flat());
  /** Slots whose piece moved or twisted. */
  const changed = (state: Facelets, slots: readonly string[]) =>
    slots.filter((slot) => stickersOfSlot(slot).some((i) => state[i] !== solvedFacelets()[i]));

  it('the trigger swaps the two front-right corners and has order six', () => {
    const s = run(ALGORITHMS.trigger.moves);
    expect(findPiece(s, ['U', 'F', 'R']).slot).toBe('DFR');
    expect(findPiece(s, ['D', 'F', 'R']).slot).toBe('UFR');
    expect(isSolved(run(ALGORITHMS.trigger.moves, 6))).toBe(true);
  });

  it('trigger-back undoes the trigger', () => {
    expect(isSolved(run(`${ALGORITHMS.trigger.moves} ${ALGORITHMS['trigger-back'].moves}`))).toBe(
      true,
    );
  });

  it('edge sequences only disturb one middle edge and the top layer', () => {
    for (const [id, slot] of [
      ['edge-right', 'FR'],
      ['edge-left', 'FL'],
    ] as const) {
      const s = run(ALGORITHMS[id].moves);
      expect(findPiece(s, ['U', 'F']).slot).toBe(slot);
      const below = [...EDGE_SLOTS, ...CORNER_SLOTS].filter((x) => !x.includes('U') && x !== slot);
      expect(changed(s, below)).toEqual([]);
    }
  });

  it('last-layer sequences leave the two lower layers alone', () => {
    for (const id of ['last-cross', 'sune', 'corner-cycle'] as const) {
      const s = run(ALGORITHMS[id].moves);
      expect(
        changed(
          s,
          [...EDGE_SLOTS, ...CORNER_SLOTS].filter((x) => !x.includes('U')),
        ),
      ).toEqual([]);
    }
  });

  it('sune cycles three edges and leaves the front one', () => {
    const s = run(ALGORITHMS.sune.moves);
    expect(changed(s, EDGE_SLOTS)).toEqual(['UR', 'UB', 'UL']);
  });

  it('corner-cycle moves three corners, not the front-right one, and no edges', () => {
    const s = run(ALGORITHMS['corner-cycle'].moves);
    expect(changed(s, EDGE_SLOTS)).toEqual([]);
    expect(changed(s, CORNER_SLOTS)).toEqual(['UFL', 'UBR', 'UBL']);
  });

  it('two rounds of corner-twist twist the corner; six restore the cube', () => {
    const twice = applyActions(solvedFacelets(), algorithmActions('corner-twist', 2));
    const at = findPiece(twice, ['U', 'F', 'R']);
    expect(at.slot).toBe('UFR');
    expect(at.facing.U).not.toBe('U');
    expect(isSolved(run(ALGORITHMS['corner-twist'].moves, 6))).toBe(true);
  });
});
