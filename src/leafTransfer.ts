/**
 * Moving leaves out of a Hover Editor into a regular tab group.
 *
 * PRIVATE API: WorkspaceParent.insertChild/removeChild/children, WorkspaceItem.parent and WorkspaceLeaf.activeTime.
 * When any of them is missing, transferLeaf() falls back to reopening the same view state in a new tab, which only
 * needs the public API.
 */
import { Workspace, WorkspaceItem, WorkspaceLeaf, WorkspaceParent } from "obsidian";
import { captureScroll } from "./viewState";

export type Parent = WorkspaceParent & { children?: WorkspaceItem[] };

/** `parent` in current versions of Obsidian, `parentSplit` in older ones */
export function parentOf(item: WorkspaceItem): Parent | null {
  const { parent, parentSplit } = item as unknown as { parent?: Parent | null; parentSplit?: Parent | null };
  return parent ?? parentSplit ?? null;
}

function canReparent(parent: Parent | null): parent is Parent & { children: WorkspaceItem[] } {
  return (
    !!parent &&
    typeof parent.insertChild === "function" &&
    typeof parent.removeChild === "function" &&
    Array.isArray(parent.children)
  );
}

/**
 * The most recently used leaf of the main area (or of a popout window), ignoring Hover Editors: its tab group is the
 * "current" one. Workspace.getMostRecentLeaf() can't be used because it may well return the Hover Editor's own leaf.
 */
export function currentLeafIn(
  workspace: Workspace,
  container: WorkspaceItem,
  isExcluded: (leaf: WorkspaceLeaf) => boolean,
): WorkspaceLeaf | null {
  let best: WorkspaceLeaf | null = null;
  workspace.iterateLeaves(leaf => {
    if (isExcluded(leaf)) return;
    if (!best || (leaf.activeTime ?? 0) > (best.activeTime ?? 0)) best = leaf;
  }, container);
  return best;
}

export interface TransferOptions {
  /** A leaf in the destination tab group; the new tab is inserted right after it */
  after: WorkspaceLeaf | null;
  /** Insert it at this position of the group of `after` instead */
  index?: number;
  /** Where to put the leaf back if the move fails halfway */
  home: WorkspaceParent;
}

/**
 * Turn `leaf` into a new tab. Returns the leaf that now shows the content: `leaf` itself, unless the fallback was used.
 * Throws if it isn't possible, in which case `leaf` is still where it was.
 */
export async function transferLeaf(
  workspace: Workspace,
  leaf: WorkspaceLeaf,
  { after, index, home }: TransferOptions,
): Promise<WorkspaceLeaf> {
  const source = parentOf(leaf);
  const group = after && parentOf(after);
  if (!after || !canReparent(source) || !canReparent(group)) return reopenInNewTab(workspace, leaf, after);

  const restoreScroll = captureScroll(leaf);
  try {
    source.removeChild(leaf);
    group.insertChild(index ?? group.children.indexOf(after) + 1, leaf);
    if (parentOf(leaf) !== group || !group.children.includes(leaf))
      throw new Error("leaf was not added to the tab group");
  } catch (e) {
    putBack(leaf, source, home);
    restoreScroll();
    throw e;
  }
  // Left over by stacked tabs or by the popover's own layout
  leaf.containerEl.removeAttribute("style");
  restoreScroll();
  return leaf;
}

function putBack(leaf: WorkspaceLeaf, source: Parent, home: WorkspaceParent) {
  const parent = parentOf(leaf);
  if (parent?.children?.includes(leaf)) {
    if (parent === source) return; // it never left
    parent.removeChild(leaf);
  }
  home.insertChild(-1, leaf);
}

async function reopenInNewTab(workspace: Workspace, leaf: WorkspaceLeaf, after: WorkspaceLeaf | null) {
  // Write pending edits first: the new view reads the file from disk. If this fails, the original stays open.
  const { view } = leaf as unknown as { view: { save?: () => Promise<void> } };
  if (typeof view?.save === "function") await view.save();
  const viewState = leaf.getViewState();
  const ephemeralState = leaf.getEphemeralState();
  if (after) workspace.setActiveLeaf(after, { focus: false }); // so that the tab isn't created in the popover
  const newLeaf = workspace.getLeaf("tab");
  if (newLeaf === leaf) throw new Error("no tab group available");
  try {
    await newLeaf.setViewState({ ...viewState, active: true }, ephemeralState);
    if (newLeaf.view.getViewType() !== viewState.type) throw new Error(`could not open view ${viewState.type}`);
  } catch (e) {
    newLeaf.detach();
    throw e;
  }
  return newLeaf;
}
