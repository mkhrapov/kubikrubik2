import { invertMove, isRotation, parseActions, type Action, type Move } from '../cube';

/** The handful of move sequences the whole method is built from. */
export type AlgorithmId =
  | 'trigger'
  | 'trigger-back'
  | 'edge-right'
  | 'edge-left'
  | 'last-cross'
  | 'sune'
  | 'corner-cycle'
  | 'corner-twist';

export interface Algorithm {
  id: AlgorithmId;
  name: string;
  moves: string;
  /** What it does, in one line. */
  effect: string;
  /** Why it works, in a way that helps to remember it. */
  why: string;
}

export const ALGORITHMS: Record<AlgorithmId, Algorithm> = {
  trigger: {
    id: 'trigger',
    name: 'The trigger',
    moves: "R U R' U'",
    effect: 'Swaps the corner above the front-right slot with the one in it, twisting it a little.',
    why: 'Right side up, top out of the way, right side back down, top back. Four moves that almost undo each other: only the front-right corner and its neighbors change. Do it six times and the cube is back where it started, so you cannot get lost.',
  },
  'trigger-back': {
    id: 'trigger-back',
    name: 'The trigger, backwards',
    moves: "U R U' R'",
    effect: 'Drops in the corner when its first-layer color faces you.',
    why: 'These are the four moves of the trigger undone in reverse order. The corner goes into the slot from the other side, so it lands with the other twist.',
  },
  'edge-right': {
    id: 'edge-right',
    name: 'Edge to the right',
    moves: "U R U' R' U' F' U F",
    effect: 'Moves the front edge of the top layer into the middle layer on the right.',
    why: 'First move the edge away from where it wants to go. The first half (the trigger backwards) lifts the finished corner out and pairs it with the edge; the second half puts the pair back together.',
  },
  'edge-left': {
    id: 'edge-left',
    name: 'Edge to the left',
    moves: "U' L' U L U F U' F'",
    effect: 'Moves the front edge of the top layer into the middle layer on the left.',
    why: 'The exact mirror image of “edge to the right”: swap left and right hands and reverse every direction.',
  },
  'last-cross': {
    id: 'last-cross',
    name: 'Making the last cross',
    moves: "F R U R' U' F'",
    effect: 'Flips edges of the top layer: dot → corner shape → line → cross.',
    why: 'It is the trigger wrapped in F and F′. F brings the edges into the trigger’s reach, the trigger changes them, F′ restores the lower layers.',
  },
  sune: {
    id: 'sune',
    name: 'Cycling three edges',
    moves: "R U R' U R U2 R'",
    effect: 'Moves three edges of the top cross around, leaving the front one in place.',
    why: 'The right side goes up and down twice while the top keeps turning the same way. In total the top makes a full turn, so nothing below is disturbed and only pieces of the top layer trade places.',
  },
  'corner-cycle': {
    id: 'corner-cycle',
    name: 'Cycling three corners',
    moves: "U R U' L' U R' U' L",
    effect: 'Moves three top corners around; the front-right one stays where it is.',
    why: 'The right hand and the left hand take turns lifting a corner. Every move is undone later (U with U′, R with R′, L′ with L), just not in the same order, and that shuffles exactly three corners.',
  },
  'corner-twist': {
    id: 'corner-twist',
    name: 'Twisting a corner',
    moves: "R' D' R D",
    effect: 'Done twice, twists the front-right top corner by a third of a turn.',
    why: 'This is the trigger again, turned upside down. The lower layers get mixed up on the way, but after six rounds in total everything returns. All corners together always need a multiple of six rounds, so the cube fixes itself at the end.',
  },
};

export function algorithmActions(id: AlgorithmId, times = 1): Action[] {
  const once = parseActions(ALGORITHMS[id].moves);
  return Array.from({ length: times }, () => once).flat();
}

/** Plain-language direction for a move, from the point of view of the person holding the cube. */
export function describeAction(action: Action): string {
  if (isRotation(action)) {
    const { axis, turns } = action;
    if (axis === 'y') {
      if (turns === 2) return 'Turn the whole cube around so that the back faces you.';
      return turns === 1
        ? 'Turn the whole cube to the left: its right side now faces you.'
        : 'Turn the whole cube to the right: its left side now faces you.';
    }
    if (turns === 2) return 'Flip the whole cube upside down.';
    if (axis === 'x') {
      return turns === 1
        ? 'Tip the whole cube back: the front goes on top.'
        : 'Tip the whole cube towards you: the top comes to the front.';
    }
    return turns === 1
      ? 'Tip the whole cube over to the right.'
      : 'Tip the whole cube over to the left.';
  }
  const { face, turns } = action;
  if (turns === 2) return `${SIDE[face]}: half a turn (either way).`;
  return `${SIDE[face]}: a quarter turn ${turns === 1 ? DIRECTION[face][0] : DIRECTION[face][1]}.`;
}

const SIDE: Record<Move['face'], string> = {
  U: 'Top layer',
  D: 'Bottom layer',
  R: 'Right side',
  L: 'Left side',
  F: 'Front side',
  B: 'Back side',
};

/** How the near edge of each layer moves for [clockwise, counter-clockwise] turns. */
const DIRECTION: Record<Move['face'], [string, string]> = {
  U: ['to the left', 'to the right'],
  D: ['to the right', 'to the left'],
  R: ['up, away from you', 'down, towards you'],
  L: ['down, towards you', 'up, away from you'],
  F: ['clockwise', 'counter-clockwise'],
  B: [
    'clockwise as seen from behind (its top goes left)',
    'counter-clockwise as seen from behind (its top goes right)',
  ],
};

export function invertAction(action: Action): Action {
  if (!isRotation(action)) return invertMove(action);
  return { axis: action.axis, turns: action.turns === 2 ? 2 : action.turns === 1 ? 3 : 1 };
}
