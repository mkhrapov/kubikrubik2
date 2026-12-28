import { applyActions, solvedFacelets, type Face } from '../cube';
import type { Coloring } from '../scan/scheme';
import type { AlgorithmId } from './algorithms';
import type { Markup, StageId } from './lesson';
import { CORNER_SLOTS, EDGE_SLOTS, stickerAt, stickersOfSlot } from './pieces';

/** A cube of which only some stickers matter; the others are undefined. */
export interface GoalPicture {
  /** Whether to look at the cube from above or from below. */
  from: 'above' | 'below';
  stickers: (Face | undefined)[];
}

/** What a stage is about, independent of any particular cube. */
export interface StageInfo {
  id: StageId;
  name: string;
  goal: Markup;
  /** The thought behind it: the part worth remembering. */
  idea: Markup;
  /** What to look for or watch out for, for the cheat sheet and the intro. */
  tip?: Markup;
  algorithms: AlgorithmId[];
  picture: GoalPicture;
}

/** The solved cube as held during the lesson: last color on top, green in front. */
const SOLVED = applyActions(solvedFacelets(), [{ axis: 'z', turns: 2 }]);
const FIRST: Face = 'U';
const SIDES: readonly Face[] = ['F', 'R', 'B', 'L'];

const CENTERS = [0, 1, 2, 3, 4, 5].map((f) => f * 9 + 4);
const slots = (all: readonly string[], layer: (slot: string) => boolean) =>
  all.filter(layer).flatMap(stickersOfSlot);
const isLower = (s: string) => s.includes('D');
const isMiddle = (s: string) => !s.includes('D') && !s.includes('U');

const CROSS = [...CENTERS, ...slots(EDGE_SLOTS, isLower)];
const FIRST_LAYER = [...CROSS, ...slots(CORNER_SLOTS, isLower)];
const TWO_LAYERS = [...FIRST_LAYER, ...slots(EDGE_SLOTS, isMiddle)];
const TOP_CROSS = [...TWO_LAYERS, ...SIDES.map((s) => stickerAt(`U${s}`, 'U'))];
const ALL_EDGES = [...TWO_LAYERS, ...slots(EDGE_SLOTS, (s) => s.includes('U'))];

function picture(from: GoalPicture['from'], shown: readonly number[]): GoalPicture {
  const keep = new Set(shown);
  return { from, stickers: SOLVED.map((face, i) => (keep.has(i) ? face : undefined)) };
}

function daisyPicture(): GoalPicture {
  const goal = picture('above', CENTERS);
  for (const s of SIDES) goal.stickers[stickerAt(`U${s}`, 'U')] = FIRST;
  return goal;
}

/** Corners in their places but twisted: the state stage 7 aims for. */
function cornersHomePicture(): GoalPicture {
  const goal = picture(
    'above',
    Array.from({ length: 54 }, (_, i) => i),
  );
  const twist = ['U', 'R', 'F'].map((f) => stickerAt('UFR', f as Face));
  const colors = twist.map((i) => goal.stickers[i]);
  twist.forEach((i, k) => (goal.stickers[i] = colors[(k + 1) % 3]));
  return goal;
}

