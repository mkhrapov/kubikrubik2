import { applyActions, centersOf, isSolved, type Action, type Face, type Facelets } from '../cube';
import type { Coloring } from '../scan/scheme';
import { algorithmActions, type AlgorithmId } from './algorithms';
import { centerFace, findPiece, homeSlot, isPlaced, stickerAt, type Slot } from './pieces';

/**
 * Texts use a little markup, rendered by ui/richText.ts:
 *   {white}     a color, shown with a swatch
 *   [R U R']    moves in notation
 */
export type Markup = string;

export type StageId =
  | 'daisy'
  | 'cross'
  | 'corners'
  | 'middle'
  | 'last-cross'
  | 'last-edges'
  | 'last-corners'
  | 'last-twist';

export interface StepPart {
  /** What these moves achieve. */
  say: Markup;
  actions: Action[];
  algorithm?: AlgorithmId;
  times?: number;
}

export interface LessonStep {
  title: Markup;
  /** How to recognize this situation on the cube. */
  look: Markup;
  parts: StepPart[];
  /** Pieces this step is about, by their colors (home faces). */
  focus: Face[][];
}

export interface LessonStage {
  id: StageId;
  steps: LessonStep[];
}

export interface Lesson {
  /** The cube as held at the start: last color on top. */
  start: Facelets;
  stages: LessonStage[];
}

/**
 * Colors are written as home faces of the scanned cube, which has white on U.
 * The method builds white first, at the bottom, and finishes with the color
 * opposite white: yellow on Western cubes, blue on Japanese ones.
 */
const FIRST: Face = 'U';
const LAST: Face = 'D';
const SIDES: readonly Face[] = ['F', 'R', 'B', 'L'];

/** Turns the scanned cube over so that the last color is on top and green stays in front. */
const TO_START: Action[] = [{ axis: 'z', turns: 2 }];

const FIRST_EDGES = SIDES.map((s): Face[] => [FIRST, s]);
const FIRST_CORNERS = SIDES.map((s, i): Face[] => [FIRST, s, SIDES[(i + 1) % 4]!]);
const MIDDLE_EDGES = SIDES.map((s, i): Face[] => [s, SIDES[(i + 1) % 4]!]);
const LAST_EDGES = SIDES.map((s): Face[] => [LAST, s]);
const LAST_CORNERS = SIDES.map((s, i): Face[] => [LAST, s, SIDES[(i + 1) % 4]!]);

/** Layer-by-layer solution of `facelets`, explained step by step in the cube's own colors. */
export function buildLesson(facelets: Facelets, colors: Coloring): Lesson {
  const start = applyActions(facelets, TO_START);
  return { start, stages: new Teacher(start, colors).teach() };
}

/** Clockwise quarter turns of U that carry the front spot to each side. */
const U_ORDER: readonly Face[] = ['F', 'L', 'B', 'R'];

function turnsBetween(from: Face, to: Face): 0 | 1 | 2 | 3 {
  return ((U_ORDER.indexOf(to) - U_ORDER.indexOf(from) + 4) % 4) as 0 | 1 | 2 | 3;
}

function turnTop(turns: number): Action[] {
  const t = turns % 4;
  return t === 0 ? [] : [{ face: 'U', turns: t as 1 | 2 | 3 }];
}

/** Turns the whole cube so that `face` comes to the front. */
function bringToFront(face: Face): Action[] {
  const t = turnsBetween(face, 'F');
  return t === 0 ? [] : [{ axis: 'y', turns: t }];
}

const effort = (parts: readonly StepPart[]) => parts.reduce((s, p) => s + p.actions.length, 0);

class Teacher {
  private stages: LessonStage[] = [];

  constructor(
    private state: Facelets,
    private readonly colors: Coloring,
  ) {}

