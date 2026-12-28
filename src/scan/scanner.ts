import { FACES, type Facelets } from '../cube';
import { observeFrame, type FrameObservation } from './detect';
import { fuse, toFaceGroup, type FaceGroup, type Fusion } from './fusion';
import type { FrameImage } from './image';
import { SCHEMES, type ColorName, type SchemeName } from './scheme';

/** What to tell the person holding the cube. */
export type ScanHint =
  | { kind: 'show-cube' }
  | { kind: 'keep-turning' }
  /** Sides of these colors have not been seen (well) yet. */
  | { kind: 'show-sides'; colors: ColorName[] }
  /** Every side was seen, but only ever head-on: how they connect is unclear. */
  | { kind: 'show-corner' }
  /** The readings contradict each other, e.g. because a layer was turned meanwhile. */
  | { kind: 'confusing' };

export interface ScanResult {
  facelets: Facelets;
  scheme: SchemeName;
}

export interface ScanStatus {
  /** 0..1, for a progress display. */
  progress: number;
  hint: ScanHint;
  /** Known only once the evidence is clear. */
  scheme?: SchemeName;
  /** Current best guess per sticker, undefined where nothing reliable was read. */
  stickers: (ColorName | undefined)[];
  /** Set once the whole cube is certain. */
  result?: ScanResult;
}

/** The runner-up explanation has to be this much worse before the cube counts as known. */
const SURE_MARGIN = 12;
const SURE_SCHEME_MARGIN = 20;
const MAX_MISFIT = 2.6;
/** Consecutive analyses that must agree. */
const SURE_REPEATS = 2;
/** Views of a side before it counts as seen. */
const MIN_VIEWS = 2;
/** Enough for certainty; more would only slow the analysis down. */
const MAX_VIEWS = 110;

interface View {
  group: FaceGroup;
  /** Which sides it showed according to the last analysis: 'new' before, 'nothing' if it fits nowhere. */
  shows: string;
}

/**
 * Watches frames of a cube being turned by hand and works out its state.
 * `look` is called for every frame; `analyze` is heavier and only needs to run
 * a few times per second.
 */
export class Scanner {
  private views: View[] = [];
  private agreed = 0;
  private last: string | undefined;
  private dirty = false;
  private status: ScanStatus = EMPTY_STATUS;

  look(image: FrameImage): FrameObservation {
    const frame = observeFrame(image);
    this.add(frame);
    return frame;
  }

  add(frame: FrameObservation): void {
    const group = toFaceGroup(frame);
    if (!group) return;
    this.views.push({ group, shows: 'new' });
    this.dirty = true;
    if (this.views.length > MAX_VIEWS) this.forgetOne();
  }

  /**
   * Makes room without losing sight of any side: views that fit nowhere go
   * first, then the oldest view of whatever has been seen most.
   */
  private forgetOne(): void {
    const counts = new Map<string, number>();
    for (const { shows } of this.views) counts.set(shows, (counts.get(shows) ?? 0) + 1);
    counts.delete('new');
    const most = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), ['new', 0])[0];
    const drop = counts.has('nothing') ? 'nothing' : most;
    this.views.splice(
      this.views.findIndex((v) => v.shows === drop),
      1,
    );
  }

  analyze(): ScanStatus {
    if (!this.dirty) return this.status;
    this.dirty = false;
    const fusion = fuse(this.views.map((v) => v.group));
    if (!fusion) return this.status;
    fusion.shows.forEach((faces, i) => {
      this.views[i]!.shows = faces ? faces.slice().sort().join() : 'nothing';
    });
    this.status = this.judge(fusion);
    return this.status;
  }

  private judge(f: Fusion): ScanStatus {
    const colors = SCHEMES[f.scheme];
    const unseen = FACES.filter((_, i) => f.views[i]! < MIN_VIEWS);
    const sure =
      unseen.length === 0 &&
      f.margin >= SURE_MARGIN &&
      f.misfit <= MAX_MISFIT &&
      // A solved cube looks the same under both schemes until two sides are seen together.
      f.schemeMargin >= SURE_SCHEME_MARGIN;
    const id = f.scheme + f.facelets.join('');
    this.agreed = sure ? (id === this.last ? this.agreed + 1 : 1) : 0;
    this.last = id;

    const seenShare = f.evidence.filter((w) => w >= 0.8).length / 54;
    const certainty = Math.min(1, f.margin / SURE_MARGIN);
    const done = this.agreed >= SURE_REPEATS;
    // Sides that were never seen together only hint at the scheme until the cube is complete.
    const schemeClear =
      f.schemeMargin >= SURE_SCHEME_MARGIN &&
      f.misfit <= MAX_MISFIT &&
      (f.connected || f.margin >= SURE_MARGIN);

    let hint: ScanHint = { kind: 'keep-turning' };
    if (!sure) {
      if (this.views.length >= 40 && f.misfit > MAX_MISFIT * 1.3) hint = { kind: 'confusing' };
      else if (unseen.length > 0 && unseen.length <= 3) {
        hint = { kind: 'show-sides', colors: unseen.map((x) => colors[x]) };
      } else if (unseen.length === 0 && (!f.connected || f.schemeMargin < SURE_SCHEME_MARGIN)) {
        hint = { kind: 'show-corner' };
      }
    }
    return {
      progress: done ? 1 : Math.min(0.97, 0.8 * seenShare + 0.2 * certainty * seenShare),
      hint,
      scheme: schemeClear ? f.scheme : undefined,
      stickers: f.facelets.map((x, i) => (f.evidence[i]! >= 0.5 ? colors[x] : undefined)),
      result: done ? { facelets: f.facelets, scheme: f.scheme } : undefined,
    };
  }

  reset(): void {
    this.views = [];
    this.agreed = 0;
    this.last = undefined;
    this.dirty = false;
    this.status = EMPTY_STATUS;
  }
}

const EMPTY_STATUS: ScanStatus = {
  progress: 0,
  hint: { kind: 'show-cube' },
  stickers: Array.from({ length: 54 }, () => undefined),
};
