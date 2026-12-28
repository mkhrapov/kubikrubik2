import type { App, Unmount } from '../app';
import { FACES, type Face } from '../cube';
import { CameraError, startCamera, type CameraSession } from '../scan/camera';
import type { FrameObservation } from '../scan/detect';
import { LiveScan } from '../scan/liveScan';
import type { ScanHint, ScanStatus } from '../scan/scanner';
import { COLOR_RGB, SCHEMES, SCHEME_LABEL, rgbToCss, type SchemeName } from '../scan/scheme';
import { button, clear, el } from './components';
import { netCell } from './cubeNet';
import { richText } from './richText';
import { keepScreenOn } from './wakeLock';

/** After this long without a result, entering the rest by hand is offered more visibly. */
const STUCK_MS = 40_000;
/** Lets the person see the completed picture before moving on. */
const DONE_PAUSE_MS = 900;
const MAX_RECORDED = 400;

declare global {
  interface Window {
    /** What was read from the frames of the last scan: to reproduce a scan that went wrong. */
    __lastScan?: FrameObservation[];
  }
}

/**
 * The camera screen. There is nothing to press: the person turns the cube
 * around in front of the camera until every side is known.
 */
export function mountScanScreen(container: HTMLElement, app: App): Unmount {
  const video = el('video', { class: 'preview', playsinline: true, muted: true });
  const overlay = el('canvas', { class: 'overlay' });
  const picture = el('div', { class: 'picture' }, video, overlay);
  const hint = el('p', { class: 'hint', 'aria-live': 'polite' }, 'Starting the camera…');
  const badge = el('p', { class: 'badge', hidden: true });
  const bar = el('div', { class: 'bar' }, el('i', {}));
  const cells = Array.from({ length: 54 }, (_, i) => el('i', { class: 'cell', style: netCell(i) }));
  const net = el('div', { class: 'mini-net', 'aria-hidden': 'true' }, ...cells);
  const message = el('div', { class: 'camera-message', hidden: true });
  const swap = button('Other camera', () => void swapCamera(), { class: 'btn-quiet' });
  swap.hidden = true;
  const byHand = button('Enter by hand', finishByHand, { class: 'btn-quiet' });
  container.append(
    el(
      'main',
      { class: 'camera' },
      picture,
      message,
      el('div', { class: 'hint-box' }, hint, badge),
    ),
    el(
      'footer',
      { class: 'scan-status' },
      net,
      el(
        'div',
        { class: 'scan-side' },
        bar,
        el(
          'div',
          { class: 'row' },
          button('Start over', restart, { class: 'btn-quiet' }),
          swap,
          byHand,
        ),
      ),
    ),
  );

  const recording: FrameObservation[] = (window.__lastScan = []);
  let session: CameraSession | undefined;
  let scan: LiveScan | undefined;
  let facing: 'environment' | 'user' = 'environment';
  let status: ScanStatus | undefined;
  let disposed = false;
  let finished = false;
  let stuckTimer = 0;
  void begin();

  async function begin(): Promise<void> {
    message.hidden = true;
    hint.textContent = 'Starting the camera…';
    try {
      const started = await startCamera(video, facing);
      if (disposed) {
        started.stop();
        return;
      }
      session = started;
    } catch (e) {
      if (!disposed) showCameraProblem(e);
      return;
    }
    // People expect a mirror unless the camera points away from them. The
    // frames that get analyzed are never mirrored.
    picture.classList.toggle('is-mirrored', session.facingMode !== 'environment');
    showHint({ kind: 'show-cube' });
    scan = new LiveScan(video, { onFrame, onStatus, onError: showProblem });
    startStuckTimer();
    void offerCameraSwap();
  }

  function halt(): void {
    scan?.stop();
    scan = undefined;
    session?.stop();
    session = undefined;
    clearTimeout(stuckTimer);
  }

  async function offerCameraSwap(): Promise<void> {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    swap.hidden = devices.filter((d) => d.kind === 'videoinput').length < 2;
  }

  async function swapCamera(): Promise<void> {
    facing = facing === 'environment' ? 'user' : 'environment';
    halt();
    clearPicture();
    await begin();
  }

  function startStuckTimer(): void {
    clearTimeout(stuckTimer);
    byHand.classList.remove('is-offered');
    byHand.textContent = 'Enter by hand';
    stuckTimer = window.setTimeout(() => {
      byHand.classList.add('is-offered');
      byHand.textContent = 'Finish by hand';
    }, STUCK_MS);
  }

  function restart(): void {
    scan?.restart();
    status = undefined;
    clearPicture();
    showHint({ kind: 'show-cube' });
    startStuckTimer();
  }

  function clearPicture(): void {
    cells.forEach((c) => (c.style.background = ''));
    setProgress(0);
    badge.hidden = true;
    overlay.getContext('2d')?.clearRect(0, 0, overlay.width, overlay.height);
  }

  function setProgress(value: number): void {
    (bar.firstElementChild as HTMLElement).style.width = `${Math.round(value * 100)}%`;
  }

  // --- what the scanner reports -------------------------------------------------------

  function onStatus(next: ScanStatus): void {
    if (finished) return;
    status = next;
    setProgress(next.progress);
    next.stickers.forEach((color, i) => {
      cells[i]!.style.background = color ? rgbToCss(COLOR_RGB[color]) : '';
    });
    badge.hidden = !next.scheme;
    if (next.scheme) badge.textContent = `${SCHEME_LABEL[next.scheme]} colors`;
    if (!next.result) {
      showHint(next.hint);
      return;
    }
    finished = true;
    const { facelets, scheme } = next.result;
    clearTimeout(stuckTimer);
    hint.textContent = 'Got it!';
    container.classList.add('is-finished');
    navigator.vibrate?.(80);
    window.setTimeout(() => {
      if (!disposed) app.go({ screen: 'check', facelets, scheme, editing: false });
    }, DONE_PAUSE_MS);
  }

  function showHint(h: ScanHint): void {
    hint.replaceChildren(el('span', {}, richText(hintText(h))));
  }

  /** Outlines the faces found in the latest frame and marks the colors as they were read. */
  function onFrame(frame: FrameObservation): void {
    if (frame.faces.length > 0) recording.push(frame);
    if (recording.length > MAX_RECORDED) recording.shift();
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const w = Math.round(overlay.clientWidth * ratio);
    const h = Math.round(overlay.clientHeight * ratio);
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w;
      overlay.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    // The preview is cropped to fill the screen, like CSS object-fit: cover.
    const scale = Math.max(w / frame.width, h / frame.height);
    const at = (p: { x: number; y: number }): [number, number] => [
      (p.x - frame.width / 2) * scale + w / 2,
      (p.y - frame.height / 2) * scale + h / 2,
    ];
    ctx.lineJoin = 'round';
    for (const face of frame.faces) {
      ctx.beginPath();
      for (const corner of face.corners) ctx.lineTo(...at(corner));
      ctx.closePath();
      ctx.lineWidth = 7 * ratio;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.stroke();
      ctx.lineWidth = 3 * ratio;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  }

  // --- when it does not work ----------------------------------------------------------

  function finishByHand(): void {
    const scheme: SchemeName = status?.scheme ?? 'western';
    const faceOf = Object.fromEntries(FACES.map((f) => [SCHEMES[scheme][f], f]));
    // Only keep a partial scan if it is known which cube it belongs to.
    const facelets = Array.from({ length: 54 }, (_, i): Face | null => {
      const color = status?.scheme ? status.stickers[i] : undefined;
      return color ? (faceOf[color] ?? null) : null;
    });
    app.go({ screen: 'check', facelets, scheme, editing: true });
  }

  function showCameraProblem(e: unknown): void {
    showProblem(e instanceof CameraError ? CAMERA_HELP[e.kind] : String(e));
  }

  function showProblem(text: string): void {
    halt();
    hint.textContent = '';
    clear(message);
    message.hidden = false;
    message.append(
      el('h1', {}, 'No camera picture'),
      el('p', {}, text),
      el(
        'div',
        { class: 'stack' },
        button('Try again', () => void begin(), { primary: true }),
        button('Enter the colors by hand', finishByHand),
      ),
    );
  }

  const letScreenSleep = keepScreenOn();
  return () => {
    disposed = true;
    letScreenSleep();
    halt();
  };
}

function hintText(hint: ScanHint): string {
  switch (hint.kind) {
    case 'show-cube':
      return 'Hold your cube up to the camera and turn it around.';
    case 'keep-turning':
      return 'Good. Keep turning it slowly, any way you like.';
    case 'show-sides': {
      const names = hint.colors.map((c) => `{${c}}`);
      return names.length === 1
        ? `Now show me the side with the ${names[0]} center.`
        : `Good. Now show me the ${names.slice(0, -1).join(', ')} and ${names.at(-1)} sides.`;
    }
    case 'show-corner':
      return 'Almost there. Tilt the cube so that I can see two or three sides at once.';
    case 'confusing':
      return 'This does not add up yet. Try more even light, and do not turn any layers. “Start over” helps if you did.';
  }
}

const CAMERA_HELP: Record<CameraError['kind'], string> = {
  insecure: 'Browsers only allow the camera on secure pages. Open this page with https://.',
  unsupported:
    'This browser cannot use the camera. Try a current version of Safari, Chrome or Firefox.',
  denied:
    'The camera is blocked for this page. Allow it in your browser’s settings, then try again.',
  unavailable: 'No camera was found, or another app is using it.',
  unknown: 'The camera could not be started.',
};