  teach(): LessonStage[] {
    const crossDone = FIRST_EDGES.every((e) => isPlaced(this.state, e));
    this.stage('daisy', () => (crossDone ? undefined : this.daisyStep()));
    this.stage('cross', () => this.crossStep());
    this.stage('corners', () => this.cornerStep());
    this.stage('middle', () => this.middleStep());
    this.stage('last-cross', () => this.lastCrossStep());
    this.stage('last-edges', () => this.lastEdgesStep());
    this.stage('last-corners', () => this.lastCornersStep());
    this.stage('last-twist', () => this.lastTwistStep());
    if (!isSolved(this.state)) throw new Error('The lesson did not solve the cube');
    return this.stages;
  }

  /** Asks for steps until there is nothing left to do in this stage. */
  private stage(id: StageId, next: () => LessonStep | undefined): void {
    const steps: LessonStep[] = [];
    for (let step = next(); step; step = next()) {
      if (steps.length > 20) throw new Error(`Stage ${id} does not finish`);
      step.parts = step.parts.filter((p) => p.actions.length > 0);
      this.state = applyActions(
        this.state,
        step.parts.flatMap((p) => p.actions),
      );
      steps.push(step);
    }
    this.stages.push({ id, steps });
  }

  /** Markup for a color given by its home face. */
  private c(face: Face): Markup {
    return `{${this.colors[face]}}`;
  }

  private name(piece: readonly Face[]): Markup {
    const names = piece.map((f) => this.c(f));
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }

  // --- 1. Daisy: four white petals around the last color's center -----------------

  private isPetal(state: Facelets, side: Face): boolean {
    return state[stickerAt(`U${side}`, 'U')] === FIRST;
  }

  private daisyStep(): LessonStep | undefined {
    const plans = FIRST_EDGES.map((edge) => ({ edge, plan: this.petalPlan(edge) })).filter(
      (p) => p.plan !== undefined,
    );
    if (plans.length === 0) return undefined;
    const { edge, plan } = plans.reduce((a, b) =>
      effort(b.plan!.parts) < effort(a.plan!.parts) ? b : a,
    );
    return { title: `Petal: ${this.name(edge)}`, focus: [edge], ...plan! };
  }

  /** How to turn one white edge into a petal, or undefined if it already is one. */
  private petalPlan(edge: Face[]): Pick<LessonStep, 'look' | 'parts'> | undefined {
    const { slot, facing } = findPiece(this.state, edge);
    const white = facing[FIRST]!;
    const other = facing[edge[1]!]!;
    if (white === 'U') return undefined;
    const w = this.c(FIRST);
    let state = this.state;
    const parts: StepPart[] = [];
    const add = (say: Markup, actions: Action[]) => {
      parts.push({ say, actions });
      state = applyActions(state, actions);
    };
    /** Turns the top until the spot above `side` holds no petal that would be lost. */
    const clear = (side: Face) => {
      let turns = 0;
      while (this.isPetal(applyActions(state, turnTop(turns)), side)) turns++;
      add('Turn the top so that a finished petal is not in the way.', turnTop(turns));
    };

    if (white === 'D') {
      add(
        `Turn the cube so that this edge is at the bottom of the front side.`,
        bringToFront(other),
      );
      clear('F');
      add(`Half a turn of the front carries it straight up: ${w} now faces up.`, [
        { face: 'F', turns: 2 },
      ]);
      return { look: `${w} faces the floor, in the bottom layer.`, parts };
    }

    add(`Turn the cube so that the ${w} side of this edge faces you.`, bringToFront(white));
    let look: Markup;
    let side: Face;
    if (slot.includes('U')) {
      look = `It is in the top layer, but ${w} looks sideways instead of up.`;
      add('Turn the front so that the edge moves down to the right-hand side.', [
        { face: 'F', turns: 1 },
      ]);
      side = 'R';
    } else if (slot.includes('D')) {
      look = `It is in the bottom layer and ${w} looks sideways.`;
      clear('F');
      add('Turn the front so that the edge moves up to the right-hand side.', [
        { face: 'F', turns: 3 },
      ]);
      side = 'R';
    } else {
      look = `It is in the middle layer. ${w} faces sideways, so one turn can lift it.`;
      side = findPiece(state, edge).slot === 'FR' ? 'R' : 'L';
    }
    clear(side);
    add(
      `Turn the ${side === 'R' ? 'right' : 'left'} side up. The ${w} sticker that faced you now faces up: a petal.`,
      [{ face: side, turns: side === 'R' ? 1 : 3 }],
    );
    return { look, parts };
  }

