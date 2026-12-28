/// <reference lib="webworker" />
import { observeFrame } from './detect';
import type { LookRequest, LookResponse } from './protocol';

/** Finds the cube's faces in each frame it is given. */
self.onmessage = (event: MessageEvent<LookRequest>) => {
  const { width, height, pixels } = event.data;
  const response: LookResponse = {
    frame: observeFrame({ width, height, data: new Uint8ClampedArray(pixels) }),
  };
  self.postMessage(response);
};