/** The eight stages of the method, worded for the given colors. */
export function stageInfo(colors: Coloring): Record<StageId, StageInfo> {
  const first = `{${colors.U}}`;
  const last = `{${colors.D}}`;
  const list: StageInfo[] = [
    {
      id: 'daisy',
      name: 'Make a daisy',
      goal: `Four ${first} petals around the ${last} center on top.`,
      idea: `What you really want is a ${first} cross at the bottom. Building it there directly is hard, because each new edge knocks out the last one. So first collect the four ${first} edges on top, where there is plenty of room. Their other color does not matter yet.`,
      tip: 'Before you turn a side up, make sure there is no finished petal above it. If there is, turn the top out of the way first.',
      algorithms: [],
      picture: daisyPicture(),
    },
    {
      id: 'cross',
      name: 'Fold the petals down',
      goal: `A ${first} cross at the bottom, and each of its edges also matches the center on its side.`,
      idea: `Every ${first} edge has a second color. Match that color with its center first. Then half a turn of that side takes the edge down with both colors in the right place.`,
      algorithms: [],
      picture: picture('below', CROSS),
    },
    {
      id: 'corners',
      name: 'Finish the first layer',
      goal: 'The whole bottom layer is solved.',
      idea: `Every corner goes in through the same gap, at the front right, and always with the same four moves: the trigger, [R U R' U']. The right side opens the gap, the top slides the corner over, the right side closes the gap again. Your ${first} cross comes apart and back together each time.`,
      tip: `Where is the ${first} sticker of the corner? On the right: do the trigger. In front: do it backwards. On top: do it three times.`,
      algorithms: ['trigger', 'trigger-back'],
      picture: picture('below', FIRST_LAYER),
    },
    {
      id: 'middle',
      name: 'Fill the middle layer',
      goal: 'The two lower layers are solved.',
      idea: `The four edges without any ${last} belong in the middle layer. You briefly take a finished corner out, pair it with the edge on top, and put the two back in together.`,
      tip: 'The first move of the sequence always takes the edge away from where it wants to go.',
      algorithms: ['edge-right', 'edge-left'],
      picture: picture('above', TWO_LAYERS),
    },
    {
      id: 'last-cross',
      name: 'Make the cross on top',
      goal: `A ${last} cross on top. Corners and side colors do not matter yet.`,
      idea: `From now on, every sequence has to leave the two lower layers as they were. That is why you cannot just turn pieces into place any more. Look only at the four edges on top. You will see a dot, an “L”, a line or a cross, and the same sequence always takes you one picture further.`,
      tip: 'Hold the L so that it points to the back and to the left. Hold the line from left to right.',
      algorithms: ['last-cross'],
      picture: picture('above', TOP_CROSS),
    },
    {
      id: 'last-edges',
      name: 'Line up the cross',
      goal: `The edges of the ${last} cross also match the centers on their sides.`,
      idea: `The top edges now face the right way, but they may be in the wrong order. Turn the top and count how many match their centers: all four, or exactly two. If it is two, the sequence sends three edges around in a circle and sorts them out.`,
      tip: 'Hold the two matching edges at the back and on the right. If they are opposite each other, do the sequence once and look again.',
      algorithms: ['sune'],
      picture: picture('above', ALL_EDGES),
    },
    {
      id: 'last-corners',
      name: 'Send the corners home',
      goal: 'Every top corner sits between its own three centers. It may still be twisted.',
      idea: 'Do not look at which way a corner faces, only at which three colors it has. Find one that is already in the right spot and hold it at the front right: the sequence leaves that one alone and sends the other three around in a circle.',
      tip: 'If no corner is in the right spot, do the sequence once from any side. Then one will be.',
      algorithms: ['corner-cycle'],
      picture: cornersHomePicture(),
    },
    {
      id: 'last-twist',
      name: 'Twist the corners',
      goal: 'The cube is solved.',
      idea: `Four moves, [R' D' R D], done twice twist the corner at the front right by a third of a turn. They also mix up the lower layers, but in a way that cancels out once all corners are done. So trust it, and finish every round.`,
      tip: 'Never turn the whole cube in this stage. To get to the next corner, turn only the top.',
      algorithms: ['corner-twist'],
      picture: picture(
        'above',
        SOLVED.map((_, i) => i),
      ),
    },
  ];
  return Object.fromEntries(list.map((s) => [s.id, s])) as Record<StageId, StageInfo>;
}

export const STAGE_IDS: readonly StageId[] = [
  'daisy',
  'cross',
  'corners',
  'middle',
  'last-cross',
  'last-edges',
  'last-corners',
  'last-twist',
];