  // --- 2. White cross: fold the petals down ---------------------------------------

  private crossStep(): LessonStep | undefined {
    const petals = FIRST_EDGES.filter((e) => findPiece(this.state, e).facing[FIRST] === 'U');
    const plans = petals.map((edge) => {
      const color = edge[1]!;
      const from = findPiece(this.state, edge).facing[color]!;
      const to = centerFace(this.state, color);
      return { edge, color, to, turns: turnsBetween(from, to) };
    });
    if (plans.length === 0) return undefined;
    // Prefer a petal that is already above its center, then one in front.
    const rank = (p: (typeof plans)[number]) => (p.turns ? 2 : 0) + (p.to === 'F' ? 0 : 1);
    const { edge, color, to, turns } = plans.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    const w = this.c(FIRST);
    return {
      title: `Fold down the ${this.name(edge)} petal`,
      focus: [edge],
      look:
        turns === 0
          ? `The side of this petal is ${this.c(color)}, and it already sits above the ${this.c(color)} center.`
          : `The side of this petal is ${this.c(color)}. It has to go above the ${this.c(color)} center first.`,
      parts: [
        {
          say: `Turn the top until the side of the petal and the center below it are both ${this.c(color)}.`,
          actions: turnTop(turns),
        },
        { say: `Turn the cube so that ${this.c(color)} faces you.`, actions: bringToFront(to) },
        {
          say: `Half a turn of the front takes the petal down to the ${w} center.`,
          actions: [{ face: 'F', turns: 2 }],
        },
      ],
    };
  }

  // --- 3. White corners -------------------------------------------------------------

  /** Whole-cube turn that brings a bottom or middle slot to the front right. */
  private slotToFrontRight(slot: Slot): Action[] {
    const sides = [...slot].filter((f) => f !== 'U' && f !== 'D').join('');
    const turns = { FR: 0, BR: 1, BL: 2, FL: 3 }[sides]!;
    return turns === 0 ? [] : [{ axis: 'y', turns: turns as 1 | 2 | 3 }];
  }

  private cornerStep(): LessonStep | undefined {
    const open = FIRST_CORNERS.filter((c) => !isPlaced(this.state, c));
    if (open.length === 0) return undefined;
    const w = this.c(FIRST);

    const plans = open.flatMap((corner) => {
      if (!findPiece(this.state, corner).slot.includes('U')) return [];
      const turnCube = this.slotToFrontRight(homeSlot(this.state, corner));
      const held = applyActions(this.state, turnCube);
      const turns = turnsBetween(cornerSpot(findPiece(held, corner).slot), 'F');
      const ready = applyActions(held, turnTop(turns));
      const facing = findPiece(ready, corner).facing[FIRST]!;
      const finish: StepPart =
        facing === 'R'
          ? {
              say: `${w} faces right, so one trigger drops the corner in.`,
              actions: algorithmActions('trigger'),
              algorithm: 'trigger',
            }
          : facing === 'F'
            ? {
                say: `${w} faces you, so do the trigger backwards.`,
                actions: algorithmActions('trigger-back'),
                algorithm: 'trigger-back',
              }
            : {
                say: `${w} faces up. Do the trigger three times: in, out and in again. Each round twists the corner a little more until ${w} points down.`,
                actions: algorithmActions('trigger', 3),
                algorithm: 'trigger',
                times: 3,
              };
      const parts: StepPart[] = [
        {
          say: `Turn the cube so that the gap between ${this.c(corner[1]!)} and ${this.c(corner[2]!)} is at the front right.`,
          actions: turnCube,
        },
        { say: 'Turn the top until the corner is right above the gap.', actions: turnTop(turns) },
        finish,
      ];
      return [{ corner, parts }];
    });

    if (plans.length > 0) {
      const { corner, parts } = plans.reduce((a, b) => (effort(b.parts) < effort(a.parts) ? b : a));
      return {
        title: `Corner: ${this.name(corner)}`,
        focus: [corner],
        look: `Find a corner with ${w} in the top layer. The other two colors of this one are ${this.c(corner[1]!)} and ${this.c(corner[2]!)}, so it belongs in the bottom layer between those two centers.`,
        parts,
      };
    }

    const corner = open[0]!;
    return {
      title: `Free the ${this.name(corner)} corner`,
      focus: [corner],
      look: `No ${w} corner is left in the top layer, but this one is stuck in the bottom layer ${
        findPiece(this.state, corner).slot === homeSlot(this.state, corner)
          ? 'with the wrong twist'
          : 'in the wrong place'
      }. Take it out first.`,
      parts: [
        {
          say: 'Turn the cube so that the stuck corner is at the front right.',
          actions: this.slotToFrontRight(findPiece(this.state, corner).slot),
        },
        {
          say: 'One trigger swaps it out to the top layer.',
          actions: algorithmActions('trigger'),
          algorithm: 'trigger',
        },
      ],
    };
  }

