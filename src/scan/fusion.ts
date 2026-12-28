import { FACES, type Facelets } from '../cube';
import { ColorModel, OUTLIER_COST, toReading, type WeightedReading } from './color';
import { decodeCube, decodeLowerBound, decodeMargin, type StickerCosts } from './decode';
import type { FrameObservation, SharedEdge } from './detect';
import { ACROSS, NET_CELL, type Placement } from './geometry';
import { COLOR_NAMES, SCHEMES, SCHEME_NAMES, type SchemeName } from './scheme';

/**
 * The faces of one frame, held together by the edges they share. Whatever way
 * the cube was being held, the group fits onto the net in at most 24 ways.
 */
export interface FaceGroup {
  /** 9 readings per face, in the face's own grid order. */
  readings: WeightedReading[][];
  /** options[p][f]: where face f of the group goes under hypothesis p. */
  options: Placement[][];
}

export function toFaceGroup(frame: FrameObservation): FaceGroup | undefined {
  if (frame.faces.length === 0) return undefined;
  const readings = frame.faces.map((f) =>
    f.cells.map((c) => ({ ...toReading(c.rgb), weight: c.weight })),
  );
  const options = placementsOf(frame.faces.length, frame.edges);
  if (options.length > 0) return { readings, options };
  // The edges contradict each other, so some grid is off: trust only the first face.
  return { readings: readings.slice(0, 1), options: placementsOf(1, []) };
}

function placementsOf(count: number, edges: readonly SharedEdge[]): Placement[][] {
  const out: Placement[][] = [];
  for (let start = 0; start < 24; start++) {
    const placed: (Placement | undefined)[] = new Array<undefined>(count).fill(undefined);
    placed[0] = { face: Math.floor(start / 4), turns: start % 4 };
    let ok = true;
    for (let pass = 0; pass < count && ok; pass++) {
      for (const e of edges) {
        for (const [from, sideFrom, to, sideTo] of [
          [e.a, e.sideA, e.b, e.sideB],
          [e.b, e.sideB, e.a, e.sideA],
        ] as const) {
          const p = placed[from];
          if (!p) continue;
          const next = ACROSS[p.face]![(sideFrom + p.turns) % 4]!;
          const want = { face: next.face, turns: (next.side - sideTo + 4) % 4 };
          const have = placed[to];
          if (!have) placed[to] = want;
          else if (have.face !== want.face || have.turns !== want.turns) ok = false;
        }
      }
    }
    if (ok && placed.every((p) => p)) out.push(placed as Placement[]);
  }
  return out;
}

export interface Fusion {
  scheme: SchemeName;
  /** How much better this scheme explains the footage than the other one. */
  schemeMargin: number;
  /** Most likely legal cube, as face letters with white on U and green on F. */
  facelets: Facelets;
  /** How much worse the next best explanation is; large means certain. */
  margin: number;
  /** Average misfit of the readings: near zero when everything makes sense. */
  misfit: number;
  /** Per sticker: amount of direct evidence, roughly a count of clear views. */
  evidence: number[];
  /** Per face (URFDLB): in how many frames it was read. */
  views: number[];
  /** Whether every face was seen together with a neighbor at least once. */
  connected: boolean;
  /** Per group: which faces it turned out to show, or undefined if it fits nowhere. */
  shows: (number[] | undefined)[];
}

/** Evidence from repeated views is correlated, so it saturates at this many views. */
const MAX_INDEPENDENT_VIEWS = 4;
/** A group is placed once its best position beats the runner-up by this much. */
const CLEAR_PLACEMENT = 5;
/** Groups of several faces settle for less: placing them wrongly leaves traces on every face. */
const FAIR_PLACEMENT = 2;
/**
 * A group belongs on the net only if it agrees with what is already there more
 * than it disagrees. Chiefly this keeps out grids that slipped by a row, taking
 * in one row of the neighboring face: those look perfectly fine by themselves.
 */
const MIN_AGREEMENT = 0;
/** What it costs a scheme if none of the groups find a place on its net. */
const LOST_GROUPS_COST = 60;

/** Net faces whose colors cameras confuse most: red (R) and orange (L), in both schemes. */
const LOOKALIKE_FACES = [FACES.indexOf('R'), FACES.indexOf('L')];
/** Beyond this the runner-up no longer matters, so the search for it can stop. */
const ENOUGH_MARGIN = 15;

