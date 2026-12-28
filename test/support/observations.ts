import { FACES, type Face, type Facelets } from '../../src/cube';
import type { FaceObservation, FrameObservation, SharedEdge } from '../../src/scan/detect';
import { ACROSS, NET_CELL } from '../../src/scan/geometry';
import { COLOR_RGB, SCHEMES, type RGB, type SchemeName } from '../../src/scan/scheme';
import { gaussian, type Rng } from './random';

/** What the detector would report for a cube, without rendering any pixels. */
export class ObservedCube {
  constructor(
    private readonly rng: Rng,
    /** Color of every sticker as the camera sees it. */
    private readonly rgb: readonly RGB[],
    /** How clearly each sticker is read, 0..1. */
    private readonly weight = 1,
  ) {}

  static of(facelets: Facelets, scheme: SchemeName, rng: Rng, weight = 1): ObservedCube {
    return new ObservedCube(
      rng,
      facelets.map((f) => COLOR_RGB[SCHEMES[scheme][f]]),
      weight,
    );
  }

  /** A frame showing these faces at once, each grid starting at a random corner. */
  frame(faces: string): FrameObservation {
    const shown = [...faces].map((f) => ({
      face: FACES.indexOf(f as Face),
      turns: Math.floor(this.rng() * 4),
    }));
    const edges: SharedEdge[] = [];
    shown.forEach((p, a) => {
      for (let sideA = 0; sideA < 4; sideA++) {
        const next = ACROSS[p.face]![(sideA + p.turns) % 4]!;
        const b = shown.findIndex((q) => q.face === next.face);
        if (b > a) edges.push({ a, sideA, b, sideB: (next.side - shown[b]!.turns + 4) % 4 });
      }
    });
    return {
      ...FRAME,
      faces: shown.map(({ face, turns }) => this.grid(NET_CELL[turns]!.map((c) => face * 9 + c))),
      edges,
    };
  }

  /** A grid that slipped by one row: two rows of one face and one of its neighbor. */
  slipped(face: Face, neighbor: Face): FrameObservation {
    const from = (f: Face, row: number) => [0, 1, 2].map((c) => FACES.indexOf(f) * 9 + row * 3 + c);
    return {
      ...FRAME,
      faces: [this.grid([...from(neighbor, 2), ...from(face, 0), ...from(face, 1)])],
      edges: [],
    };
  }

  private grid(stickers: readonly number[]): FaceObservation {
    const light = 0.75 + 0.4 * this.rng();
    return {
      corners: [
        { x: 0, y: 0 },
        { x: 90, y: 0 },
        { x: 90, y: 90 },
        { x: 0, y: 90 },
      ],
      cells: stickers.map((s) => ({
        rgb: this.rgb[s]!.map((v) =>
          Math.max(0, Math.min(255, v * light + 4 * gaussian(this.rng))),
        ) as unknown as RGB,
        weight: this.weight,
      })),
    };
  }
}

const FRAME = { width: 640, height: 360 };
