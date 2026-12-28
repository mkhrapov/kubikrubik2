/// <reference lib="webworker" />
import type { ThinkRequest, ThinkResponse } from './protocol';
import { Scanner } from './scanner';

/**
 * Pieces the cube together from what look.worker saw. Lives in its own worker
 * so that this slower work never holds up the live picture.
 */
const PAUSE_MS = 150;

const scanner = new Scanner();
let round = 0;
let scheduled = false;

self.onmessage = (event: MessageEvent<ThinkRequest>) => {
  if (event.data.type === 'reset') {
    scanner.reset();
    round++;
    return;
  }
  scanner.add(event.data.frame);
  if (scheduled) return;
  scheduled = true;
  // Leaves time for frames that arrived meanwhile to be added first.
  setTimeout(() => {
    scheduled = false;
    const response: ThinkResponse = { status: scanner.analyze(), round };
    self.postMessage(response);
  }, PAUSE_MS);
};
