import { describe, expect, it } from "vitest";
import { appearanceStyle } from "../../src/appearance";
import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  normalizeSettings,
  resolveMaximizeAction,
} from "../../src/settings/model";
import { parseWindowMemory } from "../../src/windowStore";

describe("normalizeSettings", () => {
  it.each([null, undefined, [], "x", {}])("uses the defaults for %j", raw => {
    expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });
  it("defaults to Japanese and to converting to a tab", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ language: "ja", maximizeAction: "tab" });
  });
  it("takes over data of the original Hover Editor", () => {
    const original = { defaultMode: "match", autoPin: "always", initialWidth: "50vw", closeDelay: 0, blocks: "always" };
    expect(normalizeSettings(original)).toEqual({ ...DEFAULT_SETTINGS, ...original });
  });
  it("replaces invalid values, keeps unknown ones", () => {
    const raw = { language: "fr", triggerDelay: -1, closeDelay: "600", autoFocus: "yes", initialWidth: "", future: 1 };
    expect(normalizeSettings(raw)).toEqual({ ...DEFAULT_SETTINGS, future: 1 });
  });
  it("validates the appearance", () => {
    const appearance = {
      windowBackground: "red;}",
      titleBarText: "#AABBCC",
      borderWidth: 99,
      opacity: 0,
      fontSize: "9",
    };
    expect(normalizeSettings({ appearance }).appearance).toEqual({
      ...DEFAULT_APPEARANCE,
      titleBarText: "#AABBCC",
      borderWidth: 10,
      opacity: 20,
    });
  });
  it("never shares the default appearance object", () => {
    normalizeSettings({}).appearance.opacity = 50;
    expect(DEFAULT_APPEARANCE.opacity).toBeNull();
  });
});

describe("resolveMaximizeAction", () => {
  it("shift does the opposite of the setting", () => {
    expect(resolveMaximizeAction("tab", false)).toBe("tab");
    expect(resolveMaximizeAction("tab", true)).toBe("maximize");
    expect(resolveMaximizeAction("maximize", false)).toBe("maximize");
    expect(resolveMaximizeAction("maximize", true)).toBe("tab");
  });
});

describe("appearanceStyle", () => {
  it("is empty by default", () => {
    expect(appearanceStyle(DEFAULT_APPEARANCE)).toEqual({ vars: {}, classes: [] });
  });
  it("treats 0 as a value", () => {
    const { vars } = appearanceStyle({ ...DEFAULT_APPEARANCE, borderWidth: 0, borderRadius: 0, shadowStrength: 0 });
    expect(vars["--hee-border-width"]).toBe("0px");
    expect(vars["--he-popover-border-radius"]).toBe("0px");
    expect(vars["--hee-shadow"]).toBe("0 0px 0px rgba(0, 0, 0, 0)");
  });
});

describe("parseWindowMemory", () => {
  it("drops anything unusable", () => {
    expect(parseWindowMemory(null)).toEqual({ sizes: {} });
    const raw = { sizes: { default: { width: 5, height: "1" }, pdf: { width: 1, height: 2 } }, position: { left: 1 } };
    expect(parseWindowMemory(raw)).toEqual({ sizes: { pdf: { width: 1, height: 2 } } });
  });
});
