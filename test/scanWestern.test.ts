import { expect, it } from 'vitest';
import { scanVideo } from './support/scanVideo';

// One file per cube, so that these slow tests run side by side.
it('reads a Western cube turned casually under warm light', { timeout: 60_000 }, () => {
  const { truth, result, wrongScheme } = scanVideo('western', 1, {
    tint: [1.35, 0.95, 0.5],
    noise: 4,
    gloss: 0.3,
    fingers: true,
  });
  expect(result).toEqual({ facelets: truth, scheme: 'western' });
  expect(wrongScheme).toBe(false);
});
