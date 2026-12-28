import type { FrameObservation } from './detect';
import type { LookRequest, LookResponse, ThinkRequest, ThinkResponse } from './protocol';
import type { ScanStatus } from './scanner';

/** Longer side of the frames that are analyzed; more pixels would only cost time. */
const FRAME_SIZE = 640;
/** Slow devices get smaller frames: seeing the cube more often is worth more than detail. */
const SMALL_FRAME_SIZE = 480;
const SLOW_MS = 110;

export interface LiveScanEvents {
  onFrame(frame: FrameObservation): void;
  onStatus(status: ScanStatus): void;
  onError(message: string): void;
}

/** Feeds frames of a playing video to the workers, as fast as they can take them. */
export class LiveScan {
  private readonly look = new Worker(new URL('./look.worker.ts', import.meta.url), {
    type: 'module',
  });
  private readonly think = new Worker(new URL('./think.worker.ts', import.meta.url), {
    type: 'module',
  });
  private readonly canvas = document.createElement('canvas');
  private readonly context = this.canvas.getContext('2d', { willReadFrequently: true })!;
  private busy = false;
  private round = 0;
  private running = true;
  private lastTime = -1;
  private frameSize = FRAME_SIZE;
  private sentAt = 0;
  /** Smoothed time it takes to analyze one frame. */
  private pace = 0;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly events: LiveScanEvents,
  ) {
    this.look.onmessage = (e: MessageEvent<LookResponse>) => {
      this.busy = false;
      if (!this.running) return;
      this.pace += (performance.now() - this.sentAt - this.pace) * 0.1;
      if (this.pace > SLOW_MS) this.frameSize = SMALL_FRAME_SIZE;
      events.onFrame(e.data.frame);
      if (e.data.frame.faces.length > 0) this.ask({ type: 'add', frame: e.data.frame });
    };
    this.think.onmessage = (e: MessageEvent<ThinkResponse>) => {
      if (this.running && e.data.round === this.round) events.onStatus(e.data.status);
    };
    const fail = (e: ErrorEvent) => events.onError(e.message || 'The scanner could not be loaded.');
    this.look.onerror = fail;
    this.think.onerror = fail;
    this.tick();
  }

  private ask(request: ThinkRequest): void {
    this.think.postMessage(request);
  }

  private tick = (): void => {
    if (!this.running) return;
    requestAnimationFrame(this.tick);
    const { video } = this;
    if (this.busy || video.readyState < 2 || video.currentTime === this.lastTime) return;
    this.lastTime = video.currentTime;
    const scale = Math.min(1, this.frameSize / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (width === 0 || height === 0) return;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.context.drawImage(video, 0, 0, width, height);
    const pixels = this.context.getImageData(0, 0, width, height).data.buffer as ArrayBuffer;
    const request: LookRequest = { width, height, pixels };
    this.busy = true;
    this.sentAt = performance.now();
    this.look.postMessage(request, [pixels]);
  };

  /** Forgets everything seen so far. */
  restart(): void {
    this.round++;
    this.ask({ type: 'reset' });
  }

  stop(): void {
    this.running = false;
    this.look.terminate();
    this.think.terminate();
  }
}
