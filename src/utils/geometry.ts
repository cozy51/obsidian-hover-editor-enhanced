/** Pure window geometry helpers (no DOM access, unit tested). */
import type { InitialPosition } from "../settings/model";

export interface Size {
  width: number;
  height: number;
}
export interface Point {
  left: number;
  top: number;
}
export interface Rect extends Size, Point {}

export type TileDirection = "horizontal" | "vertical";

/** Gap between a window and the edge it is placed against */
export const EDGE_MARGIN = 10;
const CASCADE_STEP = 28;

/** Shrink and move `rect` so that it lies completely within `bounds`. */
export function clampRect(rect: Rect, bounds: Rect): Rect {
  const width = Math.min(rect.width, bounds.width);
  const height = Math.min(rect.height, bounds.height);
  return {
    width,
    height,
    left: Math.max(bounds.left, Math.min(rect.left, bounds.left + bounds.width - width)),
    top: Math.max(bounds.top, Math.min(rect.top, bounds.top + bounds.height - height)),
  };
}

/** Convert from the coordinates of a page to those of the screen. `frame` is the position of the page on the screen. */
export function toScreen(rect: Rect, frame: Point, zoom: number): Rect {
  return {
    left: Math.round(frame.left + rect.left * zoom),
    top: Math.round(frame.top + rect.top * zoom),
    width: Math.round(rect.width * zoom),
    height: Math.round(rect.height * zoom),
  };
}

/** Distance to the tab bar, so that reordering tabs with an unsteady hand doesn't convert them */
const TAB_BAR_MARGIN = 20;

/** Whether a tab dropped at `point` of the content of its own tab group becomes a Hover Editor: see src/tabDrag.ts */
export function inConvertZone(point: Point, content: Rect): boolean {
  const x = (point.left - content.left) / content.width;
  const y = (point.top - content.top) / content.height;
  if (!(x >= 0 && x <= 1 && y <= 1) || point.top - content.top < TAB_BAR_MARGIN) return false;
  return y < 0.35 || (y < 0.67 && x > 0.33 && x < 0.67);
}

/** Where to put a new window, or null if it should stay near the mouse. */
export function initialPoint(mode: InitialPosition, size: Size, bounds: Rect, last?: Point | null): Point | null {
  const centerTop = bounds.top + (bounds.height - size.height) / 2;
  let point: Point;
  switch (mode) {
    case "center":
      point = { left: bounds.left + (bounds.width - size.width) / 2, top: centerTop };
      break;
    case "left":
      point = { left: bounds.left + EDGE_MARGIN, top: centerTop };
      break;
    case "right":
      point = { left: bounds.left + bounds.width - size.width - EDGE_MARGIN, top: centerTop };
      break;
    case "last":
      if (!last) return null;
      point = last;
      break;
    default:
      return null;
  }
  const { left, top } = clampRect({ ...size, ...point }, bounds);
  return { left: Math.round(left), top: Math.round(top) };
}

/** Shift a window diagonally while it would exactly cover one of the `others`. */
export function cascade(point: Point, size: Size, bounds: Rect, others: Point[]): Point {
  let current = point;
  for (let i = 0; i < others.length; i++) {
    if (!others.some(o => Math.abs(o.left - current.left) < 8 && Math.abs(o.top - current.top) < 8)) break;
    const next = { left: current.left + CASCADE_STEP, top: current.top + CASCADE_STEP };
    const clamped = clampRect({ ...size, ...next }, bounds);
    if (clamped.left === current.left && clamped.top === current.top) break;
    current = { left: clamped.left, top: clamped.top };
  }
  return current;
}

/** Split `bounds` into `count` equal cells, side by side ("horizontal") or on top of each other ("vertical"). */
export function tileRects(count: number, bounds: Rect, direction: TileDirection): Rect[] {
  return Array.from({ length: count }, (_, i) => {
    if (direction === "horizontal") {
      const start = Math.round((bounds.width * i) / count);
      const end = Math.round((bounds.width * (i + 1)) / count);
      return { left: bounds.left + start, top: bounds.top, width: end - start, height: bounds.height };
    }
    const start = Math.round((bounds.height * i) / count);
    const end = Math.round((bounds.height * (i + 1)) / count);
    return { left: bounds.left, top: bounds.top + start, width: bounds.width, height: end - start };
  });
}
