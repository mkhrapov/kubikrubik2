import {
  CORNER_COLORS,
  CORNER_FACELETS,
  EDGE_COLORS,
  EDGE_FACELETS,
  FACES,
  type Facelets,
} from '../cube';

/** cost[i * 6 + k]: how badly sticker i fits the color of face k (index into FACES). */
export type StickerCosts = Float64Array;

export interface DecodedCube {
  facelets: Facelets;
  cost: number;
}

/** One physical piece in one slot: `variant` = cubie * orientations + orientation. */
interface Ban {
  kind: 'corner' | 'edge';
  slot: number;
  variant: number;
}

const faceNumber = Object.fromEntries(FACES.map((f, i) => [f, i])) as Record<string, number>;

const POPCOUNT = Uint8Array.from({ length: 1 << 12 }, (_, x) => {
  let n = 0;
  for (let v = x; v; v &= v - 1) n++;
  return n;
});

interface PieceKind {
  slots: number;
  orientations: number;
  /** For slot s and variant v, the (sticker, color) entries of the cost table it would show. */
  entries: Int32Array;
  /** Scratch tables for assign(), reused because it runs many times per second. */
  best: Float64Array;
  choice: Int8Array;
}

function pieceKind(
  positions: ReadonlyArray<readonly number[]>,
  colors: ReadonlyArray<readonly string[]>,
  orientations: number,
): PieceKind {
  const slots = positions.length;
  const entries = new Int32Array(slots * slots * orientations * orientations);
  let at = 0;
  for (const pos of positions) {
    for (const piece of colors) {
      for (let ori = 0; ori < orientations; ori++) {
        for (let k = 0; k < orientations; k++) {
          entries[at++] = pos[(ori + k) % orientations]! * 6 + faceNumber[piece[k]!]!;
        }
      }
    }
  }
  const size = (1 << slots) * 2 * orientations;
  return {
    slots,
    orientations,
    entries,
    best: new Float64Array(size),
    choice: new Int8Array(size),
  };
}

const CORNERS = pieceKind(CORNER_FACELETS, CORNER_COLORS, 3);
const EDGES = pieceKind(EDGE_FACELETS, EDGE_COLORS, 2);

/** Cost of every piece variant in every slot. */
function variantCosts(kind: PieceKind, cost: StickerCosts): Float64Array {
  const { slots, orientations: n, entries } = kind;
  const out = new Float64Array(slots * slots * n);
  for (let v = 0; v < out.length; v++) {
    let sum = 0;
    for (let k = 0; k < n; k++) sum += cost[entries[v * n + k]!]!;
    out[v] = sum;
  }
  return out;
}

interface Assignment {
  cost: number;
  variants: number[];
}

/**
 * Cheapest way to put each piece in exactly one slot with orientations adding
 * up to zero, for even and for odd permutations. Exact: a dynamic program over
 * the set of pieces used so far, the running orientation sum and the parity.
 */
function assign(kind: PieceKind, costs: Float64Array): [Assignment, Assignment] {
  const { slots, orientations: n, best, choice } = kind;
  const states = 2 * n;
  best.fill(Infinity);
  best[0] = 0;
  for (let mask = 0; mask < (1 << slots) - 1; mask++) {
    const slot = POPCOUNT[mask]!;
    for (let state = 0; state < states; state++) {
      const base = best[mask * states + state]!;
      if (base === Infinity) continue;
      const parity = state & 1;
      const twist = state >> 1;
      for (let piece = 0; piece < slots; piece++) {
        if (mask & (1 << piece)) continue;
        // Every larger piece already placed is one inversion.
        const p = parity ^ (POPCOUNT[mask >> (piece + 1)]! & 1);
        for (let ori = 0; ori < n; ori++) {
          const total = base + costs[(slot * slots + piece) * n + ori]!;
          const next = (mask | (1 << piece)) * states + ((twist + ori) % n) * 2 + p;
          if (total < best[next]!) {
            best[next] = total;
            choice[next] = piece * n + ori;
          }
        }
      }
    }
  }
  return [0, 1].map((parity) => {
    let mask = (1 << slots) - 1;
    let state = parity; // orientation sum 0
    const cost = best[mask * states + state]!;
    const variants = new Array<number>(slots);
    if (cost < Infinity) {
      for (let slot = slots - 1; slot >= 0; slot--) {
        const variant = choice[mask * states + state]!;
        const piece = Math.floor(variant / n);
        const ori = variant % n;
        variants[slot] = variant;
        mask &= ~(1 << piece);
        const twist = ((state >> 1) - ori + n) % n;
        state = twist * 2 + ((state & 1) ^ (POPCOUNT[mask >> (piece + 1)]! & 1));
      }
    }
    return { cost, variants };
  }) as [Assignment, Assignment];
}

