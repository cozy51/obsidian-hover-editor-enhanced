/**
 * Last used window size and position. Kept in the vault's local storage instead of data.json because they only make
 * sense for this device's screen, and would otherwise cause a sync on every resize.
 */
import type { App } from "obsidian";
import type { Point, Size } from "./utils/geometry";

export type SizeKind = "default" | "pdf";
export interface WindowMemory {
  sizes: { [K in SizeKind]?: Size };
  position?: Point;
}

const KEY = "hover-editor-enhanced-window";

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function parseWindowMemory(raw: unknown): WindowMemory {
  const memory: WindowMemory = { sizes: {} };
  const data = (raw ?? {}) as { sizes?: Partial<Record<SizeKind, Partial<Size>>>; position?: Partial<Point> };
  for (const kind of ["default", "pdf"] as const) {
    const { width, height } = data.sizes?.[kind] ?? {};
    if (isNumber(width) && isNumber(height) && width > 0 && height > 0) memory.sizes[kind] = { width, height };
  }
  const { left, top } = data.position ?? {};
  if (isNumber(left) && isNumber(top)) memory.position = { left, top };
  return memory;
}

export class WindowStore {
  private memory: WindowMemory;

  constructor(private app: App) {
    this.memory = parseWindowMemory(app.loadLocalStorage(KEY));
  }

  size(kind: SizeKind) {
    return this.memory.sizes[kind];
  }

  get position() {
    return this.memory.position;
  }

  save(position: Point, kind?: SizeKind, size?: Size) {
    this.memory.position = position;
    if (kind && size) this.memory.sizes[kind] = size;
    this.app.saveLocalStorage(KEY, this.memory);
  }
}
