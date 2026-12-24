/**
 * Coexistence with 2Hop Links Enhanced (https://github.com/cozy51/obsidian-2hop-links-enhanced).
 *
 * It shows the related notes at the bottom or top of a note, but only in one place, which follows the active view. A
 * Hover Editor becomes the active view when it opens, so that the related notes vanished from the note below it, together
 * with the link that was hovered if it was one of them. Therefore they stay where they are while a Hover Editor is active.
 * If its side pane is used instead, nothing disappears, and nothing is changed.
 *
 * Relies on these members of the plugin; without them it is left alone.
 */
import { around } from "monkey-around";
import type { App, ItemView, TFile, WorkspaceLeaf } from "obsidian";

type FileItemView = ItemView & { file?: TFile | null };

interface TwohopPlugin {
  settings?: { position?: string };
  /** The leaf that the related notes belong to */
  source?: WorkspaceLeaf;
  /** Switch to another file */
  select(file: TFile | null): void;
  /** The view that the related notes are shown in */
  fileView(): FileItemView | null;
}

const patched = new WeakSet<TwohopPlugin>();

/** Safe to be called often: 2Hop Links Enhanced can be enabled or reloaded at any time */
export function patchTwohop(
  app: App,
  isHoverLeaf: (leaf: WorkspaceLeaf | null) => boolean,
  register: (uninstall: () => void) => void,
) {
  const twohop = app.plugins.plugins["2hop-links-enhanced"] as unknown as TwohopPlugin | undefined;
  if (!twohop || patched.has(twohop)) return;
  if (typeof twohop.select !== "function" || typeof twohop.fileView !== "function") return;
  patched.add(twohop);

  /** The view of the note below, if the related notes have to stay there */
  const viewToKeep = (): FileItemView | undefined => {
    if (!["top", "bottom"].includes(twohop.settings?.position ?? "")) return;
    const { source } = twohop;
    if (!source || !isHoverLeaf(app.workspace.activeLeaf) || isHoverLeaf(source)) return;
    const view = source.view as FileItemView | undefined;
    return view?.file && view.contentEl?.isConnected ? view : undefined;
  };
  const uninstall = around(twohop, {
    select(old) {
      return function (this: TwohopPlugin, file) {
        if (!viewToKeep()) old.call(this, file);
      };
    },
    fileView(old) {
      return function (this: TwohopPlugin) {
        return viewToKeep() ?? old.call(this);
      };
    },
  });
  register(() => {
    uninstall();
    patched.delete(twohop);
  });
}