function cheapest(corners: [Assignment, Assignment], edges: [Assignment, Assignment]): 0 | 1 {
  // Corner and edge permutations always have the same parity on a real cube.
  return corners[0].cost + edges[0].cost <= corners[1].cost + edges[1].cost ? 0 : 1;
}

/**
 * The most likely cube given soft color evidence, among all cubes that can
 * actually exist: every piece used once, no lone twist, flip or swap. A few
 * misread or hidden stickers are repaired because no legal cube matches them.
 */
export function decodeCube(cost: StickerCosts): DecodedCube {
  const corners = assign(CORNERS, variantCosts(CORNERS, cost));
  const edges = assign(EDGES, variantCosts(EDGES, cost));
  const p = cheapest(corners, edges);
  const facelets = FACES.flatMap((f) => Array.from({ length: 9 }, () => f)) as Facelets;
  paint(CORNERS, corners[p].variants, facelets);
  paint(EDGES, edges[p].variants, facelets);
  let centers = 0;
  for (let f = 0; f < 6; f++) centers += cost[(f * 9 + 4) * 6 + f]!;
  return { facelets, cost: corners[p].cost + edges[p].cost + centers };
}

function paint(kind: PieceKind, variants: number[], facelets: Facelets): void {
  const { slots, orientations: n, entries } = kind;
  variants.forEach((variant, slot) => {
    for (let k = 0; k < n; k++) {
      const e = entries[(slot * slots * n + variant) * n + k]!;
      facelets[Math.floor(e / 6)] = FACES[e % 6]!;
    }
  });
}

/**
 * How much worse the runner-up legal cube is than the best one. Any other cube
 * differs in at least one slot, so banning each slot's winner in turn and
 * solving again visits the runner-up.
 */
export function decodeMargin(cost: StickerCosts): number {
  const cornerCosts = variantCosts(CORNERS, cost);
  const edgeCosts = variantCosts(EDGES, cost);
  const corners = assign(CORNERS, cornerCosts);
  const edges = assign(EDGES, edgeCosts);
  const p = cheapest(corners, edges);
  const best = corners[p].cost + edges[p].cost;
  const other = corners[1 - p]!.cost + edges[1 - p]!.cost;
  let runnerUp = other;
  const ban = ({ kind, slot, variant }: Ban) => {
    const [table, k] = kind === 'corner' ? [cornerCosts, CORNERS] : [edgeCosts, EDGES];
    const at = slot * k.slots * k.orientations + variant;
    const saved = table[at]!;
    table[at] = Infinity;
    const again = assign(k, table);
    table[at] = saved;
    const rest = kind === 'corner' ? edges[p].cost : corners[p].cost;
    runnerUp = Math.min(runnerUp, again[p].cost + rest);
  };
  corners[p].variants.forEach((variant, slot) => ban({ kind: 'corner', slot, variant }));
  edges[p].variants.forEach((variant, slot) => ban({ kind: 'edge', slot, variant }));
  return runnerUp - best;
}

/**
 * Cheap lower bound on decodeCube(cost).cost: either every slot takes its
 * favorite piece or every piece takes its favorite slot, whichever costs more.
 */
export function decodeLowerBound(cost: StickerCosts): number {
  let sum = 0;
  for (const kind of [CORNERS, EDGES]) {
    const { slots, orientations: n } = kind;
    const costs = variantCosts(kind, cost);
    const bySlot = new Float64Array(slots).fill(Infinity);
    const byPiece = new Float64Array(slots).fill(Infinity);
    for (let slot = 0, v = 0; slot < slots; slot++) {
      for (let piece = 0; piece < slots; piece++) {
        for (let ori = 0; ori < n; ori++, v++) {
          const c = costs[v]!;
          if (c < bySlot[slot]!) bySlot[slot] = c;
          if (c < byPiece[piece]!) byPiece[piece] = c;
        }
      }
    }
    sum += Math.max(
      bySlot.reduce((s, c) => s + c, 0),
      byPiece.reduce((s, c) => s + c, 0),
    );
  }
  for (let f = 0; f < 6; f++) sum += cost[(f * 9 + 4) * 6 + f]!;
  return sum;
}