/** Works out the cube and its color scheme from everything seen so far. */
export function fuse(groups: readonly FaceGroup[]): Fusion | undefined {
  if (groups.length === 0) return undefined;
  const model = adaptToLight(groups);
  const results = SCHEME_NAMES.map((scheme) => {
    // Sticker colors sharpen the placement and vice versa: go around twice.
    let r = new Registration(groups, scheme, model).run();
    r = new Registration(groups, scheme, r.refitted(model)).run();
    return r.result();
  });
  const [best, other] =
    results[0]!.score <= results[1]!.score
      ? [results[0]!, results[1]!]
      : [results[1]!, results[0]!];
  return { ...best.fusion, schemeMargin: other.score - best.score };
}

/**
 * Learns how the six colors look under the current light by clustering every
 * reading, whichever face it belongs to: all six are equally common on a cube.
 */
function adaptToLight(groups: readonly FaceGroup[]): ColorModel {
  const prior = ColorModel.prior();
  let model = prior;
  const faces = groups.flatMap((g) => g.readings);
  for (let iter = 0; iter < 8; iter++) {
    const soft = faces.flatMap((readings) => {
      const gain = model.faceGain(readings);
      return readings.map((reading) => ({
        reading,
        gain,
        share: memberships(model, reading, gain, reading.weight),
      }));
    });
    // Many frames of one face must not outvote the prior on the colors not seen yet.
    const perView = Math.min(1, 12 / faces.length);
    for (const s of soft) s.share = s.share.map((v) => v * perView);
    model = model.refit(soft, prior, 1.5);
  }
  return model;
}

function memberships(
  model: ColorModel,
  reading: WeightedReading,
  gain: number,
  scale: number,
): number[] {
  const like = COLOR_NAMES.map((_, k) => Math.exp(-model.cost(reading, k, gain)));
  const total = like.reduce((s, v) => s + v, Math.exp(-OUTLIER_COST));
  return like.map((v) => (scale * v) / total);
}

/** A legal cube, and the readings behind it. */
interface Decoded {
  facelets: Facelets;
  cost: number;
  costs: StickerCosts;
  /** Per sticker: the net position its readings had been collected at. */
  source: number[];
}

interface Ranked {
  g: number;
  /** Index of the best option, how well it fits, and its lead over the next best. */
  best: number;
  score: number;
  margin: number;
  /** Lead over the best option that puts the group on another face. */
  faceMargin: number;
}

/** One attempt at fitting all groups onto the net under a given color scheme. */
class Registration {
  private readonly colorOfFace: number[];
  /** Per group and cell: cost under each of the six colors, capped. */
  private readonly costs: Float64Array[];
  private readonly gains: number[][];
  /** Running evidence: summed cost of each color for each sticker, and total weight. */
  private evidence = new Float64Array(54 * 6);
  private weight = new Float64Array(54);
  private placed: (number | undefined)[];
  /** Faces whose rotation came from an arbitrary first sighting, not from a neighbor. */
  private readonly rotationUnknown = new Set<number>();
  private belief = new Float64Array(54 * 6);

  constructor(
    private readonly groups: readonly FaceGroup[],
    private readonly scheme: SchemeName,
    private readonly model: ColorModel,
  ) {
    this.colorOfFace = FACES.map((f) => COLOR_NAMES.indexOf(SCHEMES[scheme][f]));
    this.gains = groups.map((g) => g.readings.map((r) => model.faceGain(r)));
    this.costs = groups.map((g, gi) => {
      const out = new Float64Array(g.readings.length * 54);
      g.readings.forEach((face, f) =>
        face.forEach((r, cell) => {
          for (let k = 0; k < 6; k++) {
            out[(f * 9 + cell) * 6 + k] = Math.min(
              OUTLIER_COST,
              model.cost(r, k, this.gains[gi]![f]!),
            );
          }
        }),
      );
      return out;
    });
    this.placed = groups.map(() => undefined);
  }

  run(): this {
    this.updateBelief();
    // With everything on the net, let each group reconsider against the full picture.
    for (let pass = 0; pass < 3; pass++) {
      this.placeByConfidence();
      const before = this.placed.slice();
      this.placed.forEach((p, g) => {
        if (p === undefined) return;
        this.addEvidence(g, p, -1);
        this.updateBelief();
        const { best, margin, score } = this.rank(g);
        const next = score < MIN_AGREEMENT ? undefined : best !== p && margin > 2 ? best : p;
        this.placed[g] = next;
        if (next !== undefined) this.addEvidence(g, next, 1);
      });
      this.updateBelief();
      if (before.every((p, g) => p === this.placed[g])) break;
    }
    return this;
  }

