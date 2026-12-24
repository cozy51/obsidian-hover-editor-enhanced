import { around } from "monkey-around";
import {
  App,
  debounce,
  EphemeralState,
  HoverParent,
  ItemView,
  MarkdownPreviewRenderer,
  MarkdownPreviewRendererStatic,
  MarkdownPreviewView,
  MarkdownView,
  Command,
  Menu,
  Notice,
  parseLinktext,
  Platform,
  Plugin,
  PopoverState,
  requireApiVersion,
  setIcon,
  setTooltip,
  TAbstractFile,
  TFile,
  View,
  ViewState,
  Workspace,
  WorkspaceContainer,
  WorkspaceItem,
  WorkspaceLeaf,
} from "obsidian";

import { onLinkHover } from "./onLinkHover";
import { PerWindowComponent, use, app } from "@ophidian/core";
import { HoverEditorParent, HoverEditor, isHoverLeaf, setMouseCoords } from "./popover";
import { applyAppearance } from "./appearance";
import { isOriginalEnabled, readOriginalSettings, showConflictNotice } from "./conflict";
import { Language, setLanguage, t, TranslationKey } from "./i18n";
import { currentLeafIn, parentOf, transferLeaf } from "./leafTransfer";
import { openInWindow, pageToScreen } from "./popout";
import { patchProperties, syncProperties } from "./properties";
import { HoverEditorSettings, normalizeSettings } from "./settings/model";
import { SettingTab } from "./settings/settings";
import { installStyleSettings, removeStyleSettings } from "./styleSettings";
import { originOf, patchOrigin, rememberOrigin } from "./tabOrigin";
import { patchTabDrag } from "./tabDrag";
import { snapActivePopover, restoreActivePopover, minimizeActivePopover } from "./utils/measure";
import { patchTwohop } from "./twohop";
import { captureScroll } from "./viewState";
import { WindowStore } from "./windowStore";
import { Scope } from "@interactjs/types";
import interactStatic from "@nothingislost/interactjs";
import type { Point, Rect } from "./utils/geometry";
import { isA } from "./utils/misc";

class Interactor extends PerWindowComponent {
  interact = this.createInteractor();
  plugin = this.use(HoverEditorPlugin);

  createInteractor() {
    if (this.win === window) return interactStatic;
    const oldScope = (interactStatic as unknown as { scope: Scope }).scope;
    const newScope = new (oldScope.constructor as new () => Scope)();
    const interact = newScope.init(this.win).interactStatic;
    for (const plugin of oldScope._plugins.list) interact.use(plugin);
    return interact;
  }

  onload() {
    this.win.addEventListener("resize", this.plugin.debouncedPopoverReflow);
  }

  onunload() {
    this.win.removeEventListener("resize", this.plugin.debouncedPopoverReflow);
    try {
      this.interact.removeDocument(this.win.document);
    } catch (e) {
      // Sometimes, interact.removeDocument fails when the plugin unloads in 0.14.x:
      // Don't let it stop the plugin from fully unloading
      console.error(e);
    }
  }
}

export default class HoverEditorPlugin extends Plugin {
  use = use.plugin(this);
  interact = this.use(Interactor);
  settings: HoverEditorSettings;

  settingsTab: SettingTab;

  windowStore = new WindowStore(this.app);

  private commandNames = new Map<Command, TranslationKey>();

  private conflictNotice?: Notice;

  private failedPatches: string[] = [];

  async onload() {
    await this.loadSettings();
    this.registerSettingsTab();
    this.registerActivePopoverHandler();
    this.registerFileRenameHandler();
    this.registerContextMenuHandler();
    this.registerCommands();

    // Everything below relies on private API. A patch that doesn't work in the running version of Obsidian must not
    // take the rest of the plugin down with it.
    this.tryPatch("graph", () => this.patchUnresolvedGraphNodeHover());
    this.tryPatch("workspace", () => this.patchWorkspace());
    this.tryPatch("quick switcher", () => this.patchQuickSwitcher());
    this.tryPatch("tab origin", () => this.register(patchOrigin()));
    this.tryPatch("tab drag", () => this.register(patchTabDrag(this)));
    this.tryPatch("leaf", () => this.patchWorkspaceLeaf());
    this.tryPatch("view menu", () => this.patchItemView());
    this.tryPatch("menu", () => this.patchMenu());
    this.tryPatch("embeds", () => this.patchMarkdownPreviewRenderer());
    this.tryPatch("preview", () => this.patchMarkdownPreviewView());

    this.tryPatch("properties", () => {
      this.register(patchProperties(this.app, leaf => HoverEditor.forLeaf(leaf)));
      // Leaves can also be dragged into and out of popovers
      this.registerEvent(this.app.workspace.on("layout-change", () => this.syncProperties()));
    });

    installStyleSettings(document);
    this.register(() => removeStyleSettings(document));

    this.app.workspace.onLayoutReady(() => {
      this.tryPatch("sliding panes", () => this.patchSlidingPanes());
      this.tryPatch("page preview", () => this.patchLinkHover());
      if (this.failedPatches.length)
        new Notice(t("notice.partial", { features: this.failedPatches.join(", ") }), 10000);
      this.checkConflict();
      this.patchOtherPlugins();
      this.registerEvent(this.app.workspace.on("layout-change", () => this.checkConflict()));
      const timer = window.setTimeout(() => {
        // workaround to ensure our plugin shows up properly within Style Settings
        this.app.workspace.trigger("css-change");
      }, 2000);
      this.register(() => window.clearTimeout(timer));
    });
  }

