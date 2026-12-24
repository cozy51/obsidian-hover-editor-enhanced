import { describe, expect, it } from "vitest";
import { hasPropertiesFold, initiallyCollapsed, withPropertiesFold } from "../../src/utils/folds";

describe("properties fold", () => {
  const heading = { from: 5, to: 9 };
  it("is recognized by its first line", () => {
    expect(hasPropertiesFold(null)).toBe(false);
    expect(hasPropertiesFold({ folds: [heading], lines: 10 })).toBe(false);
    expect(hasPropertiesFold({ folds: [{ from: 0, to: 0 }, heading], lines: 10 })).toBe(true);
  });
  it("is replaced without touching other folds or the original", () => {
    const info = { folds: [{ from: 0, to: 3 }, heading], lines: 10 };
    expect(withPropertiesFold(info, false, 1)).toEqual({ folds: [heading], lines: 10 });
    expect(withPropertiesFold({ folds: [heading], lines: 10 }, true, 1).folds).toEqual([{ from: 0, to: 0 }, heading]);
    expect(withPropertiesFold(null, true, 7)).toEqual({ folds: [{ from: 0, to: 0 }], lines: 7 });
    expect(info.folds).toHaveLength(2);
  });
});

describe("initiallyCollapsed", () => {
  it("follows the setting until the user decides otherwise", () => {
    expect(initiallyCollapsed("collapsed", undefined)).toBe(true);
    expect(initiallyCollapsed("expanded", undefined)).toBe(false);
    expect(initiallyCollapsed("collapsed", false)).toBe(false);
    expect(initiallyCollapsed("expanded", true)).toBe(true);
  });
  it("doesn't interfere when hidden or following Obsidian", () => {
    expect(initiallyCollapsed("hidden", true)).toBeUndefined();
    expect(initiallyCollapsed("obsidian", undefined)).toBeUndefined();
  });
});
