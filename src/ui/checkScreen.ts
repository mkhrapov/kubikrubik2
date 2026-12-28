import type { App, AppState, Unmount } from '../app';
import {
  FACES,
  isSolved,
  validateFacelets,
  type Face,
  type Facelets,
  type ValidationError,
} from '../cube';
import {
  COLOR_RGB,
  SCHEMES,
  SCHEME_LABEL,
  SCHEME_NAMES,
  rgbToCss,
  type ColorName,
  type SchemeName,
} from '../scan/scheme';
import { solver } from '../solver/solver';
import { CubeView } from '../viewer/cubeView';
import { button, clear, el } from './components';
import { netCell } from './cubeNet';
import { richText } from './richText';

type CheckState = Extract<AppState, { screen: 'check' }>;

/**
 * Shows the scanned cube and offers the ways to solve it. If something is wrong
 * or missing, the unfolded net can be painted by hand.
 */
export function mountCheckScreen(container: HTMLElement, app: App, initial: CheckState): Unmount {
  let state = initial;
  let view: CubeView | undefined;
  let disposed = false;
  render();

  function render(): void {
    view?.dispose();
    view = undefined;
    clear(container);
    if (state.editing) renderEditor();
    else renderResult(state.facelets as Facelets);
  }

  function update(change: Partial<CheckState>): void {
    state = { ...state, ...change };
    app.persist(state);
  }

  // --- the scanned cube ---------------------------------------------------------------

  function renderResult(facelets: Facelets): void {
    const colors = SCHEMES[state.scheme];
    const viewport = el('div', { class: 'viewport' });
    const status = el('p', { class: 'muted small', 'aria-live': 'polite' });
    const solved = isSolved(facelets);
    const quick = button('Just the shortest solution', () => void solveQuickly(), {});
    const learn = button(
      'Teach me, step by step',
      () => app.go({ screen: 'player', facelets, scheme: state.scheme, page: 0, move: 0 }),
      { primary: true },
    );

    async function solveQuickly(): Promise<void> {
      quick.disabled = true;
      status.textContent = 'Searching for a short solution. The first time takes a few seconds.';
      try {
        const shortcut = await solver.solve(facelets);
        if (disposed) return;
        app.go({ screen: 'player', facelets, scheme: state.scheme, shortcut, page: 0, move: 0 });
      } catch (e) {
        status.textContent = `That did not work: ${e instanceof Error ? e.message : String(e)}`;
        quick.disabled = false;
      }
    }

    container.append(
      el(
        'main',
        { class: 'split' },
        el(
          'div',
          { class: 'stage-3d' },
          viewport,
          el('div', { class: 'caption' }, 'Drag to look around'),
        ),
        el(
          'div',
          { class: 'side' },
          el(
            'div',
            { class: 'panel-body' },
            el('p', { class: 'eyebrow' }, `${SCHEME_LABEL[state.scheme]} color scheme`),
            el('h1', {}, solved ? 'It is already solved!' : 'Is this your cube?'),
            solved
              ? el('p', {}, 'Scramble it, then scan it again, and I will show you the way back.')
              : el(
                  'p',
                  {},
                  richText(
                    `Hold yours with {${colors.U}} on top and {${colors.F}} facing you, and compare.`,
                  ),
                ),
            button(
              'Something is wrong: fix colors',
              () => {
                update({ editing: true });
                render();
              },
              { class: 'btn-quiet' },
            ),
            solved
              ? null
              : el(
                  'p',
                  { class: 'muted' },
                  'The lesson solves it the way people do, layer by layer, in about 100 to 200 turns. The shortest solution takes about 20 turns, but only a computer can find it.',
                ),
            status,
          ),
          el(
            'footer',
            { class: 'controls is-stacked' },
            solved
              ? button('Scan again', () => app.go({ screen: 'scan' }), { primary: true })
              : learn,
            solved
              ? button('Read the method', () => app.go({ screen: 'sheet', scheme: state.scheme }))
              : quick,
          ),
        ),
      ),
    );
    view = new CubeView(viewport, facelets, faceColors(state.scheme));
    // Building the solver's tables takes seconds; with luck it is done before anyone asks.
    if (!solved) solver.initSolver().catch(() => {});
  }

  // --- painting the net ---------------------------------------------------------------

  function renderEditor(): void {
    let brush: Face = 'U';
    const palette = el('div', { class: 'palette', role: 'radiogroup', 'aria-label': 'Color' });
    const messages = el('div', { class: 'messages', 'aria-live': 'polite' });
    const done = button(
      'Done',
      () => {
        update({ editing: false });
        render();
      },
      { primary: true },
    );
    const net = el('div', { class: 'net' });
    const intro = richText(
      `Hold the cube with {${SCHEMES.western.U}} on top and {${SCHEMES.western.F}} facing you. The drawing is your cube, unfolded around the front. Pick a color, then tap the stickers that have it.`,
    );
    const schemes = el('div', {
      class: 'schemes',
      role: 'radiogroup',
      'aria-label': 'Color scheme',
    });
    container.append(
      el(
        'main',
        { class: 'editor' },
        el('h1', {}, 'Paint your cube'),
        el('p', {}, intro),
        schemes,
        net,
        palette,
        messages,
      ),
      el(
        'footer',
        { class: 'controls' },
        button('Scan instead', () => app.go({ screen: 'scan' })),
        done,
      ),
    );

    const paint = () => {
      const colors = SCHEMES[state.scheme];
      const css = faceColors(state.scheme);
      const facelets = state.facelets.map((f, i) => (i % 9 === 4 ? FACES[(i - 4) / 9]! : f));
      state = { ...state, facelets };
      const check = verdict(facelets, state.scheme);

      schemes.replaceChildren(
        ...SCHEME_NAMES.map((name) =>
          el(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(name === state.scheme),
              class: 'choice',
              onclick: () => {
                update({ scheme: name, facelets: recolor(state.facelets, state.scheme, name) });
                paint();
              },
            },
            SCHEME_LABEL[name],
          ),
        ),
        el('span', { class: 'muted small' }, richText(`{${colors.D}} is opposite {${colors.U}}`)),
      );
      palette.replaceChildren(
        ...FACES.map((f) =>
          el(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(f === brush),
              'aria-label': colors[f],
              class: 'brush',
              style: { background: css[f], color: DARK.has(colors[f]) ? '#fff' : '#111' },
              onclick: () => {
                brush = f;
                paint();
              },
            },
            String(9 - facelets.filter((x) => x === f).length),
          ),
        ),
      );
      net.replaceChildren(
        ...facelets.map((f, i) =>
          el('button', {
            type: 'button',
            class: ['sticker', check.flagged.has(i) && 'is-error'].filter(Boolean).join(' '),
            disabled: i % 9 === 4,
            'aria-label': `${colors[FACES[Math.floor(i / 9)]!]} side, sticker ${(i % 9) + 1}: ${f ? colors[f] : 'empty'}`,
            style: { ...netCell(i), background: f ? css[f] : '' },
            onclick: () => {
              const next = facelets.slice();
              next[i] = next[i] === brush ? null : brush;
              update({ facelets: next });
              paint();
            },
          }),
        ),
      );
      messages.replaceChildren(...check.messages.map((m) => el('p', {}, richText(m))));
      done.disabled = !check.ok;
    };
    paint();
  }

  return () => {
    disposed = true;
    view?.dispose();
  };
}