  private tryPatch(name: string, patch: () => void) {
    try {
      patch();
    } catch (e) {
      console.error(`Hover Editor Enhanced: "${name}" integration is unavailable`, e);
      this.failedPatches.push(name);
    }
  }

  /** Apply the "properties" setting to views that were moved into a popover, and undo it for those moved out */
  syncProperties() {
    if (this.failedPatches.includes("properties")) return;
    this.app.workspace.iterateAllLeaves(leaf => syncProperties(leaf, HoverEditor.forLeaf(leaf)));
  }

  /** Warn (once) as soon as the original Hover Editor is enabled alongside this plugin */
  private checkConflict() {
    const conflict = isOriginalEnabled(this.app);
    if (conflict && !this.conflictNotice) {
      this.conflictNotice = showConflictNotice(this.app);
    } else if (!conflict && this.conflictNotice) {
      this.conflictNotice.hide();
      this.conflictNotice = undefined;
    }
  }

  changeLanguage(language: Language) {
    this.settings.language = language;
    setLanguage(language);
    this.commandNames.forEach((key, command) => (command.name = `${this.manifest.name}: ${t(key)}`));
    this.activePopovers.forEach(popover => popover.updateControls());
    installStyleSettings(document);
    this.app.workspace.trigger("css-change");
  }

  updateAppearance() {
    this.activePopovers.forEach(popover => applyAppearance(popover.hoverEl, this.settings.appearance));
  }

  get activePopovers(): HoverEditor[] {
    return HoverEditor.activePopovers();
  }

  /** Also called whenever a popover is created, as other plugins may be enabled at any time */
  patchOtherPlugins() {
    patchTwohop(this.app, leaf => !!leaf && !!HoverEditor.forLeaf(leaf), uninstall => this.register(uninstall));
  }

  patchWorkspaceLeaf() {
    this.register(
      around(WorkspaceLeaf.prototype, {
        getRoot(old) {
          return function () {
            const top = old.call(this);
            return top.getRoot === this.getRoot ? top : top.getRoot();
          };
        },
        onResize() {
          return function () {
            this.view?.onResize();
          };
        },
        setViewState(old) {
          return async function (viewState: ViewState, eState?: unknown) {
            const result = await old.call(this, viewState, eState);
            // try and catch files that are opened from outside of the
            // HoverEditor class so that we can update the popover title bar
            try {
              const he = HoverEditor.forLeaf(this);
              if (he) {
                if (viewState.type) he.hoverEl.setAttribute("data-active-view-type", viewState.type);
                const titleEl = he.hoverEl.querySelector(".popover-title");
                if (titleEl) {
                  titleEl.textContent = this.view?.getDisplayText();
                  if (this.view?.file?.path) {
                    titleEl.setAttribute("data-path", this.view.file.path);
                  } else {
                    titleEl.removeAttribute("data-path");
                  }
                }
              }
            } catch {}
            return result;
          };
        },
        setEphemeralState(old) {
          return function (state: EphemeralState) {
            old.call(this, state);
            if (state.focus && this.view?.getViewType() === "empty") {
              // Force empty (no-file) view to have focus so dialogs don't reset active pane
              this.view.contentEl.tabIndex = -1;
              this.view.contentEl.focus();
            }
          };
        },
      }),
    );
    this.register(
      around(WorkspaceItem.prototype, {
        getContainer(old) {
          return function () {
            if (!old) return; // 0.14.x doesn't have this
            if (!this.parentSplit || this instanceof WorkspaceContainer) return old.call(this);
            return this.parentSplit.getContainer();
          };
        },
      })
    );
  }

