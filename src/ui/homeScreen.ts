import type { App, Unmount } from '../app';
import { applyMoves, parseMoves, solvedFacelets } from '../cube';
import { SCHEMES } from '../scan/scheme';
import { button, el } from './components';
import { cubePicture } from './cubePicture';

export function mountHomeScreen(container: HTMLElement, app: App): Unmount {
  const scrambled = applyMoves(solvedFacelets(), parseMoves("R U2 F' L D B' R2 U F"));
  container.append(
    el(
      'main',
      { class: 'home' },
      cubePicture(scrambled, SCHEMES.western, { label: 'A scrambled cube' }),
      el('h1', {}, 'Learn to solve your cube'),
      el(
        'p',
        { class: 'lead' },
        'Turn your scrambled cube in front of the camera. I will read its colors, then show you how to solve it, one move at a time, and why each move works.',
      ),
      el(
        'div',
        { class: 'stack' },
        button('Scan my cube', () => app.go({ screen: 'scan' }), { primary: true }),
        button('Enter the colors by hand', () => app.go(emptyCheck())),
        button('Read the method', () => app.go({ screen: 'sheet', scheme: 'western' })),
      ),
      el(
        'p',
        { class: 'muted small' },
        'Works with American and Japanese cubes. The camera picture never leaves your device.',
      ),
    ),
  );
  return () => {};
}

function emptyCheck() {
  return {
    screen: 'check',
    facelets: Array.from({ length: 54 }, () => null),
    scheme: 'western',
    editing: true,
  } as const satisfies Parameters<App['go']>[0];
}
