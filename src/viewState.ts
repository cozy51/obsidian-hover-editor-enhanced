/**
 * Detaching a view from the DOM resets the scroll position of everything inside it. This captures the position
 * before a leaf is moved, and puts it back once Obsidian has laid out the leaf in its new place.
 *
 * Only public API and DOM are used; the mode, cursor, undo history and unsaved text need no handling because the
 * view itself is moved rather than reopened.
 */
import { MarkdownView, WorkspaceLeaf } from "obsidian";

// Obsidian lays out the new tab, and PDF.js rescales its pages, some time after the move
const RESTORE_DELAYS = [0, 50, 150, 350, 700];

export function captureScroll(leaf: WorkspaceLeaf): () => void {
  const { containerEl, view } = leaf;
  const win = () => containerEl.ownerDocument.defaultView ?? window;
  const scrolled: { el: Element; top: number; left: number }[] = [];
  containerEl.querySelectorAll("*").forEach(el => {
    if (el.scrollTop || el.scrollLeft) scrolled.push({ el, top: el.scrollTop, left: el.scrollLeft });
  });
  // Pixel offsets are only right if the width didn't change, so use logical positions where we know how to
  const line = view instanceof MarkdownView ? view.currentMode?.getScroll?.() : undefined;
  const restorePdf = capturePdfPage(containerEl);

  const restore = () => {
    for (const { el, top, left } of scrolled) {
      if (!el.isConnected) continue;
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    if (line && leaf.view === view && view instanceof MarkdownView) view.currentMode.applyScroll(line);
    restorePdf?.();
  };

  return () => {
    let done = false;
    const events = ["wheel", "pointerdown", "keydown", "touchstart"];
    const stop = () => {
      done = true;
      events.forEach(name => containerEl.removeEventListener(name, stop, true));
    };
    // never fight with the user
    events.forEach(name => containerEl.addEventListener(name, stop, { capture: true, passive: true }));
    RESTORE_DELAYS.forEach((delay, i) => {
      win().setTimeout(() => {
        if (done) return;
        try {
          if (leaf.view === view && containerEl.isConnected) restore();
        } catch (e) {
          console.error("Hover Editor Enhanced: could not restore the scroll position", e);
          stop();
        }
        if (i === RESTORE_DELAYS.length - 1) stop();
      }, delay);
    });
  };
}

/** Remember the topmost visible page and how far it is scrolled, by the DOM structure of PDF.js */
function capturePdfPage(containerEl: HTMLElement): (() => void) | undefined {
  const scroller = containerEl.querySelector<HTMLElement>(".pdf-viewer-container");
  if (!scroller) return;
  const top = scroller.getBoundingClientRect().top;
  const pages = Array.from(scroller.querySelectorAll<HTMLElement>(".page[data-page-number]"));
  const page = pages.find(el => el.getBoundingClientRect().bottom > top + 1);
  const rect = page?.getBoundingClientRect();
  if (!page || !rect?.height) return;
  const { pageNumber } = page.dataset;
  const fraction = (top - rect.top) / rect.height;
  return () => {
    const target = scroller.querySelector(`.page[data-page-number="${pageNumber}"]`)?.getBoundingClientRect();
    if (target) scroller.scrollTop += target.top - scroller.getBoundingClientRect().top + fraction * target.height;
  };
}