  /** Repeatedly places the groups that are unambiguous, letting each round inform the next. */
  private placeByConfidence(): void {
    for (;;) {
      const open = this.groups
        .map((_, g) => g)
        .filter((g) => this.placed[g] === undefined)
        .map((g) => ({ g, ...this.rank(g) }))
        .filter((r) => r.score > MIN_AGREEMENT)
        .sort((a, b) => b.margin - a.margin);
      const chosen = this.choose(open);
      if (chosen.length === 0) return;
      for (const r of chosen) this.place(r.g, r.best);
      this.updateBelief();
    }
  }

  /** Picks the groups to place next from the candidates, given with the clearest first. */
  private choose(open: Ranked[]): Ranked[] {
    // Groups of several faces go first: they fix how faces are turned relative to each other.
    const joined = open.filter((r) => this.groups[r.g]!.readings.length > 1);
    const lone = open.filter((r) => this.groups[r.g]!.readings.length === 1);
    // One that settles the rotation of a face changes the picture for all others.
    const settling = joined.filter((r) =>
      this.placementOf(r.g, r.best).some((p) => this.rotationUnknown.has(p.face)),
    );
    const clear = joined.filter((r) => r.margin >= CLEAR_PLACEMENT && !settling.includes(r));
    if (clear.length > 0) return clear;
    if (settling[0] && settling[0].margin >= CLEAR_PLACEMENT) return [settling[0]];
    const clearLone = lone.filter((r) => r.margin >= CLEAR_PLACEMENT);
    if (clearLone.length > 0) return clearLone;
    if (joined[0] && joined[0].margin >= FAIR_PLACEMENT) return [joined[0]];

    // Which face it is may be clear even though its rotation is not: a lone
    // face never seen before fits all four ways equally well.
    const fresh = lone
      .filter((r) => !this.isKnown(this.placementOf(r.g, r.best)[0]!.face))
      .sort((a, b) => b.faceMargin - a.faceMargin)[0];
    const best = open[0];
    if (fresh && (fresh.faceMargin >= 1 || best!.margin < 0.7)) {
      this.rotationUnknown.add(this.placementOf(fresh.g, fresh.best)[0]!.face);
      return [fresh];
    }
    return best && best.margin >= 0.7 ? [best] : [];
  }

  private placementOf(g: number, p: number): Placement[] {
    return this.groups[g]!.options[p]!;
  }

  /** Whether any non-center sticker of the face has been read. */
  private isKnown(face: number): boolean {
    for (let c = 0; c < 9; c++) if (c !== 4 && this.weight[face * 9 + c]! > 0.3) return true;
    return false;
  }

  /** Best and second-best way to put a group on the net, given the current belief. */
  private rank(g: number): Omit<Ranked, 'g'> {
    const { options } = this.groups[g]!;
    const scores = options.map((_, p) => this.score(g, p));
    let best = 0;
    scores.forEach((s, p) => (best = s > scores[best]! ? p : best));
    let second = -Infinity;
    let otherFace = -Infinity;
    scores.forEach((s, p) => {
      if (p !== best) second = Math.max(second, s);
      if (options[p]![0]!.face !== options[best]![0]!.face) otherFace = Math.max(otherFace, s);
    });
    return {
      best,
      score: scores[best]!,
      margin: scores[best]! - second,
      faceMargin: scores[best]! - otherFace,
    };
  }

  /** How much likelier a group's readings are at a given place than on an unknown cube. */
  private score(g: number, p: number): number {
    return this.placementOf(g, p).reduce(
      (sum, { face, turns }, f) => sum + this.scoreFace(g, f, face, turns).score,
      0,
    );
  }

  /**
   * The share of one face in the score. If the net shows that face in an
   * arbitrary rotation, a group of several faces may turn it to fit: `twist` is
   * by how much.
   */
  private scoreFace(
    g: number,
    f: number,
    face: number,
    turns: number,
  ): { score: number; twist: number } {
    const flexible = this.groups[g]!.readings.length > 1 && this.rotationUnknown.has(face);
    let best = { score: this.compare(g, f, face, turns), twist: 0 };
    for (let twist = 1; flexible && twist < 4; twist++) {
      const score = this.compare(g, f, face, (turns - twist + 4) % 4);
      if (score > best.score) best = { score, twist };
    }
    return best;
  }

