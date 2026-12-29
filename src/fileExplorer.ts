/**
 * Keeps the file explorer on the note of the current tab while a Hover Editor is active.
 *
 * A Hover Editor becomes the active view when it opens, upon which the file explorer moved its selection to that note (and
 * scrolled to it, or expanded folders, with "Auto-reveal current file"), and back again when it was closed.
 *
 * PRIVATE API: the file explorer's onFileOpen(), and the `ctx` of event handlers. Without them nothing changes.
 */
import { around } from "monkey-around";
import { App, EventRef, TFile, View, Workspace, WorkspaceLeaf } from "obsidian";

const FILE_EXPLORER = "file-explorer";

type FileExplorerView = View & { onFileOpen?(file: TFile | null): void };

export function patchFileExplorer(app: App, isHoverLeaf: (leaf: WorkspaceLeaf | null) => boolean): () => void {
  const { workspace } = app;
  const uninstall = around(Workspace.prototype, {
    // The view registers its handler when it loads, so it's too late to patch the handler itself
    tryTrigger(old) {
      return function (this: Workspace, evt: EventRef, args: unknown[]) {
        const { name, ctx } = evt as EventRef & { name?: string; ctx?: Partial<View> };
        if (name === "file-open" && ctx?.getViewType?.() === FILE_EXPLORER && isHoverLeaf(this.activeLeaf)) return;
        return old.call(this, evt, args);
      };
    },
  });
  // There is no "file-open" if the file was already active in a Hover Editor, e.g. when that is converted to a tab
  const ref = workspace.on("active-leaf-change", leaf => {
    if (!leaf?.view?.navigation || isHoverLeaf(leaf)) return;
    const file = workspace.getActiveFile();
    workspace.getLeavesOfType(FILE_EXPLORER).forEach(({ view }) => (view as FileExplorerView).onFileOpen?.(file));
  });
  return () => {
    uninstall();
    workspace.offref(ref);
  };
}
