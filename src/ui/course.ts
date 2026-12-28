import { applyActions, type Facelets, type Move } from '../cube';
import { SCHEMES, type SchemeName } from '../scan/scheme';
import { buildLesson, type LessonStep } from '../teach/lesson';
import { STAGE_IDS, stageInfo, type StageInfo } from '../teach/stages';

/** One screenful of the player; `start` is the cube when the page opens. */
export type Page = { start: Facelets } & (
  | { kind: 'basics' }
  | { kind: 'stage'; stage: StageInfo; steps: number }
  | { kind: 'step'; stage?: StageInfo; step: LessonStep; number: number; of: number }
  | { kind: 'done'; turns: number }
);

/** The layer-by-layer lesson for this cube as a sequence of pages. */
export function lessonPages(facelets: Facelets, scheme: SchemeName): Page[] {
  const colors = SCHEMES[scheme];
  const info = stageInfo(colors);
  const lesson = buildLesson(facelets, colors);
  const pages: Page[] = [{ kind: 'basics', start: lesson.start }];
  let state = lesson.start;
  let turns = 0;
  for (const { id, steps } of lesson.stages) {
    const stage = info[id];
    pages.push({ kind: 'stage', stage, steps: steps.length, start: state });
    steps.forEach((step, i) => {
      pages.push({ kind: 'step', stage, step, number: i + 1, of: steps.length, start: state });
      const actions = step.parts.flatMap((p) => p.actions);
      state = applyActions(state, actions);
      turns += actions.filter((a) => 'face' in a).length;
    });
  }
  pages.push({ kind: 'done', turns, start: state });
  return pages;
}

/** The short computer solution, played with the same controls. */
export function shortcutPages(facelets: Facelets, scheme: SchemeName, moves: Move[]): Page[] {
  const colors = SCHEMES[scheme];
  const step: LessonStep = {
    title: 'The short way',
    look: `Hold the cube with {${colors.U}} on top and {${colors.F}} facing you, and keep holding it that way.`,
    parts: [{ say: 'A computer search found these moves. Just follow them.', actions: moves }],
    focus: [],
  };
  return [
    { kind: 'step', step, number: 1, of: 1, start: facelets },
    { kind: 'done', turns: moves.length, start: applyActions(facelets, moves) },
  ];
}

export const stageNumber = (stage: StageInfo) => STAGE_IDS.indexOf(stage.id) + 1;