  private compare(g: number, f: number, face: number, turns: number): number {
    const costs = this.costs[g]!;
    const readings = this.groups[g]!.readings[f]!;
    const map = NET_CELL[turns]!;
    let sum = 0;
    for (let cell = 0; cell < 9; cell++) {
      const w = readings[cell]!.weight;
      if (w < 0.02) continue;
      const sticker = face * 9 + map[cell]!;
      let here = Math.exp(-OUTLIER_COST);
      let anywhere = here;
      for (let k = 0; k < 6; k++) {
        const like = Math.exp(-costs[(f * 9 + cell) * 6 + k]!);
        here += this.belief[sticker * 6 + k]! * like;
        anywhere += like / 6;
      }
      sum += w * Math.log(here / anywhere);
    }
    return sum;
  }

  private place(g: number, p: number): void {
    if (this.groups[g]!.readings.length > 1) {
      this.placementOf(g, p).forEach(({ face, turns }, f) => {
        if (!this.rotationUnknown.has(face)) return;
        this.twistFace(face, this.scoreFace(g, f, face, turns).twist);
        this.rotationUnknown.delete(face);
      });
    }
    this.placed[g] = p;
    this.addEvidence(g, p, 1);
  }

  /** Turns a face on the net; everything placed there so far are views of that face alone. */
  private twistFace(face: number, twist: number): void {
    if (twist === 0) return;
    this.placed.forEach((p, g) => {
      if (p === undefined) return;
      const at = this.placementOf(g, p)[0]!;
      if (at.face !== face) return;
      const next = this.groups[g]!.options.findIndex(
        ([o]) => o!.face === face && o!.turns === (at.turns + twist) % 4,
      );
      this.addEvidence(g, p, -1);
      this.addEvidence(g, next, 1);
      this.placed[g] = next;
    });
  }

  private addEvidence(g: number, p: number, sign: 1 | -1): void {
    const costs = this.costs[g]!;
    const { readings } = this.groups[g]!;
    this.placementOf(g, p).forEach(({ face, turns }, f) => {
      const map = NET_CELL[turns]!;
      for (let cell = 0; cell < 9; cell++) {
        const w = sign * readings[f]![cell]!.weight;
        const sticker = face * 9 + map[cell]!;
        this.weight[sticker]! += w;
        for (let k = 0; k < 6; k++) {
          this.evidence[sticker * 6 + k]! += w * costs[(f * 9 + cell) * 6 + k]!;
        }
      }
    });
  }

  /** Turns the evidence into color probabilities per sticker; centers are given by the scheme. */
  private updateBelief(): void {
    for (let s = 0; s < 54; s++) {
      if (s % 9 === 4) {
        for (let k = 0; k < 6; k++) {
          this.belief[s * 6 + k] = k === this.colorOfFace[(s - 4) / 9] ? 0.99 : 0.002;
        }
        continue;
      }
      const w = this.weight[s]!;
      const temper = effectiveWeight(w);
      let min = Infinity;
      for (let k = 0; k < 6; k++) min = Math.min(min, this.evidence[s * 6 + k]!);
      let total = 0;
      for (let k = 0; k < 6; k++) {
        const v = Math.exp((min - this.evidence[s * 6 + k]!) * temper) + 0.004;
        this.belief[s * 6 + k] = v;
        total += v;
      }
      for (let k = 0; k < 6; k++) this.belief[s * 6 + k]! /= total;
    }
  }

  /** Color model re-estimated from the legal cube this registration implies. */
  refitted(anchor: ColorModel): ColorModel {
    const { facelets } = this.decode(8);
    const readings: { reading: WeightedReading; gain: number; share: number[] }[] = [];
    this.placed.forEach((p, g) => {
      if (p === undefined) return;
      const group = this.groups[g]!;
      this.placementOf(g, p).forEach(({ face, turns }, f) =>
        group.readings[f]!.forEach((reading, cell) => {
          const sticker = face * 9 + NET_CELL[turns]![cell]!;
          const color = this.colorOfFace[FACES.indexOf(facelets[sticker]!)]!;
          const gain = this.gains[g]![f]!;
          // Fingers and glare fit their supposed color badly: leave them out.
          const fits = this.costs[g]![(f * 9 + cell) * 6 + color]! < OUTLIER_COST * 0.7;
          const share = COLOR_NAMES.map((_, k) =>
            fits && k === color ? reading.weight / Math.max(1, this.weight[sticker]!) : 0,
          );
          readings.push({ reading, gain, share });
        }),
      );
    });
    return this.model.refit(readings, anchor, 1);
  }