  patchQuickSwitcher() {
    const plugin = this;
    const { QuickSwitcherModal } = this.app.internalPlugins.plugins.switcher.instance;
    const uninstaller = around(QuickSwitcherModal.prototype, {
      open(old) {
        return function () {
          const result = old.call(this);
          if (this.instructionsEl) {
            // Obsidian 1.6 deletes existing instructions on setInstructions(),
            // so patch the element to not empty(); setTimeout will remove the
            // patch once the current event is over
            setTimeout(around(this.instructionsEl, {
              empty(next) {
                return () => {};
              }
            }), 0);
          }
          this.setInstructions([
            {
              command: Platform.isMacOS ? "cmd shift p" : "ctrl shift p",
              purpose: t("switcher.open"),
            },
          ]);
          const openInHoverEditor = (_event: KeyboardEvent) => {
            this.close();
            const item = this.chooser.values[this.chooser.selectedItem];
            if (!item?.file) return;
            const newLeaf = plugin.spawnPopover(undefined, () => this.app.workspace.setActiveLeaf(newLeaf, false, true)
            );
            newLeaf.openFile(item.file);
            return false;
          };
          this.scope.register(["Mod"], "p", openInHoverEditor);
          this.scope.register(["Mod", "Shift"], "p", openInHoverEditor);
          return result;
        };
      },
    });
    this.register(uninstaller);
  }

  patchItemView() {
    const plugin = this;
    // Once 0.15.3+ is min. required Obsidian, this can be simplified to View + "onPaneMenu"
    const [cls, method] = View.prototype["onPaneMenu"] ? [View, "onPaneMenu"] : [ItemView, "onMoreOptionsMenu"];
    const uninstaller = around(cls.prototype, {
      [method](old: (menu: Menu, ...args: unknown[]) => void) {
        return function (this: View, menu: Menu, ...args: unknown[]) {
          const popover = this.leaf ? HoverEditor.forLeaf(this.leaf) : undefined;
          if (!popover) {
            menu.addItem(item => {
              item
                .setIcon("popup-open")
                .setTitle(t("menu.open"))
                .onClick(async () => {
                  const newLeaf = plugin.spawnPopover(), {autoFocus} = plugin.settings;
                  await newLeaf.setViewState({...this.leaf.getViewState(), active: autoFocus}, {focus: autoFocus});
                  if (autoFocus) {
                    await sleep(200)
                    this.app.workspace.setActiveLeaf(newLeaf, {focus: true});
                  }
                })
                .setSection?.("open");
            });
            menu.addItem(item => {
              item
                .setIcon("popup-open")
                .setTitle(t("menu.convert"))
                .onClick(() => {
                  plugin.convertLeafToPopover(this.leaf);
                })
                .setSection?.("open");
            });
            if (plugin.isInSeparateWindow(this.leaf)) {
              menu.addItem(item => {
                item
                  .setIcon("merge")
                  .setTitle(t("menu.merge"))
                  .onClick(() => {
                    void plugin.mergeIntoMainWindow(this.leaf);
                  })
                  .setSection?.("open");
              });
            }
          } else {
            menu.addItem(item => {
              item
                .setIcon("popup-open")
                .setTitle(t("menu.dock"))
                .onClick(() => {
                  void plugin.dockPopoverToWorkspace(this.leaf);
                })
                .setSection?.("open");
            });
          }
          return old.call(this, menu, ...args);
        };
      },
    });
    this.register(uninstaller);

    // Restore pre-1.6 view header icons so you can drag hover editor leaves back to the workspace
    this.register(around(ItemView.prototype, {
      load(old) {
        return function(this: View) {
          if (!this.iconEl) {
            const iconEl = this.iconEl = this.headerEl.createDiv("clickable-icon view-header-icon")
            this.headerEl.prepend(iconEl)
            iconEl.draggable = true
            iconEl.addEventListener("dragstart", e => { this.app.workspace.onDragLeaf(e, this.leaf) })
            setIcon(iconEl, this.getIcon())
            setTooltip(iconEl, t("tooltip.drag"))
          }
          return old.call(this)
        }
      }
    }))
  }

  /**
   * Keep a popover open while a menu opened from it is showing. For Obsidian's own menus HoverEditor can tell by
   * looking at the DOM, but native menus (an Obsidian setting, and the default on some platforms) aren't part of it:
   * the popover used to close under the menu as soon as the mouse moved onto it.
   */
  patchMenu() {
    const owners = new WeakMap<Menu, HoverEditor>();
    this.register(
      around(Menu.prototype, {
        showAtPosition(old) {
          return function (...args) {
            const popover = this.items?.length ? HoverEditor.activePopovers().find(he => he.onHover) : undefined;
            if (popover && !owners.has(this)) {
              owners.set(this, popover);
              popover.onMenuOpen();
            }
            return old.apply(this, args);
          };
        },
        hide(old) {
          return function (...args) {
            const popover = owners.get(this);
            owners.delete(this);
            popover?.onMenuClose();
            return old.apply(this, args);
          };
        },
      }),
    );
  }

