/** Pure helpers for src/properties.ts. This file must not import "obsidian" at runtime. */
import type { FoldInfo } from "obsidian";
import type { PropertiesDisplay } from "../settings/model";

/** Obsidian stores collapsed properties as a fold that starts on the first line */
export function hasPropertiesFold(info: FoldInfo | null | undefined): boolean {
  return !!info?.folds?.some(fold => fold.from === 0);
}

/** A copy of `info` in which the properties are collapsed or not, leaving all other folds alone */
export function withPropertiesFold(info: FoldInfo | null | undefined, collapsed: boolean, lines: number): FoldInfo {
  const folds = (info?.folds ?? []).filter(fold => fold.from !== 0);
  if (collapsed) folds.unshift({ from: 0, to: 0 });
  return { folds, lines: info?.lines ?? lines };
}

/** `undefined`: leave it as it is. `choice` is what the user last did by hand in the same window. */
export function initiallyCollapsed(display: PropertiesDisplay, choice: boolean | undefined): boolean | undefined {
  if (display !== "collapsed" && display !== "expanded") return undefined;
  return choice ?? display === "collapsed";
}
