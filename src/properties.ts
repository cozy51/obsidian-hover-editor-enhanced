/**
 * How the properties (frontmatter) of Markdown notes are shown inside Hover Editors.
 *
 * Collapsing uses Obsidian's own collapsible "Properties" section. Obsidian remembers its state per note, shared by all
 * tabs, and saves it whenever a view changes mode or closes. So as long as a view is inside a Hover Editor, what it
 * reports to be saved is the state that was already stored: nothing done here ever reaches regular tabs.
 *
 * The state is only set when a note is loaded into, or a view is moved into, a Hover Editor. Nothing is observed or
 * enforced afterwards, so the user and other plugins remain free to change it.
 *
 * PRIVATE API: MarkdownView.metadataEditor/editMode/previewMode/setViewData/setMode/canShowProperties/onMarkdownFold and
 * App.foldManager.
 */
import { around } from "monkey-around";
import { App, FoldInfo, MarkdownSubView, MarkdownView, WorkspaceLeaf } from "obsidian";
import type { HoverEditor } from "./popover";
import type { PropertiesDisplay } from "./settings/model";
import { hasPropertiesFold, initiallyCollapsed, withPropertiesFold } from "./utils/folds";

export interface PropertiesHost {
  /** The setting at the time the window was opened */
  propertiesDisplay: PropertiesDisplay;
  /** Set as soon as the user expands or collapses the properties by hand; valid for the rest of the window's life */
  propertiesCollapsed?: boolean;
}

interface Managed {
  host: PropertiesHost;
  /** What we set last; if the view differs from it, the user changed it */
  applied: boolean;
  uninstall(): void;
}

const managed = new Map<MarkdownView, Managed>();

const isRawYaml = (view: MarkdownView) =>
  view.getMode() === "source" &&
  (view.editMode.sourceMode || view.app.vault.getConfig("propertiesInDocument") === "source");

const storedCollapsed = (view: MarkdownView) => hasPropertiesFold(view.app.foldManager.load(view.file));

/** Separate from manage(), because a closure created there would keep the closed Hover Editor in memory with the tab */
function forgetOnUnload(view: MarkdownView) {
  view.register(() => managed.delete(view));
}

/** Start controlling a view that is inside a Hover Editor */
function manage(view: MarkdownView, host: PropertiesHost): Managed {
  const reportStoredState = {
    getFoldInfo(old: () => FoldInfo | null) {
      return function (this: MarkdownSubView): FoldInfo | null {
        const info = old.call(this);
        // Without properties, or if they are shown as text, a fold on the first line is something else
        if (!view.file || !view.metadataEditor.properties?.length || isRawYaml(view)) return info;
        return withPropertiesFold(info, storedCollapsed(view), view.data.split("\n").length);
      };
    },
  };
  const uninstallers = [
    around(view.editMode, reportStoredState),
    around(view.previewMode, reportStoredState),
    around(view, {
      // Decides whether e.g. the arrow keys can move the cursor into the properties
      canShowProperties(old) {
        return function () {
          if (host.propertiesDisplay === "hidden") return false;
          if (view.app.vault.getConfig("propertiesInDocument") === "hidden") return !isRawYaml(view);
          return old.call(this);
        };
      },
    }),
  ];
  const state: Managed = {
    host,
    applied: view.metadataEditor.collapsed,
    uninstall() {
      uninstallers.forEach(uninstall => uninstall());
      managed.delete(view);
    },
  };
  managed.set(view, state);
  forgetOnUnload(view);
  return state;
}

function setCollapsed(view: MarkdownView, state: Managed, collapsed: boolean) {
  view.metadataEditor.setCollapse(collapsed, false); // false: neither animate nor save
  state.applied = collapsed;
}

/** Remember it if the properties were expanded or collapsed since we last set them */
function noteUserChoice(view: MarkdownView, state: Managed) {
  const { collapsed } = view.metadataEditor;
  if (collapsed !== state.applied) state.host.propertiesCollapsed = state.applied = collapsed;
}

function applyInitial(view: MarkdownView, state: Managed) {
  const collapsed = initiallyCollapsed(state.host.propertiesDisplay, state.host.propertiesCollapsed);
  if (collapsed !== undefined) setCollapsed(view, state, collapsed);
}

/** Give a view back to Obsidian, in the state that Obsidian has stored for the note */
function release(view: MarkdownView, state: Managed) {
  noteUserChoice(view, state);
  state.uninstall();
  if (view.file) view.metadataEditor.setCollapse(storedCollapsed(view), false);
}

/** Bring a leaf in line with where it is now. Has to be called after leaves were moved. */
export function syncProperties(leaf: WorkspaceLeaf, popover: HoverEditor | undefined) {
  const { view } = leaf;
  if (!(view instanceof MarkdownView)) return;
  const host = popover?.propertiesDisplay === "obsidian" ? undefined : popover;
  const state = managed.get(view);
  if (state?.host === host) return;
  if (state) release(view, state);
  if (!host || !view.metadataEditor) return;
  if (view.file) view.onMarkdownFold(); // the last chance to store the state of the tab it comes from
  applyInitial(view, manage(view, host));
}

export function patchProperties(app: App, popoverFor: (leaf: WorkspaceLeaf) => HoverEditor | undefined): () => void {
  const { setViewData, setMode } = MarkdownView.prototype;
  if (typeof app.foldManager?.load !== "function" || !setViewData || !setMode) throw new Error("API not found");

  const uninstall = around(MarkdownView.prototype, {
    setViewData(old) {
      return function (this: MarkdownView, data: string, clear: boolean) {
        // `clear` means that another note was opened, otherwise it's only an update of the current one
        const popover = clear && this.metadataEditor ? popoverFor(this.leaf) : undefined;
        if (!popover || popover.propertiesDisplay === "obsidian") return old.call(this, data, clear);
        let state = managed.get(this);
        if (state) noteUserChoice(this, state);
        else state = manage(this, popover);
        const result = old.call(this, data, clear);
        applyInitial(this, state);
        return result;
      };
    },
    setMode(old) {
      return async function (this: MarkdownView, mode: MarkdownSubView) {
        const state = managed.get(this);
        if (!state) return old.call(this, mode);
        noteUserChoice(this, state);
        const { collapsed } = this.metadataEditor;
        const result = await old.call(this, mode);
        // it may have been moved to a tab in the meantime
        if (managed.get(this) === state) setCollapsed(this, state, collapsed);
        return result;
      };
    },
  });
  return () => {
    uninstall();
    managed.forEach((state, view) => release(view, state));
  };
}