  patchMarkdownPreviewView() {
    // Prevent erratic scrolling of preview views when workspace layout changes
    this.register(around(MarkdownPreviewView.prototype, {
      onResize() {
        return function onResize() {
          this.renderer.onResize();
          if (this.view.scroll !== null && this.view.scroll !== this.getScroll()) {
            this.renderer.applyScrollDelayed(this.view.scroll)
          }
        }
      }
    }))
  }

  patchMarkdownPreviewRenderer() {
    const plugin = this;
    const uninstaller = around(MarkdownPreviewRenderer as MarkdownPreviewRendererStatic, {
      registerDomEvents(old: Function) {
        return function (
          el: HTMLElement,
          instance: { getFile?(): TFile; hoverParent?: HoverParent, info?: HoverParent & { getFile(): TFile} },
          ...args: unknown[]
        ) {
          el?.on("mouseover", ".internal-embed.is-loaded", (event: MouseEvent, targetEl: HTMLElement) => {
            if (targetEl && plugin.settings.hoverEmbeds) {
              app.workspace.trigger("hover-link", {
                event: event,
                source: targetEl.matchParent(".markdown-source-view") ? "editor" : "preview",
                hoverParent: instance.hoverParent ?? instance.info,
                targetEl: targetEl,
                linktext: targetEl.getAttribute("src"),
                sourcePath: (instance.info ?? instance).getFile?.()?.path || "",
              });
            }
          });
          return old.call(this, el, instance, ...args);
        };
      },
    });
    this.register(uninstaller);
  }

  patchWorkspace() {
    let layoutChanging = false;
    const uninstaller = around(Workspace.prototype, {
      changeLayout(old) {
        return async function (workspace: unknown) {
          layoutChanging = true;
          try {
            // Don't consider hover popovers part of the workspace while it's changing
            await old.call(this, workspace);
          } finally {
            layoutChanging = false;
          }
        };
      },
      recordHistory(old) {
        return function (leaf: WorkspaceLeaf, pushHistory: boolean, ...args: unknown[]) {
          const paneReliefLoaded = this.app.plugins.plugins["pane-relief"]?._loaded;
          if (!paneReliefLoaded && isHoverLeaf(leaf)) return;
          return old.call(this, leaf, pushHistory, ...args);
        };
      },
      iterateLeaves(old) {
        type leafIterator = (item: WorkspaceLeaf) => boolean | void;
        return function (arg1, arg2) {
          // Fast exit if desired leaf found
          if (old.call(this, arg1, arg2)) return true;

          // Handle old/new API parameter swap
          let cb:     leafIterator  = (typeof arg1 === "function" ? arg1 : arg2) as leafIterator;
          let parent: WorkspaceItem = (typeof arg1 === "function" ? arg2 : arg1) as WorkspaceItem;

          if (!parent) return false;  // <- during app startup, rootSplit can be null
          if (layoutChanging) return false;  // Don't let HEs close during workspace change

          // 0.14.x doesn't have WorkspaceContainer; this can just be an instanceof check once 15.x is mandatory:
          if (parent === app.workspace.rootSplit || (WorkspaceContainer && parent instanceof WorkspaceContainer)) {
            for(const popover of HoverEditor.popoversForWindow((parent as WorkspaceContainer).win)) {
              // Use old API here for compat w/0.14.x
              if (old.call(this, cb, popover.rootSplit)) return true;
            }
          }
          return false;
        };
      },
      getDropLocation(old) {
        return function getDropLocation(this: Workspace, event: MouseEvent) {
          for (const popover of HoverEditor.activePopovers()) {
            const dropLoc = this.recursiveGetTarget(event, popover.rootSplit);
            if (dropLoc) {
              if (requireApiVersion && requireApiVersion("0.15.3")) {
                // getDropLocation's return signature changed in 0.15.3
                // it now only returns the target
                return dropLoc;
              } else {
                return { target: dropLoc, sidedock: false };
              }
            }
          }
          return old.call(this, event);
        };
      },
      onDragLeaf(old) {
        return function (event: MouseEvent, leaf: WorkspaceLeaf) {
          const hoverPopover = HoverEditor.forLeaf(leaf);
          hoverPopover?.togglePin(true);
          return old.call(this, event, leaf);
        };
      },
    });
    this.register(uninstaller);
  }

