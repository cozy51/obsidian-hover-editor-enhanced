/**
 * Translates the appearance settings to CSS custom properties and marker classes on a single popover.
 *
 * Nothing is written to :root/body, so themes, snippets and Style Settings keep working, and a value that
 * isn't customized leaves no trace at all.
 */
import type { AppearanceSettings } from "./settings/model";

export interface AppearanceStyle {
  vars: Record<string, string>;
  classes: string[];
}

export function appearanceStyle(a: AppearanceSettings): AppearanceStyle {
  const vars: Record<string, string> = {};
  const classes: string[] = [];
  if (a.windowBackground) {
    classes.push("hee-custom-background");
    vars["--hee-window-background"] = a.windowBackground;
    vars["--background-primary"] = a.windowBackground;
    vars["--canvas-background"] = a.windowBackground;
  }
  if (a.titleBarBackground) {
    for (const state of ["active", "inactive", "active-pinned", "inactive-pinned"])
      vars[`--he-title-bar-${state}-bg`] = a.titleBarBackground;
  }
  if (a.titleBarText) {
    for (const part of ["active-fg", "inactive-fg", "active-action", "inactive-action"])
      vars[`--he-title-bar-${part}`] = a.titleBarText;
  }
  if (a.borderColor || a.borderWidth !== null) {
    // The border is drawn as a shadow ring, so it never changes the size calculations of the window
    classes.push("hee-custom-border");
    vars["--hee-border-width"] = `${a.borderWidth ?? 1}px`;
    if (a.borderColor) vars["--hee-border-color"] = a.borderColor;
  }
  if (a.shadowStrength !== null) {
    classes.push("hee-custom-shadow");
    const s = a.shadowStrength / 100;
    vars["--hee-shadow"] = `0 ${Math.round(16 * s)}px ${Math.round(48 * s)}px rgba(0, 0, 0, ${+(0.7 * s).toFixed(3)})`;
  }
  if (a.borderRadius !== null) vars["--he-popover-border-radius"] = `${a.borderRadius}px`;
  if (a.fontSize !== null) {
    classes.push("hee-custom-font-size");
    vars["--hee-font-size"] = `${a.fontSize}px`;
    vars["--font-text-size"] = `${a.fontSize}px`;
  }
  if (a.opacity !== null) {
    classes.push("hee-custom-opacity");
    vars["--hee-opacity"] = String(a.opacity / 100);
  }
  return { vars, classes };
}

const applied = new WeakMap<HTMLElement, AppearanceStyle>();

/** Apply to one popover, undoing whatever a previous call set. */
export function applyAppearance(el: HTMLElement, settings: AppearanceSettings) {
  const previous = applied.get(el);
  if (previous) {
    Object.keys(previous.vars).forEach(name => el.style.removeProperty(name));
    el.classList.remove(...previous.classes);
  }
  const next = appearanceStyle(settings);
  for (const [name, value] of Object.entries(next.vars)) el.style.setProperty(name, value);
  el.classList.add(...next.classes);
  applied.set(el, next);
}
