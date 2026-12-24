import { describe, expect, it } from "vitest";
import { cascade, clampRect, inConvertZone, initialPoint, tileRects, toScreen } from "../../src/utils/geometry";

const bounds = { left: 40, top: 30, width: 1000, height: 600 };

describe("clampRect", () => {
  it("leaves windows alone that fit", () => {
    const rect = { left: 100, top: 100, width: 300, height: 200 };
    expect(clampRect(rect, bounds)).toEqual(rect);
  });
  it("moves windows back from every side", () => {
    const size = { width: 300, height: 200 };
    expect(clampRect({ left: -500, top: -500, ...size }, bounds)).toEqual({ left: 40, top: 30, ...size });
    expect(clampRect({ left: 5000, top: 5000, ...size }, bounds)).toEqual({ left: 740, top: 430, ...size });
  });
  it("shrinks windows that are too large", () => {
    expect(clampRect({ left: 0, top: 0, width: 9999, height: 9999 }, bounds)).toEqual(bounds);
  });
});

describe("initialPoint", () => {
  const size = { width: 400, height: 300 };
  it("computes the fixed positions", () => {
    expect(initialPoint("center", size, bounds)).toEqual({ left: 340, top: 180 });
    expect(initialPoint("left", size, bounds)).toEqual({ left: 50, top: 180 });
    expect(initialPoint("right", size, bounds)).toEqual({ left: 630, top: 180 });
  });
  it("leaves the mouse position alone, and falls back to it without a last position", () => {
    expect(initialPoint("mouse", size, bounds)).toBeNull();
    expect(initialPoint("last", size, bounds, null)).toBeNull();
  });
  it("keeps the last position on a smaller screen", () => {
    expect(initialPoint("last", size, bounds, { left: 3000, top: 100 })).toEqual({ left: 640, top: 100 });
  });
});

describe("cascade", () => {
  const size = { width: 400, height: 300 };
  it("avoids covering other windows", () => {
    const start = { left: 100, top: 100 };
    expect(cascade(start, size, bounds, [])).toEqual(start);
    expect(cascade(start, size, bounds, [start])).toEqual({ left: 128, top: 128 });
    expect(cascade(start, size, bounds, [start, { left: 128, top: 128 }])).toEqual({ left: 156, top: 156 });
  });
  it("terminates in a corner", () => {
    const corner = { left: 640, top: 330 };
    expect(cascade(corner, size, bounds, [corner, corner])).toEqual(corner);
  });
});

describe("tileRects", () => {
  it.each(["horizontal", "vertical"] as const)("covers the bounds without gaps (%s)", direction => {
    const rects = tileRects(3, bounds, direction);
    const [start, length] = direction === "horizontal" ? (["left", "width"] as const) : (["top", "height"] as const);
    expect(rects[0][start]).toBe(bounds[start]);
    rects.slice(1).forEach((rect, i) => expect(rect[start]).toBe(rects[i][start] + rects[i][length]));
    expect(rects.reduce((sum, rect) => sum + rect[length], 0)).toBe(bounds[length]);
  });
});

describe("toScreen", () => {
  it("applies the position of the window and the zoom", () => {
    const rect = { left: 10, top: 20, width: 100, height: 200 };
    expect(toScreen(rect, { left: 5, top: -1000 }, 1.5)).toEqual({ left: 20, top: -970, width: 150, height: 300 });
  });
});

describe("inConvertZone", () => {
  const content = { left: 100, top: 50, width: 1000, height: 600 };
  const at = (left: number, top: number) => inConvertZone({ left, top }, content);
  it("covers the area below the tab bar, and the middle", () => {
    expect(at(120, 100)).toBe(true);
    expect(at(1090, 200)).toBe(true);
    expect(at(600, 400)).toBe(true);
  });
  it("leaves the tab bar and the areas for splitting to Obsidian", () => {
    expect(at(600, 30)).toBe(false);
    expect(at(600, 60)).toBe(false);
    expect(at(150, 400)).toBe(false);
    expect(at(1050, 400)).toBe(false);
    expect(at(600, 600)).toBe(false);
    expect(at(50, 100)).toBe(false);
  });
});