function faceColors(scheme: SchemeName): Record<Face, string> {
  return Object.fromEntries(
    FACES.map((f) => [f, rgbToCss(COLOR_RGB[SCHEMES[scheme][f]])]),
  ) as Record<Face, string>;
}

/** Switching the scheme keeps every painted color where it is; only its home face changes. */
function recolor(
  facelets: readonly (Face | null)[],
  from: SchemeName,
  to: SchemeName,
): (Face | null)[] {
  const faceOf = Object.fromEntries(FACES.map((f) => [SCHEMES[to][f], f])) as Record<string, Face>;
  return facelets.map((f) => (f ? faceOf[SCHEMES[from][f]]! : null));
}

/** Colors that need white text on top. */
const DARK: ReadonlySet<ColorName> = new Set(['blue', 'green', 'red']);

function verdict(
  facelets: readonly (Face | null)[],
  scheme: SchemeName,
): {
  ok: boolean;
  messages: string[];
  flagged: Set<number>;
} {
  const missing = facelets.filter((f) => f === null).length;
  if (missing > 0) {
    return {
      ok: false,
      messages: [`${missing} sticker${missing === 1 ? '' : 's'} to go.`],
      flagged: new Set(),
    };
  }
  const result = validateFacelets(facelets as Facelets);
  if (result.ok)
    return { ok: true, messages: ['All good: this cube can be solved.'], flagged: new Set() };
  return {
    ok: false,
    messages: problems(result.errors, facelets as Facelets, scheme),
    flagged: new Set(result.errors.flatMap((e) => e.facelets)),
  };
}

/** Says what is wrong in terms of what the person sees, most basic problem first. */
function problems(
  errors: readonly ValidationError[],
  facelets: Facelets,
  scheme: SchemeName,
): string[] {
  if (errors.some((e) => e.code === 'color-count')) {
    return FACES.flatMap((f) => {
      const count = facelets.filter((x) => x === f).length;
      if (count === 9) return [];
      return [
        `{${SCHEMES[scheme][f]}}: ${count} stickers, ${Math.abs(count - 9)} too ${count > 9 ? 'many' : 'few'}.`,
      ];
    });
  }
  const text: Partial<Record<ValidationError['code'], string>> = {
    'bad-corner': 'A marked corner has colors that never meet on one piece.',
    'bad-edge': 'A marked edge has colors that never meet on one piece.',
    'duplicate-corner': 'The marked corner is there twice.',
    'duplicate-edge': 'The marked edge is there twice.',
    twist:
      'One corner is twisted in a way that turning cannot undo. Compare the corners again. If they are right, the cube was once taken apart and put back together wrongly.',
    flip: 'One edge is flipped in a way that turning cannot undo. Compare the edges again. If they are right, the cube was once taken apart and put back together wrongly.',
    parity:
      'Two pieces have traded places in a way that turning cannot undo. Compare the colors again. If they are right, the cube was once taken apart and put back together wrongly.',
  };
  return [...new Set(errors.map((e) => text[e.code] ?? e.message))];
}