  // --- 4. Middle layer edges --------------------------------------------------------

  private middleStep(): LessonStep | undefined {
    const open = MIDDLE_EDGES.filter((e) => !isPlaced(this.state, e));
    if (open.length === 0) return undefined;
    const last = this.c(LAST);

    const plans = open.flatMap((edge) => {
      const { slot, facing } = findPiece(this.state, edge);
      if (!slot.includes('U')) return [];
      const [up, out] = facing[edge[0]!] === 'U' ? edge : [edge[1]!, edge[0]!];
      const turnCube = bringToFront(centerFace(this.state, out!));
      const held = applyActions(this.state, turnCube);
      const turns = turnsBetween(findPiece(held, edge).facing[out!]!, 'F');
      const right = centerFace(held, up!) === 'R';
      const id: AlgorithmId = right ? 'edge-right' : 'edge-left';
      const parts: StepPart[] = [
        {
          say: `Start with the color on its side: turn the cube so that the ${this.c(out!)} center faces you.`,
          actions: turnCube,
        },
        {
          say: `Turn the top until the edge is above it, so that ${this.c(out!)} makes a straight line down the front.`,
          actions: turnTop(turns),
        },
        {
          say: `Now the color on top decides: the ${this.c(up!)} center is on the ${right ? 'right' : 'left'}, so the edge goes to the ${right ? 'right' : 'left'}.`,
          actions: algorithmActions(id),
          algorithm: id,
        },
      ];
      return [{ edge, up: up!, out: out!, parts }];
    });

    if (plans.length > 0) {
      const { edge, up, out, parts } = plans.reduce((a, b) =>
        effort(b.parts) < effort(a.parts) ? b : a,
      );
      return {
        title: `Edge: ${this.name(edge)}`,
        focus: [edge],
        look: `Find an edge in the top layer without any ${last}: it belongs in the middle layer. This one shows ${this.c(up)} on top and ${this.c(out)} on its side.`,
        parts,
      };
    }

    const edge = open[0]!;
    return {
      title: `Free the ${this.name(edge)} edge`,
      focus: [edge],
      look: `Every edge in the top layer has ${last}, but this one sits wrong in the middle layer. Push it out by putting any other edge in its place.`,
      parts: [
        {
          say: 'Turn the cube so that the wrong edge is at the front right.',
          actions: this.slotToFrontRight(findPiece(this.state, edge).slot),
        },
        {
          say: 'The usual sequence pushes it up into the top layer.',
          actions: algorithmActions('edge-right'),
          algorithm: 'edge-right',
        },
      ],
    };
  }

  // --- 5. Cross on the last side ----------------------------------------------------

