/**
 * Settings data model. This file must not import "obsidian" at runtime so that it can be unit tested.
 */
import type { Language } from "../i18n";

/** What the maximize button does on a plain click. Shift+click always does the other one. */
export type MaximizeAction = "tab" | "maximize";
/** How the properties of a note are shown when a Hover Editor opens. "obsidian": don't interfere. */
export type PropertiesDisplay = "collapsed" | "expanded" | "hidden" | "obsidian";
/** What a double click on the title bar does */
export type DoubleClickAction = "tab" | "minimize";
export type InitialPosition = "mouse" | "center" | "right" | "left" | "last";

/** `""` / `null` mean "not customized: follow the theme". */
export interface AppearanceSettings {
  windowBackground: string;
  titleBarBackground: string;
  titleBarText: string;
  borderColor: string;
  borderWidth: number | null;
  borderRadius: number | null;
  shadowStrength: number | null;
  fontSize: number | null;
  opacity: number | null;
}

export interface HoverEditorSettings {
  language: Language;
  maximizeAction: MaximizeAction;
  titleBarDoubleClick: DoubleClickAction;
  popOutOnDrag: boolean;
  dragTabToConvert: boolean;
  propertiesDisplay: PropertiesDisplay;
  initialPosition: InitialPosition;
  rememberSize: boolean;
  keepInViewport: boolean;
  appearance: AppearanceSettings;
  // settings shared with the original Hover Editor
  defaultMode: string;
  autoPin: string;
  triggerDelay: number;
  closeDelay: number;
  autoFocus: boolean;
  rollDown: boolean;
  snapToEdges: boolean;
  initialHeight: string;
  initialWidth: string;
  showViewHeader: boolean;
  imageZoom: boolean;
  hoverEmbeds: boolean;
  footnotes: "always" | "never";
  headings: "always" | "never";
  blocks: "always" | "never";
}

export const DEFAULT_APPEARANCE: Readonly<AppearanceSettings> = {
  windowBackground: "",
  titleBarBackground: "",
  titleBarText: "",
  borderColor: "",
  borderWidth: null,
  borderRadius: null,
  shadowStrength: null,
  fontSize: null,
  opacity: null,
};

export const DEFAULT_SETTINGS: Readonly<HoverEditorSettings> = {
  language: "ja",
  maximizeAction: "tab",
  titleBarDoubleClick: "tab",
  popOutOnDrag: true,
  dragTabToConvert: true,
  propertiesDisplay: "collapsed",
  initialPosition: "mouse",
  rememberSize: false,
  keepInViewport: true,
  appearance: DEFAULT_APPEARANCE,
  defaultMode: "preview",
  autoPin: "onMove",
  triggerDelay: 300,
  closeDelay: 600,
  autoFocus: true,
  rollDown: false,
  snapToEdges: false,
  initialHeight: "340px",
  initialWidth: "400px",
  showViewHeader: false,
  imageZoom: true,
  hoverEmbeds: false,
  footnotes: "never",
  headings: "always",
  blocks: "never",
};

/** Allowed range of the numeric appearance settings: [min, max, step] */
export const APPEARANCE_RANGES = {
  borderWidth: [0, 10, 1],
  borderRadius: [0, 30, 1],
  shadowStrength: [0, 100, 5],
  fontSize: [8, 32, 1],
  opacity: [20, 100, 5],
} as const;

export type NumericAppearanceKey = keyof typeof APPEARANCE_RANGES;
export type ColorAppearanceKey = Exclude<keyof AppearanceSettings, NumericAppearanceKey>;

const CHOICES: { [K in keyof HoverEditorSettings]?: readonly unknown[] } = {
  language: ["ja", "en"],
  maximizeAction: ["tab", "maximize"],
  titleBarDoubleClick: ["tab", "minimize"],
  propertiesDisplay: ["collapsed", "expanded", "hidden", "obsidian"],
  initialPosition: ["mouse", "center", "right", "left", "last"],
  defaultMode: ["preview", "source", "match"],
  autoPin: ["onMove", "always"],
  footnotes: ["always", "never"],
  headings: ["always", "never"],
  blocks: ["always", "never"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeAppearance(raw: unknown): AppearanceSettings {
  const result: AppearanceSettings = { ...DEFAULT_APPEARANCE };
  if (!isRecord(raw)) return result;
  for (const key of Object.keys(DEFAULT_APPEARANCE) as (keyof AppearanceSettings)[]) {
    const value = raw[key];
    if (isNumericKey(key)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        const [min, max] = APPEARANCE_RANGES[key];
        result[key] = Math.min(max, Math.max(min, value));
      }
    } else if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) {
      result[key] = value;
    }
  }
  return result;
}

function isNumericKey(key: keyof AppearanceSettings): key is NumericAppearanceKey {
  return key in APPEARANCE_RANGES;
}

/**
 * Merge saved data (from this plugin or from the original Hover Editor) with the defaults, replacing
 * anything invalid by its default. Unknown keys are kept, so that downgrading does not lose settings.
 */
export function normalizeSettings(raw: unknown): HoverEditorSettings {
  const source = isRecord(raw) ? raw : {};
  const result: Record<string, unknown> = { ...source };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof HoverEditorSettings)[]) {
    if (key === "appearance") continue;
    const fallback = DEFAULT_SETTINGS[key];
    const value = source[key];
    const choices = CHOICES[key];
    const valid = choices
      ? choices.includes(value)
      : typeof value === typeof fallback &&
        (typeof value !== "number" || (Number.isFinite(value) && value >= 0)) &&
        (typeof value !== "string" || value !== "");
    result[key] = valid ? value : fallback;
  }
  result.appearance = normalizeAppearance(source.appearance);
  return result as unknown as HoverEditorSettings;
}

/** Decide what a click on the maximize button does. */
export function resolveMaximizeAction(setting: MaximizeAction, shiftKey: boolean): MaximizeAction {
  if (!shiftKey) return setting;
  return setting === "tab" ? "maximize" : "tab";
}
