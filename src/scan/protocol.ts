import type { FrameObservation } from './detect';
import type { ScanStatus } from './scanner';

/** To look.worker: one camera frame. The pixel buffer is transferred, not copied. */
export interface LookRequest {
  width: number;
  height: number;
  pixels: ArrayBuffer;
}

export interface LookResponse {
  frame: FrameObservation;
}

/** To think.worker: what was seen in a frame, or a request to forget everything. */
export type ThinkRequest = { type: 'add'; frame: FrameObservation } | { type: 'reset' };

export interface ThinkResponse {
  status: ScanStatus;
  /** Number of resets so far, so that answers from before a reset can be ignored. */
  round: number;
}
