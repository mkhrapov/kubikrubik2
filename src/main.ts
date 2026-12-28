import { App } from './app';
import { applyMoves, parseMoves, solvedFacelets } from './cube';
import type { SchemeName } from './scan/scheme';

const root = document.getElementById('app');
if (!root) throw new Error('#app not found');
const app = new App(root);

// Dev shortcut: rubik_cube.html?scramble=R%20U%20F' skips the camera, with
// &scheme=japanese for a Japanese cube.
const params = new URLSearchParams(import.meta.env.DEV ? location.search : '');
const scramble = params.get('scramble');
if (scramble !== null && history.state === null) {
  const scheme: SchemeName = params.get('scheme') === 'japanese' ? 'japanese' : 'western';
  const facelets = applyMoves(solvedFacelets(), parseMoves(scramble));
  app.go({ screen: 'check', facelets, scheme, editing: false });
} else {
  app.resume();
}
