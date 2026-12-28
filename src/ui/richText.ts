import { COLOR_NAMES, COLOR_RGB, rgbToCss, type ColorName } from '../scan/scheme';
import type { Markup } from '../teach/lesson';
import { el } from './components';

/** Renders lesson texts: `{white}` becomes a swatch with its name, `[R U R']` a row of moves. */
export function richText(markup: Markup): DocumentFragment {
  const out = document.createDocumentFragment();
  for (const token of markup.split(/(\{\w+\}|\[[^\]]+\])/)) {
    const inner = token.slice(1, -1);
    if (token.startsWith('{') && (COLOR_NAMES as readonly string[]).includes(inner)) {
      out.append(colorName(inner as ColorName));
    } else if (token.startsWith('[')) {
      out.append(el('span', { class: 'moves-inline' }, inner));
    } else if (token) {
      out.append(token);
    }
  }
  return out;
}

export function colorName(color: ColorName): HTMLElement {
  return el('span', { class: 'color-name' }, swatch(color), color);
}

export function swatch(color: ColorName): HTMLElement {
  return el('i', { class: 'swatch', style: { background: rgbToCss(COLOR_RGB[color]) } });
}

/** The same text without markup, for labels and screen readers. */
export function plainText(markup: Markup): string {
  return markup.replace(/[{}[\]]/g, '');
}
