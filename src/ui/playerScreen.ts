import type { App, AppState, Unmount } from '../app';
import {
  FACES,
  applyAction,
  applyActions,
  formatAction,
  isRotation,
  parseActions,
  type Action,
  type Face,
  type Facelets,
} from '../cube';
import { COLOR_RGB, SCHEMES, rgbToCss } from '../scan/scheme';
import { ALGORITHMS, describeAction, invertAction, type AlgorithmId } from '../teach/algorithms';
import type { StepPart } from '../teach/lesson';
import { CORNER_SLOTS, EDGE_SLOTS } from '../teach/pieces';
import { STAGE_IDS, type StageInfo } from '../teach/stages';
import { CubeView } from '../viewer/cubeView';
import { button, clear, el } from './components';
import { lessonPages, shortcutPages, stageNumber, type Page } from './course';
import { cubePicture } from './cubePicture';
import { plainText, richText } from './richText';
import { keepScreenOn } from './wakeLock';

type PlayerState = Extract<AppState, { screen: 'player' }>;
type StepPage = Extract<Page, { kind: 'step' }>;

const PLAY_PAUSE_MS = 350;

/** Walks through the lesson (or the short solution) page by page and move by move. */
export function mountPlayerScreen(container: HTMLElement, app: App, state: PlayerState): Unmount {
  const { facelets, scheme, shortcut } = state;
  const colors = SCHEMES[scheme];
  const pages = shortcut
    ? shortcutPages(facelets, scheme, shortcut)
    : lessonPages(facelets, scheme);
  let at = Math.min(state.page, pages.length - 1);
  let move = 0;
  let playing = false;
  let disposed = false;
  /** Identifies the current demonstration on the basics page; a new one ends the old. */
  let demo = 0;

  const viewport = el('div', { class: 'viewport' });
  const caption = el('div', { class: 'caption' });
  const progress = el('nav', { class: 'progress', 'aria-label': 'Stages' });
  const panel = el('div', { class: 'panel-body' });
  const footer = el('footer', { class: 'controls' });
  container.append(
    el(
      'header',
      { class: 'topbar' },
      progress,
      shortcut
        ? null
        : button('Cheat sheet', () => app.go({ screen: 'sheet', scheme }), { class: 'btn-quiet' }),
    ),
    el(
      'main',
      { class: 'split' },
      el('div', { class: 'stage-3d' }, viewport, caption),
      el('div', { class: 'side' }, panel, footer),
    ),
  );
  const faceColors = Object.fromEntries(
    FACES.map((f) => [f, rgbToCss(COLOR_RGB[colors[f]])]),
  ) as Record<Face, string>;
  const view = new CubeView(viewport, pages[at]!.start, faceColors);
  open(at, state.move);

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft') previous();
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);

  // --- moving through the pages ----------------------------------------------------

  function open(index: number, moveIndex = 0): void {
    stop();
    demo++;
    at = Math.max(0, Math.min(pages.length - 1, index));
    const page = pages[at]!;
    move = page.kind === 'step' ? Math.min(moveIndex, actionsOf(page).length) : 0;
    remember();
    view.showArrow(undefined);
    view.show(stateAt(page, move));
    view.setFocus(page.kind === 'step' ? page.step.focus : []);
    view.lookFrom('right');
    clear(panel);
    clear(footer);
    caption.replaceChildren();
    renderProgress();
    switch (page.kind) {
      case 'basics':
        renderBasics(page.start);
        break;
      case 'stage':
        renderStage(page.stage, page.steps);
        break;
      case 'step':
        renderStep(page);
        break;
      case 'done':
        renderDone(page.turns);
        break;
    }
    panel.scrollTop = 0;
    updateMove();
  }

  function next(): void {
    const page = pages[at]!;
    if (page.kind !== 'step' || move >= actionsOf(page).length) {
      if (at < pages.length - 1) open(at + 1);
      return;
    }
    const action = actionsOf(page)[move]!;
    move++;
    remember();
    view.showArrow(undefined);
    void view.animate(action, stateAt(page, move)).then(arrowForNext);
    updateMove();
  }

  function previous(): void {
    stop();
    const page = pages[at]!;
    if (page.kind === 'step' && move > 0) {
      move--;
      remember();
      view.showArrow(undefined);
      const undo = invertAction(actionsOf(page)[move]!);
      void view.animate(undo, stateAt(page, move), 350).then(arrowForNext);
      updateMove();
    } else if (at > 0) {
      const before = pages[at - 1]!;
      open(at - 1, before.kind === 'step' ? actionsOf(before).length : 0);
    }
  }

  function remember(): void {
    app.persist({ ...state, page: at, move });
  }

  /** Plays the current part of the step, or all of a part without explanation. */
  async function play(): Promise<void> {
    const page = pages[at]!;
    if (page.kind !== 'step') return;
    const end = partRanges(page).find((r) => move < r.end)?.end;
    if (end === undefined) return;
    playing = true;
    updateMove();
    while (playing && !disposed && move < end) {
      const action = actionsOf(page)[move]!;
      move++;
      remember();
      view.showArrow(undefined);
      updateMove();
      await view.animate(action, stateAt(page, move), 650);
      if (playing) await sleep(PLAY_PAUSE_MS);
    }
    playing = false;
    if (disposed || pages[at] !== page) return;
    updateMove();
    arrowForNext();
  }

  function stop(): void {
    playing = false;
  }

  function arrowForNext(): void {
    const page = pages[at]!;
    if (disposed || playing || page.kind !== 'step') return;
    view.showArrow(actionsOf(page)[move]);
  }

  // --- progress bar -----------------------------------------------------------------

  function renderProgress(): void {
    clear(progress);
    if (shortcut) {
      progress.append(el('strong', {}, 'The short way'));
      return;
    }
    const page = pages[at]!;
    const current =
      page.kind === 'basics'
        ? 0
        : page.kind === 'done'
          ? 9
          : page.stage
            ? stageNumber(page.stage)
            : 0;
    for (const [i, id] of STAGE_IDS.entries()) {
      const target = pages.findIndex((p) => p.kind === 'stage' && p.stage.id === id);
      const stage = (pages[target] as Extract<Page, { kind: 'stage' }>).stage;
      progress.append(
        el(
          'button',
          {
            type: 'button',
            class: ['dot', i + 1 < current && 'is-done', i + 1 === current && 'is-current']
              .filter(Boolean)
              .join(' '),
            title: stage.name,
            'aria-label': `Stage ${i + 1}: ${stage.name}`,
            'aria-current': i + 1 === current ? 'step' : undefined,
            onclick: () => open(target),
          },
          String(i + 1),
        ),
      );
    }
  }

  // --- pages ------------------------------------------------------------------------

  function renderBasics(start: Facelets): void {
    const say = el('p', { class: 'demo-text', 'aria-live': 'polite' }, 'Tap a move to see it.');
    const run = async (action: Action) => {
      const mine = ++demo;
      say.textContent = `${formatAction(action)} – ${describeAction(action)}`;
      view.setFocus([]);
      view.show(start);
      view.lookFrom(!isRotation(action) && action.face === 'L' ? 'left' : 'right');
      view.showArrow(action);
      await sleep(500);
      if (mine !== demo || disposed) return;
      await view.animate(action, applyAction(start, action), 900);
      await sleep(700);
      if (mine !== demo || disposed) return;
      view.showArrow(undefined);
      await view.animate(invertAction(action), start, 350);
    };
    const moves = (alg: string) =>
      el(
        'div',
        { class: 'move-buttons' },
        ...parseActions(alg).map((a) =>
          button(formatAction(a), () => void run(a), { class: 'btn-move' }),
        ),
      );
    const pieces = (label: string, focus: Face[][]) =>
      button(label, () => {
        demo++;
        view.showArrow(undefined);
        view.show(start);
        view.setFocus(focus);
      });
    const colorsOf = (slots: readonly string[]) => slots.map((s) => [...s] as Face[]);

    panel.append(
      el('h1', {}, 'Before you start'),
      section(
        'Hold it like this',
        richText(
          `{${colors.D}} on top, {${colors.F}} facing you, so {${colors.U}} is at the bottom. Compare your cube with the picture.`,
        ),
      ),
      section(
        'Three kinds of pieces',
        'The six centers never trade places, so a center tells you which color its side will get. Edges have two colors, corners have three. You are never solving stickers, always whole pieces.',
        el(
          'div',
          { class: 'row' },
          pieces('Show edges', colorsOf(EDGE_SLOTS)),
          pieces('Show corners', colorsOf(CORNER_SLOTS)),
          pieces('Show all', []),
        ),
      ),
      section(
        'Reading moves',
        'A letter means: turn that side a quarter clockwise, as if you were looking straight at it. An apostrophe means the other way around. A 2 means half a turn.',
        moves("R L U D F B R' U' F2"),
        'Small letters turn the whole cube in your hands:',
        moves("y y' y2"),
        say,
      ),
      scheme === 'japanese'
        ? section(
            'About your cube',
            richText(
              'Yours has the Japanese colors: {blue} is opposite {white}. Most guides you will find assume {yellow} there. Whenever they say yellow, think blue.',
            ),
          )
        : '',
    );
    footer.append(button('Start with stage 1', next, { primary: true }));
  }

  function renderStage(stage: StageInfo, steps: number): void {
    const first = pages.findIndex((p) => p.kind === 'step' && p.stage === stage);
    panel.append(
      el('p', { class: 'eyebrow' }, `Stage ${stageNumber(stage)} of ${STAGE_IDS.length}`),
      el('h1', {}, stage.name),
      el(
        'div',
        { class: 'goal' },
        cubePicture(stage.picture.stickers, colors, {
          from: stage.picture.from,
          label: `Goal: ${plainText(stage.goal)}`,
        }),
        el(
          'div',
          {},
          el('h2', {}, 'Goal'),
          el('p', {}, richText(stage.goal)),
          stage.picture.from === 'below'
            ? el('p', { class: 'muted small' }, 'Seen from below.')
            : null,
        ),
      ),
      section('The idea', richText(stage.idea)),
      ...(stage.tip ? [section('Remember', richText(stage.tip))] : []),
      ...stage.algorithms.map((id) => algorithmCard(id, false)),
      el(
        'p',
        { class: 'note' },
        steps === 0
          ? 'On your cube there is nothing left to do in this stage.'
          : `On your cube this takes ${steps} step${steps === 1 ? '' : 's'}.`,
      ),
    );
    footer.append(
      button('Back', previous, { class: 'btn-back' }),
      button(
        steps === 0 ? 'Next stage' : 'Show me on my cube',
        first < 0 ? next : () => open(first),
        {
          primary: true,
        },
      ),
    );
  }

  function renderStep(page: StepPage): void {
    const { stage, step } = page;
    const seen = new Set<AlgorithmId>();
    if (stage) {
      panel.append(
        el('p', { class: 'eyebrow' }, `${stage.name} · step ${page.number} of ${page.of}`),
      );
    }
    panel.append(
      el('h1', {}, richText(step.title)),
      el('p', { class: 'look' }, richText(step.look)),
      el('ol', { class: 'parts' }, ...step.parts.map((part, i) => partItem(page, part, i))),
      ...step.parts.flatMap(({ algorithm }) => {
        if (!algorithm || seen.has(algorithm)) return [];
        seen.add(algorithm);
        return [algorithmCard(algorithm, true)];
      }),
      el(
        'p',
        { class: 'lost muted small' },
        'Does your cube look different? Scan it again and we go on from there.',
        button('Scan again', () => app.go({ screen: 'scan' }), { class: 'btn-quiet' }),
      ),
    );
    footer.append(
      button('Back', previous, { class: 'btn-back' }),
      button('Play', () => (playing ? stopPlaying() : void play()), { class: 'btn-play' }),
      button('Next move', next, { primary: true, class: 'btn-next' }),
    );
  }

  function stopPlaying(): void {
    stop();
    updateMove();
  }

  /** A part of a step: what it is for, and its moves, grouped by repetition. */
  function partItem(page: StepPage, part: StepPart, index: number): HTMLElement {
    const offset = partRanges(page)[index]!.start;
    const perRound = part.actions.length / (part.times ?? 1);
    const rounds = Array.from({ length: part.times ?? 1 }, (_, r) =>
      el(
        'span',
        { class: 'round' },
        ...part.actions.slice(r * perRound, (r + 1) * perRound).map((action, k) =>
          el(
            'button',
            {
              type: 'button',
              class: 'move',
              'data-move': String(offset + r * perRound + k),
              title: describeAction(action),
              onclick: () => open(at, offset + r * perRound + k),
            },
            formatAction(action),
          ),
        ),
      ),
    );
    return el(
      'li',
      { 'data-part': String(index) },
      el('p', {}, richText(part.say)),
      el('div', { class: 'moves' }, ...rounds),
    );
  }

  function renderDone(turns: number): void {
    if (shortcut) {
      panel.append(
        el('h1', {}, 'Solved!'),
        el(
          'p',
          {},
          `That took ${turns} turns. Nobody finds these by hand, though. Scramble the cube again and let me show you how to do it yourself.`,
        ),
      );
      footer.append(button('Scan again', () => app.go({ screen: 'scan' }), { primary: true }));
      return;
    }
    panel.append(
      el('h1', {}, 'You solved it!'),
      el(
        'p',
        {},
        `It took ${turns} turns. These eight stages work for every scrambled cube, always in this order:`,
      ),
      el(
        'ol',
        { class: 'recap' },
        ...pages.flatMap((p) => (p.kind === 'stage' ? [el('li', {}, p.stage.name)] : [])),
      ),
      section(
        'How to make it stick',
        'Scramble the cube and do only stages 1 and 2 from memory until they feel easy. Then add one stage at a time. When you get stuck, scan the cube: I will pick up from wherever you are.',
      ),
    );
    footer.append(
      button('Cheat sheet', () => app.go({ screen: 'sheet', scheme })),
      button('Scan again', () => app.go({ screen: 'scan' }), { primary: true }),
    );
  }

  // --- keeping the page in step with the moves --------------------------------------

  function updateMove(): void {
    const page = pages[at]!;
    if (page.kind !== 'step') return;
    const actions = actionsOf(page);
    const ranges = partRanges(page);
    const done = move >= actions.length;
    const part = ranges.findIndex((r) => move < r.end);

    panel.querySelectorAll<HTMLElement>('[data-move]').forEach((node) => {
      const i = Number(node.dataset.move);
      node.classList.toggle('is-done', i < move);
      node.classList.toggle('is-current', i === move);
    });
    panel.querySelectorAll<HTMLElement>('[data-part]').forEach((node, i) => {
      node.classList.toggle('is-current', i === part);
      node.classList.toggle('is-done', part < 0 || i < part);
      if (i === part && move === ranges[i]!.start) node.scrollIntoView({ block: 'nearest' });
    });

    const action = actions[move];
    caption.replaceChildren(
      ...(action
        ? [
            el('strong', { class: 'move-label' }, formatAction(action)),
            el('span', { 'aria-live': 'polite' }, describeAction(action)),
          ]
        : [el('span', {}, 'Does your cube look the same? Then go on.')]),
    );
    if (part >= 0) view.lookFrom(sideFor(page.step.parts[part]!));

    const nextButton = footer.querySelector('.btn-next')!;
    const last = pages[at + 1]?.kind;
    nextButton.textContent = !done
      ? 'Next move'
      : last === 'step'
        ? 'Next step'
        : last === 'stage'
          ? 'Next stage'
          : 'Done';
    const playButton = footer.querySelector<HTMLButtonElement>('.btn-play')!;
    playButton.textContent = playing ? 'Pause' : 'Play';
    playButton.disabled = done && !playing;
    if (!playing && move === 0) arrowForNext();
  }

  const letScreenSleep = keepScreenOn();
  return () => {
    disposed = true;
    playing = false;
    letScreenSleep();
    window.removeEventListener('keydown', onKey);
    view.dispose();
  };
}

