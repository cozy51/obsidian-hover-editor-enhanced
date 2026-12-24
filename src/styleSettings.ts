/**
 * Style Settings (the plugin) reads YAML from a "@settings" CSS comment. It is generated here rather than kept
 * in styles.css so that its texts come from the shared translations and follow the plugin's language setting.
 */
import { t, TranslationKey } from "./i18n";

const STYLE_ID = "hover-editor-enhanced-style-settings";

type Entry =
  | { type: "heading"; id: string; title: TranslationKey; level: 1 | 2 }
  | { type: "color"; id: string; title: TranslationKey }
  | { type: "text"; id: string; title: TranslationKey; default: string };

// The section id and variable names are those of the original plugin, so existing Style Settings values still apply
const SECTION_ID = "hover-editor";
const ENTRIES: Entry[] = [
  { type: "heading", id: "titlebar-heading", title: "style.titlebar", level: 1 },
  { type: "heading", id: "titlebar-colors-heading", title: "style.colors", level: 2 },
  { type: "color", id: "he-title-bar-active-bg", title: "style.activeBg" },
  { type: "color", id: "he-title-bar-inactive-bg", title: "style.inactiveBg" },
  { type: "color", id: "he-title-bar-active-pinned-bg", title: "style.activePinnedBg" },
  { type: "color", id: "he-title-bar-inactive-pinned-bg", title: "style.inactivePinnedBg" },
  { type: "color", id: "he-title-bar-active-fg", title: "style.activeFg" },
  { type: "color", id: "he-title-bar-inactive-fg", title: "style.inactiveFg" },
  { type: "heading", id: "titlebar-action-heading", title: "style.icons", level: 2 },
  { type: "color", id: "he-title-bar-inactive-action", title: "style.inactiveAction" },
  { type: "color", id: "he-title-bar-active-action", title: "style.activeAction" },
  { type: "heading", id: "titlebar-text-heading", title: "style.text", level: 2 },
  { type: "text", id: "he-title-bar-font-size", title: "style.fontSize", default: "15px" },
  { type: "text", id: "he-title-bar-height", title: "style.height", default: "28px" },
];

export function styleSettingsCss(): string {
  const lines = ["/* @settings", "", "name: Hover Editor Enhanced", `id: ${SECTION_ID}`, "settings:"];
  for (const entry of ENTRIES) {
    lines.push("    -", `        id: ${entry.id}`, `        title: ${JSON.stringify(t(entry.title))}`);
    if (entry.type === "heading") {
      lines.push("        type: heading", `        level: ${entry.level}`, "        collapsed: true");
    } else if (entry.type === "color") {
      lines.push("        type: variable-themed-color", "        format: hex");
      lines.push("        default-light: '#'", "        default-dark: '#'");
    } else {
      lines.push("        type: variable-text", `        description: ${JSON.stringify(t("style.css"))}`);
      lines.push(`        default: ${entry.default}`);
    }
  }
  return lines.join("\n") + "\n*/";
}

export function installStyleSettings(doc: Document) {
  let el = doc.getElementById(STYLE_ID);
  if (!el) {
    el = doc.createElement("style");
    el.id = STYLE_ID;
    doc.head.appendChild(el);
  }
  el.textContent = styleSettingsCss();
}

export function removeStyleSettings(doc: Document) {
  doc.getElementById(STYLE_ID)?.remove();
}
