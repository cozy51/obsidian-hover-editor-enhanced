/**
 * Dragging a tab down, out of the tab bar, to turn it into a Hover Editor.
 *
 * Obsidian does nothing useful when a tab is dropped on the middle of its own tab group (it only reorders the tabs), so
 * that is the place used here, extended to the full width right below the tab bar. Everything else keeps its native
 * function: reordering in the tab bar, splitting at the left, right and bottom, other tab groups, other windows.
 *
 * PRIVATE API: Workspace.onDragLeaf/getDropLocation, WorkspaceTabs.tabHeaderContainerEl/isStacked.
 */
import { around } from "monkey-around";
import { Platform, Workspace, WorkspaceLeaf } from "obsidian";
import { t } from "./i18n";
import { parentOf } from "./leafTransfer";
import type HoverEditorPlugin from "./main";
import { inConvertZone, Point } from "./utils/geometry";

type TabGroup = { containerEl: HTMLElement; tabHeaderContainerEl?: HTMLElement; isStacked?: boolean };

/** Where the mouse is relative to the popover that it drops */
const GRAB: Point = { left: 60, top: 14 };

const popoverPoint = (event: MouseEvent): Point => ({ left: event.clientX - GRAB.left, top: event.clientY - GRAB.top });

class TabDrag {
  private readonly win: Window;
  private readonly previewEl: HTMLElement;

  constructor(
    private plugin: HoverEditorPlugin,
    private leaf: WorkspaceLeaf,
    private group: TabGroup,
    private onEnd: () => void,
  ) {
    const doc = leaf.containerEl.ownerDocument;
    this.win = doc.defaultView!;
    this.previewEl = doc.createElement("div");
    this.previewEl.className = "hee-tab-drag-preview";
    this.previewEl.textContent = t("drag.convert");
    this.previewEl.style.width = plugin.settings.initialWidth;
    this.previewEl.style.height = plugin.settings.initialHeight;
  }

  /** Has to be called after Obsidian added its own listeners: they reset the drop effect */
  start() {
    this.win.addEventListener("dragover", this.onMove);
    this.win.addEventListener("dragenter", this.onMove);
    this.win.addEventListener("drop", this.onDrop);
    this.win.addEventListener("dragend", this.stop, true);
  }

  stop = () => {
    this.win.removeEventListener("dragover", this.onMove);
    this.win.removeEventListener("dragenter", this.onMove);
    this.win.removeEventListener("drop", this.onDrop);
    this.win.removeEventListener("dragend", this.stop, true);
    this.previewEl.remove();
    this.onEnd();
  };

  accepts(event: MouseEvent): boolean {
    const { tabHeaderContainerEl, containerEl } = this.group;
    const target = event.target as Node | null;
    if (!tabHeaderContainerEl || target?.ownerDocument !== containerEl.ownerDocument) return false;
    // A tab can also be dropped into a Hover Editor that covers the tab group
    if ((target as Element).closest?.(".hover-popover")) return false;
    const { left, top, width, height } = containerEl.getBoundingClientRect();
    const contentTop = Math.max(top, tabHeaderContainerEl.getBoundingClientRect().bottom);
    const content = { left, top: contentTop, width, height: top + height - contentTop };
    return inConvertZone({ left: event.clientX, top: event.clientY }, content);
  }

  private onMove = (event: DragEvent) => {
    if (!this.accepts(event)) {
      this.previewEl.remove();
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const { left, top } = popoverPoint(event);
    this.previewEl.style.transform = `translate(${left}px, ${top}px)`;
    if (!this.previewEl.isConnected) this.leaf.containerEl.ownerDocument.body.appendChild(this.previewEl);
  };

  private onDrop = (event: DragEvent) => {
    const accepted = this.accepts(event);
    const point = popoverPoint(event);
    this.stop();
    if (!accepted) return;
    event.preventDefault();
    // Let the browser finish the drag before its source, the tab header, disappears
    this.win.setTimeout(() => {
      this.plugin.app.workspace.setActiveLeaf(this.leaf, { focus: true });
      this.plugin.convertLeafToPopover(this.leaf, point);
    }, 0);
  };
}

/** The tab group of a leaf that can be converted by dragging its tab, if it can */
function draggableFrom(workspace: Workspace, event: MouseEvent, leaf: WorkspaceLeaf): TabGroup | undefined {
  if (!(event.target as Element | null)?.closest?.(".workspace-tab-header")) return;
  const root = leaf.containerEl.closest(".mod-root") ?? (event.target as Element).closest(".mod-root");
  if (!root || (event.target as Element).closest(".hover-popover")) return; // e.g. in a sidebar
  const group = parentOf(leaf) as unknown as TabGroup | null;
  if (!group?.tabHeaderContainerEl || group.isStacked) return;
  if (root.classList.contains("workspace-window")) {
    // A popout window closes, and the Hover Editor with it, when its last tab is gone
    let count = 0;
    workspace.iterateAllLeaves(other => {
      if (root.contains(other.containerEl) || root.contains((other as unknown as { tabHeaderEl: Element }).tabHeaderEl))
        if (!other.containerEl.closest(".hover-popover")) count++;
    });
    if (count < 2) return;
  }
  return group;
}

export function patchTabDrag(plugin: HoverEditorPlugin): () => void {
  let current: TabDrag | undefined;
  const { onDragLeaf, getDropLocation } = Workspace.prototype;
  if (!onDragLeaf || !getDropLocation) throw new Error("API not found");
  const uninstall = around(Workspace.prototype, {
    onDragLeaf(old) {
      return function (this: Workspace, event: MouseEvent, leaf: WorkspaceLeaf) {
        current?.stop();
        const enabled = plugin.settings.dragTabToConvert && Platform.isDesktopApp;
        const group = enabled ? draggableFrom(this, event, leaf) : undefined;
        const result = old.call(this, event, leaf);
        if (group) {
          current = new TabDrag(plugin, leaf, group, () => (current = undefined));
          current.start();
        }
        return result;
      };
    },
    getDropLocation(old) {
      return function (this: Workspace, event: MouseEvent) {
        // "Nowhere": Obsidian then shows no preview of its own, and leaves the drop to us
        return current?.accepts(event) ? null : old.call(this, event);
      } as typeof old;
    },
  });
  return () => {
    current?.stop();
    uninstall();
  };
}
