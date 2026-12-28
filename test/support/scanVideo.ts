import { applyMoves, parseMoves, solvedFacelets, type Facelets } from '../../src/cube';
import { Scanner, type ScanResult } from '../../src/scan/scanner';
import type { SchemeName } from '../../src/scan/scheme';
import { makeRng, randomScramble } from './random';
import { CLEAN_LOOK, SyntheticCamera, casualTurning, type CameraLook } from './syntheticCamera';

/** Films a scrambled cube being turned by hand and runs the scanner over the video. */
export function scanVideo(
  scheme: SchemeName,
  seed: number,
  look: Partial<CameraLook>,
  frames = 60,
): { truth: Facelets; result: ScanResult | undefined; wrongScheme: boolean } {
  const truth = applyMoves(solvedFacelets(), parseMoves(randomScramble(makeRng(seed))));
  const camera = new SyntheticCamera(480, 270, truth, scheme, { ...CLEAN_LOOK, ...look }, seed);
  const poses = casualTurning({ frames, distance: 12, spread: 0.45, seed });
  const scanner = new Scanner();
  let wrongScheme = false;
  for (let i = 0; i < frames; i++) {
    scanner.look(camera.shoot([poses[i]!]));
    if (i % 4 !== 3) continue;
    const status = scanner.analyze();
    if (status.scheme && status.scheme !== scheme) wrongScheme = true;
    if (status.result) return { truth, result: status.result, wrongScheme };
  }
  return { truth, result: undefined, wrongScheme };
}
