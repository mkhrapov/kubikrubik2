import { FACE_NORMALS, FACES, cubiePositionOfSticker, type Face } from '../cube';
import { COLOR_RGB, rgbToCss, type Coloring } from '../scan/scheme';

const SVG = 'http://www.w3.org/2000/svg';
const COS30 = Math.sqrt(3) / 2;
const UNKNOWN = '#5a606b';

/**
 * A flat drawing of a cube seen across its front right edge, from above or
 * below. Light enough to show many at once, and it prints well.
 */
export function cubePicture(
  stickers: readonly (Face | undefined)[],
  colors: Coloring,
  opts: { from?: 'above' | 'below'; label: string },
): SVGSVGElement {
  const above = opts.from !== 'below';
  const project = ([x, y, z]: readonly number[]): [number, number] => [
    (x! - z!) * COS30,
    (above ? x! + z! : -(x! + z!)) / 2 - y!,
  ];
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '-2.7 -3.1 5.4 6.2');
  svg.setAttribute('class', 'cube-picture');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', opts.label);

  const visible: Face[] = [above ? 'U' : 'D', 'F', 'R'];
  for (const face of visible) {
    svg.append(polygon(faceCorners(face, [0, 0, 0], 1.53).map(project), '#111318'));
  }
  stickers.forEach((color, i) => {
    const face = FACES[Math.floor(i / 9)]!;
    if (!visible.includes(face)) return;
    const n = FACE_NORMALS[face];
    // The cubie position without its component along the normal: the sticker's place on the face.
    const at = cubiePositionOfSticker(i).map((v, k) => (n[k] === 0 ? v : 0));
    const points = faceCorners(face, at, 0.42).map(project);
    svg.append(polygon(points, color ? rgbToCss(COLOR_RGB[colors[color]]) : UNKNOWN));
  });
  return svg;
}

/** Corners of a square of half-width `half` around `at`, on the surface of the cube. */
function faceCorners(face: Face, at: readonly number[], half: number): number[][] {
  const n = FACE_NORMALS[face];
  const axis = n.findIndex((v) => v !== 0);
  const [a, b] = [0, 1, 2].filter((k) => k !== axis) as [number, number];
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => {
    const p = at.slice();
    p[axis] = n[axis]! * 1.5;
    p[a]! += u! * half;
    p[b]! += v! * half;
    return p;
  });
}

function polygon(points: readonly [number, number][], fill: string): SVGPolygonElement {
  const p = document.createElementNS(SVG, 'polygon');
  p.setAttribute('points', points.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' '));
  p.setAttribute('fill', fill);
  p.setAttribute('stroke', fill);
  p.setAttribute('stroke-width', '0.08');
  p.setAttribute('stroke-linejoin', 'round');
  return p;
}
