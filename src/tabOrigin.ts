/**
 * Remembers which tab of the main window a leaf used to be, so that it can go back there from a separate window.
 * Only kept until Obsidian is closed.
 *
 * PRIVATE API: WorkspaceParent.children, Workspace.onDragLeaf.
 */
import { around } from "monkey-around";
import { Workspace, WorkspaceItem, WorkspaceLeaf } from "obsidian";
import { Parent, parentOf } from "./leafTransfer";

interface Origin {
  group: Parent;
  index: number;
  previous?: WorkspaceItem;
}

const origins = new WeakMap<WorkspaceLeaf, Origin>();

const inMainArea = (workspace: Workspace, group: Parent) =>
  workspace.rootSplit.containerEl.contains(group.containerEl) && !group.containerEl.closest(".hover-popover");

/** Call this before `leaf` leaves its tab group. Does nothing if it isn't a tab of the main window. */
export function rememberOrigin(workspace: Workspace, leaf: WorkspaceLeaf) {
  const group = parentOf(leaf);
  if (!group?.children || !inMainArea(workspace, group)) return;
  const index = group.children.indexOf(leaf);
  origins.set(leaf, { group, index, previous: group.children[index - 1] });
}

/** Where to insert a leaf to put it back, if its tab group still exists */
export function originOf(workspace: Workspace, leaf: WorkspaceLeaf): { group: Parent; index: number } | undefined {
  const origin = origins.get(leaf);
  const children = origin?.group.children;
  if (!origin || !children?.length || !inMainArea(workspace, origin.group)) return;
  // Other tabs may have been opened, closed or moved since
  const previous = origin.previous ? children.indexOf(origin.previous) : -1;
  return { group: origin.group, index: previous >= 0 ? previous + 1 : Math.min(origin.index, children.length) };
}

/** Also remember it for tabs that are moved to a new window by Obsidian itself */
export function patchOrigin(): () => void {
  return around(Workspace.prototype, {
    moveLeafToPopout(old) {
      return function (this: Workspace, leaf, ...args) {
        rememberOrigin(this, leaf);
        return old.call(this, leaf, ...args);
      };
    },
    onDragLeaf(old) {
      return function (this: Workspace, event, leaf) {
        rememberOrigin(this, leaf);
        return old.call(this, event, leaf);
      };
    },
  });
}
