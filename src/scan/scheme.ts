import type { Face } from '../cube';

export type ColorName = 'white' | 'yellow' | 'green' | 'blue' | 'red' | 'orange';
export type RGB = readonly [number, number, number];

export const COLOR_NAMES: readonly ColorName[] = [
  'white',
  'yellow',
  'green',
  'blue',
  'red',
  'orange',
];

/** Clean display colors, used everywhere the app draws a cube. */
export const COLOR_RGB: Record<ColorName, RGB> = {
  white: [245, 245, 245],
  yellow: [255, 213, 0],
  green: [0, 158, 96],
  blue: [0, 81, 186],
  red: [196, 30, 58],
  orange: [255, 120, 0],
};

export type SchemeName = 'western' | 'japanese';
export const SCHEME_NAMES: readonly SchemeName[] = ['western', 'japanese'];

export type Coloring = Record<Face, ColorName>;

/**
 * Both schemes with white on top and green in front. They differ only in where
 * blue and yellow go: Western has white opposite yellow and green opposite
 * blue; Japanese has white opposite blue and green opposite yellow.
 */
export const SCHEMES: Record<SchemeName, Coloring> = {
  western: { U: 'white', D: 'yellow', F: 'green', B: 'blue', R: 'red', L: 'orange' },
  japanese: { U: 'white', D: 'blue', F: 'green', B: 'yellow', R: 'red', L: 'orange' },
};

export const SCHEME_LABEL: Record<SchemeName, string> = {
  western: 'Western (American)',
  japanese: 'Japanese',
};

export function rgbToCss([r, g, b]: RGB): string {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}
