import { describe, expect, it } from 'vitest';
import { applyMoves, parseMoves, solvedFacelets } from '../src/cube';
import { Scanner, type ScanStatus } from '../src/scan/scanner';
import { ObservedCube } from './support/observations';
import { makeRng, randomScramble } from './support/random';

function show(scanner: Scanner, cube: ObservedCube, views: string[]): ScanStatus {
  let status = scanner.analyze();
  for (const v of views) {
    scanner.add(cube.frame(v));
    status = scanner.analyze();
  }
  return status;
}

function scrambled(seed: number) {
  const rng = makeRng(seed);
  const truth = applyMoves(solvedFacelets(), parseMoves(randomScramble(rng)));
  return { truth, cube: ObservedCube.of(truth, 'japanese', rng) };
}

describe('Scanner', () => {
  it('asks for what is missing, and only finishes once everything was seen', () => {
    const { truth, cube } = scrambled(3);
    const scanner = new Scanner();
    expect(scanner.analyze().hint.kind).toBe('show-cube');

    let status = show(scanner, cube, ['UF', 'UF', 'FR', 'FR', 'RB', 'RB', 'UB']);
    expect(status.result).toBeUndefined();
    expect(status.hint).toEqual({ kind: 'show-sides', colors: ['blue', 'orange'] });

    status = show(scanner, cube, ['UL', 'UL', 'LD', 'LD', 'DB']);
    expect(status.result).toEqual({ facelets: truth, scheme: 'japanese' });
    expect(status.progress).toBe(1);
  });

  it('does not guess the scheme from a single side', () => {
    const { cube } = scrambled(4);
    expect(show(new Scanner(), cube, ['F', 'F', 'F']).scheme).toBeUndefined();
  });

  it('never finishes on a cube whose layers were turned halfway through', () => {
    const rng = makeRng(5);
    const before = applyMoves(solvedFacelets(), parseMoves(randomScramble(rng)));
    const after = applyMoves(before, parseMoves('R U'));
    const views = ['URF', 'UFL', 'DBL', 'DRB', 'DFR', 'ULB'];
    const scanner = new Scanner();
    show(scanner, ObservedCube.of(before, 'western', rng), views.slice(0, 3));
    const status = show(scanner, ObservedCube.of(after, 'western', rng), views.slice(3));
    const seen = status.result?.facelets.join('');
    expect([undefined, before.join(''), after.join('')]).toContain(seen);
  });

  it('remembers a side seen briefly at the start of a very long scan', () => {
    const { truth, cube } = scrambled(7);
    const scanner = new Scanner();
    show(scanner, cube, ['U', 'U', 'U']);
    for (let i = 0; i < 140; i++) {
      scanner.add(cube.frame(['F', 'R', 'FR', 'RB', 'B'][i % 5]!));
      if (i % 20 === 19) scanner.analyze();
    }
    const status = show(scanner, cube, ['BL', 'BL', 'LD', 'LD', 'DF']);
    expect(status.result?.facelets.join('')).toBe(truth.join(''));
  });

  it('starts from scratch after a reset', () => {
    const { cube } = scrambled(6);
    const scanner = new Scanner();
    show(scanner, cube, ['UF', 'FR']);
    scanner.reset();
    expect(scanner.analyze().progress).toBe(0);
    expect(scanner.analyze().stickers.every((s) => s === undefined)).toBe(true);
  });
});