  private lastCrossStep(): LessonStep | undefined {
    const last = this.c(LAST);
    const up = (state: Facelets) => SIDES.filter((s) => state[stickerAt(`U${s}`, 'U')] === LAST);
    const now = up(this.state);
    if (now.length === 4) return undefined;
    const part = (say: Markup): StepPart => ({
      say,
      actions: algorithmActions('last-cross'),
      algorithm: 'last-cross',
    });
    if (now.length === 0) {
      return {
        title: `Only a ${last} dot`,
        focus: LAST_EDGES,
        look: `Look only at the center and the four edges on top, not at the corners. None of the edges shows ${last}.`,
        parts: [part('It does not matter how you hold it. Afterwards two edges will point up.')],
      };
    }
    const line = turnsBetween(now[0]!, now[1]!) === 2;
    const wanted: Face[] = line ? ['L', 'R'] : ['B', 'L'];
    let turns = 0;
    while (!wanted.every((s) => up(applyActions(this.state, turnTop(turns))).includes(s))) turns++;
    return line
      ? {
          title: `A ${last} line`,
          focus: LAST_EDGES,
          look: `Center and edges show a straight ${last} line. (Ignore the corners.)`,
          parts: [
            {
              say: 'Turn the top so that the line runs from left to right.',
              actions: turnTop(turns),
            },
            part('Now the sequence completes the cross.'),
          ],
        }
      : {
          title: `A ${last} corner shape`,
          focus: LAST_EDGES,
          look: `Center and edges show a ${last} “L”. (Ignore the corners.)`,
          parts: [
            {
              say: 'Turn the top so that the L points to the back and to the left, like clock hands at nine.',
              actions: turnTop(turns),
            },
            part('This turns the L into a line. One more round will make the cross.'),
          ],
        };
  }

  // --- 6. Line the cross up with the side centers -----------------------------------

  private lastEdgesStep(): LessonStep | undefined {
    const matching = (state: Facelets) =>
      SIDES.filter((s) => state[stickerAt(`U${s}`, s)] === centersOf(state)[s]);
    if (matching(this.state).length === 4) return undefined;
    const options = [0, 1, 2, 3].map((turns) => ({
      turns,
      match: matching(applyActions(this.state, turnTop(turns))),
    }));
    const all = options.find((o) => o.match.length === 4);
    if (all) {
      return {
        title: 'Line up the cross',
        focus: LAST_EDGES,
        look: 'The four edges are in the right order. They only need to turn together.',
        parts: [
          {
            say: 'Turn the top until every edge matches the center below it.',
            actions: turnTop(all.turns),
          },
        ],
      };
    }
    const pairs = options.filter((o) => o.match.length === 2);
    const adjacent = pairs.find((o) => turnsBetween(o.match[0]!, o.match[1]!) !== 2);
    const { turns, match } = adjacent ?? pairs[0]!;
    const align: StepPart = {
      say: 'Turn the top until exactly two edges match the centers below them.',
      actions: turnTop(turns),
    };
    const alg = (say: Markup): StepPart => ({
      say,
      actions: algorithmActions('sune'),
      algorithm: 'sune',
    });
    if (!adjacent) {
      return {
        title: 'Two opposite edges match',
        focus: LAST_EDGES,
        look: 'The best you can do is match two edges that are across from each other.',
        parts: [
          align,
          {
            say: 'Turn the cube so that one matching edge faces you and the other is at the back.',
            actions: match.includes('F') ? [] : bringToFront(match[0]!),
          },
          alg('Do the sequence once. After that, two neighboring edges will match.'),
        ],
      };
    }
    // Hold the matching pair at the back and on the right.
    const first = turnsBetween(match[0]!, match[1]!) === 1 ? match[0]! : match[1]!;
    const t = turnsBetween(first, 'B');
    return {
      title: 'Two neighboring edges match',
      focus: LAST_EDGES,
      look: 'Two edges next to each other match their centers; the other two need to swap.',
      parts: [
        align,
        {
          say: 'Turn the cube so that the matching edges are at the back and on the right.',
          actions: t === 0 ? [] : [{ axis: 'y', turns: t }],
        },
        alg('This moves the edges around so that they come into the right order.'),
      ],
    };
  }

