/** Small seeded PRNG (mulberry32) so synthetic scans are reproducible. */
export type Rng = () => number;

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

export function randomScramble(rng: Rng, length = 25): string {
  const faces = 'URFDLB';
  const out: string[] = [];
  let last = '';
  while (out.length < length) {
    const f = faces[Math.floor(rng() * 6)]!;
    if (f === last) continue;
    last = f;
    out.push(f + pick(rng, ['', '2', "'"]));
  }
  return out.join(' ');
}