  patchSlidingPanes() {
    const SlidingPanesPlugin = this.app.plugins.plugins["sliding-panes-obsidian"]?.constructor;
    if (SlidingPanesPlugin) {
      const uninstaller = around(SlidingPanesPlugin.prototype, {
        handleFileOpen(old: Function) {
          return function (...args: unknown[]) {
            // sliding panes needs to ignore popover open events or else it freaks out
            if (isHoverLeaf(this.app.workspace.activeLeaf)) return;
            return old.call(this, ...args);
          };
        },
        handleLayoutChange(old: Function) {
          return function (...args: unknown[]) {
            // sliding panes needs to ignore popovers or else it activates the wrong pane
            if (isHoverLeaf(this.app.workspace.activeLeaf)) return;
            return old.call(this, ...args);
          };
        },
        focusActiveLeaf(old: Function) {
          return function (...args: unknown[]) {
            // sliding panes tries to add popovers to the root split if we don't exclude them
            if (isHoverLeaf(this.app.workspace.activeLeaf)) return;
            return old.call(this, ...args);
          };
        },
      });
      this.register(uninstaller);
    }
  }

  patchLinkHover() {
    const plugin = this;
    const pagePreviewPlugin = this.app.internalPlugins.plugins["page-preview"];
    if (!pagePreviewPlugin.enabled) return;
    const uninstaller = around(pagePreviewPlugin.instance.constructor.prototype, {
      onHoverLink(old: Function) {
        return function (options: { event: MouseEvent }, ...args: unknown[]) {
          if (options && isA(options.event, MouseEvent)) setMouseCoords(options.event);
          return old.call(this, options, ...args);
        };
      },
      onLinkHover(old: Function) {
        return function (
          parent: HoverEditorParent,
          targetEl: HTMLElement,
          linkText: string,
          path: string,
          state: EphemeralState,
          ...args: unknown[]
        ) {
          const {subpath} = parseLinktext(linkText);
          if (subpath && subpath[0] === "#") {
            if (subpath.startsWith("#[^")) {
              if (plugin.settings.footnotes !== "always") {
                return old.call(this, parent, targetEl, linkText, path, state, ...args);
              }
            } else if (subpath.startsWith("#^")) {
              if (plugin.settings.blocks !== "always") {
                return old.call(this, parent, targetEl, linkText, path, state, ...args);
              }
            } else {
              if (plugin.settings.headings !== "always") {
                return old.call(this, parent, targetEl, linkText, path, state, ...args);
              }
            }
          }
          onLinkHover(plugin, parent, targetEl, linkText, path, state, ...args);
        };
      },
    });
    this.register(uninstaller);

    // This will recycle the event handlers so that they pick up the patched onLinkHover method
    pagePreviewPlugin.disable();
    pagePreviewPlugin.enable();

    plugin.register(function () {
      if (!pagePreviewPlugin.enabled) return;
      pagePreviewPlugin.disable();
      pagePreviewPlugin.enable();
    });
  }