  /** Cost of each sticker having each face's color, with repeated views saturating. */
  private stickerCosts(): StickerCosts {
    const out = new Float64Array(54 * 6);
    for (let s = 0; s < 54; s++) {
      const scale = effectiveWeight(this.weight[s]!);
      for (let f = 0; f < 6; f++) {
        out[s * 6 + f] = this.evidence[s * 6 + this.colorOfFace[f]!]! * scale;
      }
    }
    return out;
  }

  /**
   * The best legal cube. Faces that were only ever seen on their own may be
   * turned any way, and red and orange ones may be mistaken for each other, so
   * all combinations are tried: usually exactly one forms a cube that can exist.
   */
  private decode(limit: number): Decoded & { runnerUp: number } {
    const base = this.stickerCosts();
    const free = [...this.rotationUnknown];
    const swaps = LOOKALIKE_FACES.every((f) => this.rotationUnknown.has(f)) ? 2 : 1;
    const variants: (Pick<Decoded, 'costs' | 'source'> & { bound: number })[] = [];
    for (let code = 0; code < swaps * 4 ** free.length; code++) {
      const costs = base.slice();
      const source = Array.from({ length: 54 }, (_, s) => s);
      const swapped = code >= 4 ** free.length;
      free.forEach((face, i) => {
        const map = NET_CELL[Math.floor(code / 4 ** i) % 4]!;
        const k = LOOKALIKE_FACES.indexOf(face);
        const readAs = swapped && k >= 0 ? LOOKALIKE_FACES[1 - k]! : face;
        for (let cell = 0; cell < 9; cell++) {
          const from = readAs * 9 + cell;
          const to = face * 9 + map[cell]!;
          source[to] = from;
          costs.set(base.subarray(from * 6, from * 6 + 6), to * 6);
        }
      });
      variants.push({ costs, source, bound: decodeLowerBound(costs) });
    }
    variants.sort((a, b) => a.bound - b.bound);
    let best: Decoded | undefined;
    let runnerUp = Infinity;
    for (const [i, { bound, costs, source }] of variants.entries()) {
      if (best && (bound >= Math.min(runnerUp, best.cost + ENOUGH_MARGIN) || i >= limit)) break;
      const cube = { ...decodeCube(costs), costs, source };
      if (!best) {
        best = cube;
        continue;
      }
      // Symmetric faces reach the same cube through several rotations: not a rival.
      if (cube.facelets.join() === best.facelets.join()) continue;
      runnerUp = Math.min(runnerUp, Math.max(cube.cost, best.cost));
      if (cube.cost < best.cost) best = cube;
    }
    return { ...best!, runnerUp };
  }

  result(): { score: number; fusion: Omit<Fusion, 'schemeMargin'> } {
    const { facelets, cost, costs, source, runnerUp } = this.decode(60);
    // Where the decoder had to turn or swap a face, its evidence goes along.
    const evidence = source.map((s) => this.weight[s]!);
    const seen = Array.from({ length: 6 }, () => 0);
    this.placed.forEach((p, g) => {
      if (p !== undefined) for (const { face } of this.placementOf(g, p)) seen[face]!++;
    });
    let fitted = 0;
    let total = 0;
    evidence.forEach((w, s) => {
      fitted += costs[s * 6 + FACES.indexOf(facelets[s]!)]!;
      total += w * effectiveWeight(w);
    });
    const lost = this.placed.filter((p) => p === undefined).length / this.groups.length;
    return {
      score: cost + lost * LOST_GROUPS_COST,
      fusion: {
        scheme: this.scheme,
        facelets,
        margin: Math.min(decodeMargin(costs), runnerUp - cost),
        misfit: fitted / Math.max(1, total),
        evidence,
        views: FACES.map((_, f) => seen[Math.floor(source[f * 9]! / 9)]!),
        connected: this.rotationUnknown.size === 0,
        shows: this.placed.map((p, g) =>
          p === undefined ? undefined : this.placementOf(g, p).map(({ face }) => face),
        ),
      },
    };
  }
}

/** Factor turning a summed cost over `w` views into that of at most a few independent ones. */
function effectiveWeight(w: number): number {
  return w > 0 ? 1 / (1 + w / MAX_INDEPENDENT_VIEWS) : 0;
}
