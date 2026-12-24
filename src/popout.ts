/**
 * Turning Hover Editors into separate windows. A Hover Editor is part of the page, so it can't extend beyond the frame
 * of the Obsidian window; one of Obsidian's own popout windows can.
 *
 * Moving the view is public API (Workspace.moveLeafToPopout). PRIVATE API: `x`/`y` of its options, `electron` and
 * `electronWindow` of the window. Without them only the position, the size or the stacking order is less accurate.
 */
import { Workspace, WorkspaceLeaf, WorkspaceWindowInitData } from "obsidian";
import { captureScroll } from "./viewState";
import { Rect, toScreen } from "./utils/geometry";

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface ElectronWindow {
  id: number;
  getContentBounds(): Bounds;
  setBounds(bounds: Bounds): void;
  setParentWindow(parent: ElectronWindow): void;
}
type DesktopWindow = Window & {
  electronWindow?: ElectronWindow;
  electron?: {
    webFrame?: { getZoomFactor(): number };
    remote?: {
      screen?: { getAllDisplays(): { workArea: Bounds }[] };
      BrowserWindow?: { fromId(id: number): ElectronWindow | null };
    };
  };
};

const toRect = ({ x, y, width, height }: Bounds): Rect => ({ left: x, top: y, width, height });

function attempt<T>(get: () => T | undefined): T | undefined {
  try {
    return get();
  } catch (e) {
    console.debug("Hover Editor Enhanced:", e);
    return undefined;
  }
}

/** Position of the page of a window on the screen */
export function frameOnScreen(window: Window): Rect {
  const win = window as DesktopWindow;
  const bounds = attempt(() => win.electronWindow?.getContentBounds());
  if (bounds) return toRect(bounds);
  return { left: win.screenX, top: win.screenY, width: win.outerWidth, height: win.outerHeight };
}

export function pageToScreen(rect: Rect, window: Window): Rect {
  const zoom = attempt(() => (window as DesktopWindow).electron?.webFrame?.getZoomFactor()) ?? 1;
  return toScreen(rect, frameOnScreen(window), zoom);
}

export function displaysOnScreen(): Rect[] {
  const displays = attempt(() => (window as DesktopWindow).electron?.remote?.screen?.getAllDisplays());
  if (displays?.length) return displays.map(display => toRect(display.workArea));
  return [{ left: 0, top: 0, width: window.screen.availWidth, height: window.screen.availHeight }];
}

/** Move a leaf to a new window at `rect` (screen coordinates). Throws if that isn't possible. */
export function openInWindow(workspace: Workspace, leaf: WorkspaceLeaf, rect: Rect) {
  const source = leaf.containerEl.ownerDocument.defaultView;
  const { left: x, top: y, width, height } = rect;
  const restoreScroll = captureScroll(leaf);
  const data = { x, y, size: { width, height } } as WorkspaceWindowInitData;
  const container = workspace.moveLeafToPopout(leaf, data);
  if (!container?.win) throw new Error("no window was opened");
  leaf.containerEl.removeAttribute("style");
  restoreScroll();

  const { electronWindow } = container.win as DesktopWindow;
  // Obsidian doesn't make new windows smaller than 600x600
  attempt(() => electronWindow?.setBounds({ x, y, width, height }));
  // Stay above the main window like a Hover Editor does. Windows are closed together with their parent, which popouts
  // of Obsidian are only for the main window.
  if (source === window) {
    const { electronWindow: main, electron } = window as DesktopWindow;
    const all = electron?.remote?.BrowserWindow;
    attempt(() => {
      // Both have to be looked up here: objects that belong to different windows can't be passed to each other
      const parent = main && all?.fromId(main.id);
      if (parent && electronWindow) all?.fromId(electronWindow.id)?.setParentWindow(parent);
    });
  }
}
