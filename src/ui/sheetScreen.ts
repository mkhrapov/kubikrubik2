import type { App, AppState, Unmount } from '../app';
import { SCHEMES, SCHEME_LABEL, SCHEME_NAMES } from '../scan/scheme';
import { STAGE_IDS, stageInfo } from '../teach/stages';
import { button, el } from './components';
import { cubePicture } from './cubePicture';
import { algorithmCard } from './playerScreen';
import { plainText, richText } from './richText';

type SheetState = Extract<AppState, { screen: 'sheet' }>;

/** The whole method on one page, to print or to keep open while practicing. */
export function mountSheetScreen(container: HTMLElement, app: App, state: SheetState): Unmount {
  const colors = SCHEMES[state.scheme];
  const info = stageInfo(colors);
  container.append(
    el(
      'header',
      { class: 'topbar no-print' },
      button('Back', () => app.back(), { class: 'btn-quiet' }),
      el(
        'div',
        { class: 'schemes', role: 'radiogroup', 'aria-label': 'Color scheme' },
        ...SCHEME_NAMES.map((name) =>
          el(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(name === state.scheme),
              class: 'choice',
              onclick: () => {
                const next: AppState = { screen: 'sheet', scheme: name };
                app.persist(next);
                container.replaceChildren();
                mountSheetScreen(container, app, next);
              },
            },
            SCHEME_LABEL[name],
          ),
        ),
      ),
      button('Print', () => window.print(), { class: 'btn-quiet' }),
    ),
    el(
      'main',
      { class: 'sheet' },
      el('h1', {}, 'The cube in eight stages'),
      el(
        'p',
        { class: 'lead' },
        richText(
          `Hold {${colors.D}} on top and {${colors.U}} at the bottom, all the way through. [R L U D F B] turn that side a quarter clockwise, looking at it. [R'] goes the other way, [R2] is half a turn.`,
        ),
      ),
      ...STAGE_IDS.map((id, i) => {
        const s = info[id];
        return el(
          'article',
          { class: 'sheet-stage' },
          cubePicture(s.picture.stickers, colors, {
            from: s.picture.from,
            label: `Goal: ${plainText(s.goal)}`,
          }),
          el(
            'div',
            {},
            el('h2', {}, `${i + 1}. ${s.name}`),
            el(
              'p',
              {},
              richText(s.goal),
              s.picture.from === 'below'
                ? el('span', { class: 'muted' }, ' (Seen from below.)')
                : null,
            ),
            s.tip ? el('p', { class: 'muted' }, richText(s.tip)) : null,
            ...s.algorithms.map((a) => algorithmCard(a, true)),
          ),
        );
      }),
    ),
  );
  return () => {};
}
