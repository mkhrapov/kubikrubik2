import { expect, it } from 'vitest';
import { scanVideo } from './support/scanVideo';

// One file per cube, so that these slow tests run side by side.
it('reads a Japanese cube turned casually under cold light', { timeout: 60_000 }, () => {
  const { truth, result, wrongScheme } = scanVideo('japanese', 2, {
    tint: [0.75, 0.95, 1.35],
    noise: 4,
    gloss: 0.3,
    fingers: true,
  });
  expect(result).toEqual({ facelets: truth, scheme: 'japanese' });
  expect(wrongScheme).toBe(false);
});