function actionsOf(page: StepPage): Action[] {
  return page.step.parts.flatMap((p) => p.actions);
}

function stateAt(page: Page, move: number): Facelets {
  return page.kind === 'step'
    ? applyActions(page.start, actionsOf(page).slice(0, move))
    : page.start;
}

function partRanges(page: StepPage): { start: number; end: number }[] {
  let end = 0;
  return page.step.parts.map((p) => {
    const start = end;
    end += p.actions.length;
    return { start, end };
  });
}

/** Sequences for the left hand are easier to follow with the left side in view. */
function sideFor(part: StepPart): 'left' | 'right' {
  const uses = (face: Face) => part.actions.some((a) => !isRotation(a) && a.face === face);
  return uses('L') && !uses('R') ? 'left' : 'right';
}

function section(title: string, ...body: (Node | string)[]): HTMLElement {
  return el(
    'section',
    {},
    el('h2', {}, title),
    ...body.map((b) =>
      typeof b === 'string' || b instanceof DocumentFragment ? el('p', {}, b) : b,
    ),
  );
}

/** What a sequence does and why it works; the reasoning folds away once it is familiar. */
export function algorithmCard(id: AlgorithmId, folded: boolean): HTMLElement {
  const a = ALGORITHMS[id];
  return el(
    'details',
    { class: 'algorithm', open: !folded },
    el(
      'summary',
      {},
      el('span', { class: 'algorithm-name' }, a.name),
      el('span', { class: 'moves-inline' }, a.moves),
    ),
    el('p', {}, a.effect),
    el('p', { class: 'muted' }, a.why),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