  // --- 7. Put the last corners in their places --------------------------------------

  private lastCornersStep(): LessonStep | undefined {
    const inPlace = LAST_CORNERS.filter(
      (c) => findPiece(this.state, c).slot === homeSlot(this.state, c),
    );
    if (inPlace.length === 4) return undefined;
    const alg = (say: Markup): StepPart => ({
      say,
      actions: algorithmActions('corner-cycle'),
      algorithm: 'corner-cycle',
    });
    if (inPlace.length === 0) {
      return {
        title: 'No corner is in its place',
        focus: LAST_CORNERS,
        look: 'A corner is in its place when its three colors are those of the three centers around it, even if it is twisted. Here none is.',
        parts: [
          alg(
            'Hold the cube any way you like and do the sequence once. Then one corner will be right.',
          ),
        ],
      };
    }
    const good = inPlace[0]!;
    return {
      title: `The ${this.name(good)} corner is in its place`,
      focus: [good],
      look: 'Exactly one corner has the same three colors as the centers around it. Twisted is fine.',
      parts: [
        {
          say: 'Turn the cube so that this corner is at the front right. It will stay there.',
          actions: this.slotToFrontRight(findPiece(this.state, good).slot),
        },
        alg(
          'The other three trade places. If they are not right yet, the same sequence follows once more.',
        ),
      ],
    };
  }

  // --- 8. Twist the last corners ----------------------------------------------------

  private twisting = false;

  private lastTwistStep(): LessonStep | undefined {
    if (isSolved(this.state)) return undefined;
    const last = this.c(LAST);
    const upright = (state: Facelets, slot: Slot) => state[stickerAt(slot, 'U')] === LAST;
    let turns = 0;
    while (turns < 4 && upright(applyActions(this.state, turnTop(turns)), 'UFR')) turns++;
    if (turns === 4) {
      let align = 0;
      while (!isSolved(applyActions(this.state, turnTop(align)))) align++;
      return {
        title: 'The final turn',
        focus: [],
        look: `Everything on top is ${last}. Only the top layer is still turned.`,
        parts: [{ say: 'Turn the top until all sides match. Solved!', actions: turnTop(align) }],
      };
    }
    let state = applyActions(this.state, turnTop(turns));
    const corner = [...'UFR'].map((f) => state[stickerAt('UFR', f as Face)]!);
    let rounds = 0;
    while (!upright(state, 'UFR')) {
      state = applyActions(state, algorithmActions('corner-twist'));
      rounds++;
    }
    const first = !this.twisting;
    this.twisting = true;
    return {
      title: first ? 'Twist the first corner' : 'Twist the next corner',
      focus: [corner],
      look: first
        ? `Find a top corner that does not show ${last} on top. From now on do not turn the whole cube any more: keep the same side in front until the end.`
        : `The lower layers look scrambled now. That is supposed to happen! Find the next corner without ${last} on top.`,
      parts: [
        {
          say: first
            ? 'Turn only the top to bring that corner to the front right.'
            : 'Turn only the top layer to bring it to the front right. Do not turn the whole cube.',
          actions: turnTop(turns),
        },
        {
          say: `Repeat the four moves until ${last} faces up: ${rounds} rounds for this corner. Always finish the round.`,
          actions: algorithmActions('corner-twist', rounds),
          algorithm: 'corner-twist',
          times: rounds,
        },
      ],
    };
  }
}

/** The side letter that says how many top turns bring this top corner to the front right. */
function cornerSpot(slot: Slot): Face {
  // UFR → UFL → UBL → UBR under clockwise turns of the top, like F → L → B → R.
  return ({ UFR: 'F', UFL: 'L', UBL: 'B', UBR: 'R' } as Record<Slot, Face>)[slot]!;
}

/** All moves of a lesson in order. */
export function lessonActions(lesson: Lesson): Action[] {
  return lesson.stages.flatMap((s) => s.steps.flatMap((t) => t.parts.flatMap((p) => p.actions)));
}
