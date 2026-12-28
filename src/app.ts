import type { Face, Facelets, Move } from './cube';
import type { SchemeName } from './scan/scheme';
import { mountCheckScreen } from './ui/checkScreen';
import { mountHomeScreen } from './ui/homeScreen';
import { mountPlayerScreen } from './ui/playerScreen';
import { mountScanScreen } from './ui/scanScreen';
import { mountSheetScreen } from './ui/sheetScreen';

/** Everything needed to show a screen again, e.g. after a reload. Must survive JSON. */
export type AppState =
  | { screen: 'home' }
  | { screen: 'scan' }
  | {
      screen: 'check';
      /** null where the color is not known yet. */
      facelets: (Face | null)[];
      scheme: SchemeName;
      /** A complete scan only needs a glance; otherwise the net opens for editing. */
      editing: boolean;
    }
  | {
      screen: 'player';
      facelets: Facelets;
      scheme: SchemeName;
      /** Present when playing the short computer solution instead of the lesson. */
      shortcut?: Move[];
      page: number;
      move: number;
    }
  | { screen: 'sheet'; scheme: SchemeName };

export type Unmount = () => void;

/**
 * Shows one screen at a time. The state lives in the browser history, so the
 * back button works and a reload (common on phones) does not lose the scan.
 */
export class App {
  private unmount: Unmount | undefined;

  constructor(private readonly root: HTMLElement) {
    window.addEventListener('popstate', (e) => this.show((e.state as AppState | null) ?? HOME));
  }

  /** Shows whatever was open before a reload, or the home screen. */
  resume(): void {
    this.show((history.state as AppState | null) ?? HOME);
  }

  go(state: AppState): void {
    try {
      history.pushState(state, '');
    } catch {
      /* no history available, e.g. in a sandboxed frame */
    }
    this.show(state);
  }

  /** Remembers a change made within the current screen, without rendering it again. */
  persist(state: AppState): void {
    try {
      history.replaceState(state, '');
    } catch {
      /* as above */
    }
  }

  back(): void {
    history.back();
  }

  private show(state: AppState): void {
    this.unmount?.();
    const container = document.createElement('div');
    container.className = `screen screen-${state.screen}`;
    this.root.replaceChildren(container);
    window.scrollTo(0, 0);
    this.unmount = this.mount(container, state);
  }

  private mount(container: HTMLElement, state: AppState): Unmount {
    switch (state.screen) {
      case 'home':
        return mountHomeScreen(container, this);
      case 'scan':
        return mountScanScreen(container, this);
      case 'check':
        return mountCheckScreen(container, this, state);
      case 'player':
        return mountPlayerScreen(container, this, state);
      case 'sheet':
        return mountSheetScreen(container, this, state);
    }
  }
}

const HOME: AppState = { screen: 'home' };