  registerContextMenuHandler() {
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile, source: string, leaf?: WorkspaceLeaf) => {
        const popover = leaf ? HoverEditor.forLeaf(leaf) : undefined;
        if (file instanceof TFile && !popover && !leaf) {
          menu.addItem(item => {
            item
              .setIcon("popup-open")
              .setTitle(t("menu.open"))
              .onClick(() => {
                const newLeaf = this.spawnPopover();
                newLeaf.openFile(file);
              })
              .setSection?.("open");
          });
        }
      }),
    );
  }

  registerActivePopoverHandler() {
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", leaf => {
        HoverEditor.activePopover?.hoverEl.removeClass("is-active");
        const hoverEditor = (HoverEditor.activePopover = leaf ? HoverEditor.forLeaf(leaf) : undefined);
        if (hoverEditor && leaf) {
          hoverEditor.activate();
          hoverEditor.hoverEl.addClass("is-active");
          const titleEl = hoverEditor.hoverEl.querySelector(".popover-title");
          if (!titleEl) return;
          titleEl.textContent = leaf.view?.getDisplayText();
          if (leaf?.view?.getViewType()) {
            hoverEditor.hoverEl.setAttribute("data-active-view-type", leaf.view.getViewType());
          }
          if (leaf.view?.file?.path) {
            titleEl.setAttribute("data-path", leaf.view.file.path);
          } else {
            titleEl.removeAttribute("data-path");
          }
        }
      }),
    );
  }

  registerFileRenameHandler() {
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      HoverEditor.iteratePopoverLeaves(this.app.workspace, leaf => {
        if (file === leaf?.view?.file && file instanceof TFile) {
          const hoverEditor = HoverEditor.forLeaf(leaf);
          if (hoverEditor?.hoverEl) {
            const titleEl = hoverEditor.hoverEl.querySelector(".popover-title");
            if (!titleEl) return;
            const filePath = titleEl.getAttribute("data-path");
            if (oldPath === filePath) {
              titleEl.textContent = leaf.view?.getDisplayText();
              titleEl.setAttribute("data-path", file.path);
            }
          }
        }
      });
    }));
  }

  debouncedPopoverReflow = debounce(
    () => {
      HoverEditor.activePopovers().forEach(popover => {
        popover.interact?.reflow({ name: "drag", axis: "xy" });
        popover.keepInViewport();
      });
    },
    100,
    true,
  );

  patchUnresolvedGraphNodeHover() {
    const leaf = new (WorkspaceLeaf as new (app: App) => WorkspaceLeaf)(this.app);
    const view = this.app.internalPlugins.plugins.graph.views.localgraph(leaf);
    const GraphEngine = view.engine.constructor;
    leaf.detach(); // close the view
    view.renderer?.worker?.terminate(); // ensure the worker is terminated
    const uninstall = around(GraphEngine.prototype, {
      onNodeHover(old: Function) {
        return function (event: UIEvent, linkText: string, nodeType: string, ...items: unknown[]) {
          if (nodeType === "unresolved") {
            if ((this.onNodeUnhover(), isA(event, MouseEvent))) {
              if (
                this.hoverPopover &&
                this.hoverPopover.state !== PopoverState.Hidden &&
                this.lastHoverLink === linkText
              ) {
                this.hoverPopover.onTarget = true;
                return void this.hoverPopover.transition();
              }
              this.lastHoverLink = linkText;
              this.app.workspace.trigger("hover-link", {
                event: event,
                source: "graph",
                hoverParent: this,
                targetEl: null,
                linktext: linkText,
              });
            }
          } else {
            return old.call(this, event, linkText, nodeType, ...items);
          }
        };
      },
    });
    this.register(uninstall);
    leaf.detach();
  }

  onunload(): void {
    this.conflictNotice?.hide();
    HoverEditor.activePopovers().forEach(popover => popover.hide());
  }

  async loadSettings() {
    let data: unknown = await this.loadData();
    if (!data) {
      // First run: take over the settings of the original plugin, if there are any
      data = await readOriginalSettings(this.app);
      this.settings = normalizeSettings(data);
      setLanguage(this.settings.language);
      if (data) {
        await this.saveSettings();
        new Notice(t("notice.imported"));
      }
      return;
    }
    this.settings = normalizeSettings(data);
    setLanguage(this.settings.language);
  }

  /** Called by Obsidian when data.json was changed by e.g. a sync */
  async onExternalSettingsChange() {
    this.settings = normalizeSettings(await this.loadData());
    this.changeLanguage(this.settings.language);
    this.updateAppearance();
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /** addCommand(), but remembering the translation key so that the name can follow the language setting */
  private addTranslatedCommand(id: string, name: TranslationKey, command: Omit<Command, "id" | "name">) {
    this.commandNames.set(this.addCommand({ id, name: t(name), ...command }), name);
  }

  private addPopoverCommand(id: string, name: TranslationKey, action: (popover: HoverEditor) => unknown) {
    this.addTranslatedCommand(id, name, {
      checkCallback: checking => {
        const popover = HoverEditor.currentPopover();
        if (popover && !checking) action(popover);
        return !!popover;
      },
    });
  }

  registerCommands() {
    this.addTranslatedCommand("bounce-popovers", "command.bounce", {
      callback: () => {
        this.activePopovers.forEach(popover => {
          popover.toggleBounce();
        });
      },
    });
    this.addTranslatedCommand("open-new-popover", "command.openNew", {
      callback: () => {
        // Focus the leaf after it's shown
        const newLeaf = this.spawnPopover(undefined, () => this.app.workspace.setActiveLeaf(newLeaf, false, true));
      },
    });
    this.addTranslatedCommand("open-link-in-new-popover", "command.openLink", {
      checkCallback: (checking: boolean) => {
        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (activeView) {
          if (!checking) {
            const token = activeView.editor.getClickableTokenAt(activeView.editor.getCursor());
            if (token?.type === "internal-link") {
              const newLeaf = this.spawnPopover(undefined, () =>
                this.app.workspace.setActiveLeaf(newLeaf, false, true),
              );
              newLeaf.openLinkText(token.text, activeView.file.path);
            }
          }
          return true;
        }
        return false;
      },
    });
    this.addTranslatedCommand("open-current-file-in-new-popover", "command.openCurrent", {
      checkCallback: (checking: boolean) => {
        const activeFile = this.app.workspace.activeEditor?.file ?? this.app.workspace.getActiveFile();
        if (activeFile) {
          if (!checking) {
            const newLeaf = this.spawnPopover(undefined, () => this.app.workspace.setActiveLeaf(newLeaf, false, true));
            newLeaf.openFile(activeFile);
          }
          return true;
        }
        return false;
      },
    });
    this.addTranslatedCommand("convert-active-pane-to-popover", "command.convert", {
      checkCallback: (checking: boolean) => {
        const { activeLeaf } = this.app.workspace;
        if (activeLeaf) {
          if (!checking) {
            this.convertLeafToPopover(activeLeaf);
          }
          return true;
        }
        return false;
      },
    });
    this.addTranslatedCommand("dock-active-popover-to-workspace", "command.dock", {
      checkCallback: (checking: boolean) => {
        const { activeLeaf } = this.app.workspace;
        if (activeLeaf && HoverEditor.forLeaf(activeLeaf)) {
          if (!checking) {
            void this.dockPopoverToWorkspace(activeLeaf);
          }
          return true;
        }
        return false;
      },
    });
    this.addTranslatedCommand("restore-active-popover", "command.restore", {
      checkCallback: (checking: boolean) => {
        return restoreActivePopover(checking);
      },
    });
    this.addTranslatedCommand("minimize-active-popover", "command.minimize", {
      checkCallback: (checking: boolean) => {
        return minimizeActivePopover(checking);
      },
    });
    const snapCommands = { left: "command.snapLeft", right: "command.snapRight", viewport: "command.snapViewport" } as const;
    (Object.keys(snapCommands) as (keyof typeof snapCommands)[]).forEach(direction => {
      this.addTranslatedCommand(`snap-active-popover-to-${direction}`, snapCommands[direction], {
        checkCallback: (checking: boolean) => {
          return snapActivePopover(direction, checking);
        },
      });
    });
    this.addPopoverCommand("convert-active-popover-to-tab", "command.toTab", he => this.convertPopoverToTab(he));
    if (Platform.isDesktopApp) {
      this.addPopoverCommand("convert-active-popover-to-window", "command.toWindow", he => this.convertPopoverToWindow(he));
      this.addTranslatedCommand("merge-separate-window-tab", "command.merge", {
        checkCallback: checking => {
          const { activeLeaf } = this.app.workspace;
          if (!this.isInSeparateWindow(activeLeaf)) return false;
          if (!checking) void this.mergeIntoMainWindow(activeLeaf);
          return true;
        },
      });
    }
    this.addPopoverCommand("toggle-maximize-active-popover", "command.toggleMaximize", he => he.toggleMaximized());
    this.addPopoverCommand("close-all-popovers", "command.closeAll", () =>
      this.activePopovers.forEach(popover => popover.hide()),
    );
    this.addPopoverCommand("tile-popovers-horizontally", "command.tileHorizontal", () => HoverEditor.tile("horizontal"));
    this.addPopoverCommand("tile-popovers-vertically", "command.tileVertical", () => HoverEditor.tile("vertical"));
  }

  /** `openAt`: position in the page, by default according to the settings */
  convertLeafToPopover(oldLeaf: WorkspaceLeaf, openAt?: Point) {
    if (!oldLeaf) return;
    oldLeaf.containerEl.removeAttribute("style")  // needed for stacked tabs
    const newLeaf = this.spawnPopover(undefined, () => {
      const restoreScroll = captureScroll(oldLeaf);
      rememberOrigin(this.app.workspace, oldLeaf);
      const newParent = parentOf(newLeaf)!;
      parentOf(oldLeaf)!.removeChild(oldLeaf);
      newParent.replaceChild(0, oldLeaf, true);
      this.syncProperties();
      this.app.workspace.setActiveLeaf(oldLeaf, {focus: true});
      restoreScroll();
    });
    const popover = HoverEditor.forLeaf(newLeaf);
    if (popover) popover.openAt = openAt;
    return newLeaf;
  }

  /**
   * Turn a Hover Editor into regular tab(s) of the current tab group and close it.
   *
   * The views themselves are moved, so their mode, cursor, undo history and unsaved changes stay as they are. The
   * popover is only closed after all of that succeeded. Doesn't depend on the view header or its menu in any way.
   */
  convertPopoverToTab(popover: HoverEditor): Promise<boolean> {
    return this.convertPopover(popover, (leaves, main) => this.moveToTabs(popover, leaves, main));
  }

  /** Like convertPopoverToTab(), but to a separate window. `rect`: its place on the screen. */
  convertPopoverToWindow(popover: HoverEditor, rect?: Rect): Promise<boolean> {
    rect ??= pageToScreen(popover.fullRect(), popover.document.defaultView!);
    return this.convertPopover(popover, async (leaves, main) => {
      openInWindow(this.app.workspace, main, rect!);
      const others = leaves.filter(leaf => leaf !== main);
      await this.moveToTabs(popover, others, main, main);
    });
  }

  isInSeparateWindow(leaf: WorkspaceLeaf | null): leaf is WorkspaceLeaf {
    return !!leaf && !HoverEditor.forLeaf(leaf) && leaf.getContainer().win !== window;
  }

  /**
   * Move a tab of a separate window to where it was in the main window, or else next to the current tab there. The
   * window closes by itself if that was its last tab.
   */
  async mergeIntoMainWindow(leaf: WorkspaceLeaf) {
    const { workspace } = this.app;
    const home = parentOf(leaf);
    if (!home || !this.isInSeparateWindow(leaf)) return;
    try {
      const origin = originOf(workspace, leaf);
      const after = origin
        ? (origin.group.children![0] as WorkspaceLeaf)
        : currentLeafIn(workspace, workspace.rootSplit, other => !!HoverEditor.forLeaf(other));
      const group = after && parentOf(after);
      // Obsidian fills a tab group with an empty tab when its last one is moved away
      const only = group?.children?.length === 1 && after?.view?.getViewType() === "empty" ? after : undefined;
      const newLeaf = await transferLeaf(workspace, leaf, { after, index: origin?.index, home });
      if (newLeaf !== leaf) leaf.detach();
      only?.detach();
      window.focus();
      workspace.setActiveLeaf(newLeaf, { focus: true });
    } catch (e) {
      this.reportConversionError(e);
    }
  }

  private async convertPopover(
    popover: HoverEditor,
    move: (leaves: WorkspaceLeaf[], main: WorkspaceLeaf) => Promise<unknown>,
  ): Promise<boolean> {
    if (popover.converting || popover.detaching) return false;
    popover.converting = true; // also keeps the popover from closing while we wait
    try {
      await popover.loading?.catch(() => {}); // reported by HoverEditor.openFile()
      const leaves = popover.leaves();
      if (popover.detaching || !leaves.length) return false;
      const { activeLeaf } = this.app.workspace;
      const main = activeLeaf && leaves.includes(activeLeaf) ? activeLeaf : leaves[0];
      await move(leaves, main);
      popover.hide();
      return true;
    } catch (e) {
      this.reportConversionError(e);
      return false;
    } finally {
      popover.converting = false;
    }
  }

  /** Move a single leaf of a Hover Editor. The popover closes by itself if that was the last one. */
  async dockPopoverToWorkspace(oldLeaf: WorkspaceLeaf) {
    const popover = oldLeaf && HoverEditor.forLeaf(oldLeaf);
    if (!popover) return;
    if (popover.leaves().length <= 1) {
      await this.convertPopoverToTab(popover);
      return;
    }
    try {
      const newLeaf = await this.moveToTabs(popover, [oldLeaf], oldLeaf);
      if (newLeaf !== oldLeaf) oldLeaf.detach();
    } catch (e) {
      this.reportConversionError(e);
    }
  }

  /** Move `leaves` behind `after` (default: the current tab) and activate `main` */
  private async moveToTabs(
    popover: HoverEditor,
    leaves: WorkspaceLeaf[],
    main: WorkspaceLeaf,
    after?: WorkspaceLeaf | null,
  ) {
    const { workspace } = this.app;
    const container = HoverEditor.containerForDocument(popover.document);
    after ??= currentLeafIn(workspace, container, leaf => !!HoverEditor.forLeaf(leaf));
    let result = main;
    for (const leaf of leaves) {
      after = await transferLeaf(workspace, leaf, { after, home: popover.rootSplit });
      if (leaf === main) result = after;
    }
    this.syncProperties();
    workspace.activeLeaf = null; // Force re-activation
    workspace.setActiveLeaf(result, { focus: true });
    return result;
  }

  private reportConversionError(e: unknown) {
    console.error("Hover Editor Enhanced: could not convert to a tab", e);
    new Notice(t("notice.convertFailed"));
  }

  spawnPopover(initiatingEl?: HTMLElement, onShowCallback?: () => unknown): WorkspaceLeaf {
    const parent = this.app.workspace.activeLeaf as unknown as HoverEditorParent;
    if (!initiatingEl) initiatingEl = parent.containerEl;
    const hoverPopover = new HoverEditor(parent, initiatingEl!, this, undefined, onShowCallback);
    hoverPopover.togglePin(true);
    return hoverPopover.attachLeaf();
  }

  registerSettingsTab() {
    this.settingsTab = new SettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);
  }
}

export function genId(size: number) {
  const chars = [];
  for (let n = 0; n < size; n++) chars.push(((16 * Math.random()) | 0).toString(16));
  return chars.join("");
}
