import type { Workspace, WorkspaceLeaf, WorkspaceParent } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentLeafIn, transferLeaf } from "../../src/leafTransfer";

vi.mock("../../src/viewState", () => ({ captureScroll: () => () => {} }));

class Parent {
  children: Leaf[] = [];
  insertChild(index: number, leaf: Leaf) {
    this.children.splice(index < 0 ? this.children.length : index, 0, leaf);
    leaf.parent = this;
  }
  removeChild(leaf: Leaf) {
    this.children = this.children.filter(l => l !== leaf);
    leaf.parent = null;
  }
}
class Leaf {
  parent: Parent | null = null;
  containerEl = { removeAttribute: vi.fn() };
  view = { getViewType: () => this.type, save: vi.fn(async () => {}) };
  detach = vi.fn();
  setViewState = vi.fn(async (state: { type: string }) => void (this.type = state.type));
  constructor(public activeTime = 0, public type = "markdown") {}
  getViewState = () => ({ type: this.type, state: { mode: "source" } });
  getEphemeralState = () => ({ scroll: 7 });
}

function setup() {
  const [group, popover] = [new Parent(), new Parent()];
  const [first, current, last, floating] = [new Leaf(1), new Leaf(3), new Leaf(2), new Leaf(9)];
  [first, current, last].forEach(leaf => group.insertChild(-1, leaf));
  popover.insertChild(0, floating);
  const newTab = new Leaf(0, "empty");
  const workspace = {
    getLeaf: vi.fn(() => newTab),
    setActiveLeaf: vi.fn(),
    iterateLeaves: (cb: (leaf: Leaf) => void) => [first, current, floating, last].forEach(cb),
  };
  const move = () =>
    transferLeaf(workspace as unknown as Workspace, floating as unknown as WorkspaceLeaf, {
      after: current as unknown as WorkspaceLeaf,
      home: popover as unknown as WorkspaceParent,
    });
  return { group, popover, first, current, last, floating, newTab, workspace, move };
}

afterEach(() => vi.restoreAllMocks());

describe("currentLeafIn", () => {
  it("finds the most recent leaf, ignoring popovers", () => {
    const { workspace, floating, current } = setup();
    const leaf = currentLeafIn(workspace as unknown as Workspace, {} as never, l => (l as unknown) === floating);
    expect(leaf).toBe(current);
  });
});

describe("transferLeaf", () => {
  it("moves the same leaf right after the current tab", async () => {
    const { move, floating, group, popover, first, current, last } = setup();
    expect(await move()).toBe(floating);
    expect(group.children).toEqual([first, current, floating, last]);
    expect(popover.children).toEqual([]);
  });

  it("puts the leaf back if it can't be added", async () => {
    const { move, group, popover, floating } = setup();
    group.insertChild = () => {
      throw new Error("no");
    };
    await expect(move()).rejects.toThrow("no");
    expect(popover.children).toEqual([floating]);
    expect(floating.parent).toBe(popover);
    expect(group.children).toHaveLength(3);
  });

  it("puts the leaf back if adding it silently did nothing", async () => {
    const { move, group, popover, floating } = setup();
    group.insertChild = () => {};
    await expect(move()).rejects.toThrow();
    expect(popover.children).toEqual([floating]);
  });

  it("reopens the saved view state if the private API is missing", async () => {
    const { move, group, floating, newTab } = setup();
    (group as { insertChild?: unknown }).insertChild = undefined;
    expect(await move()).toBe(newTab);
    expect(floating.view.save).toHaveBeenCalled();
    expect(newTab.setViewState).toHaveBeenCalledWith(
      { type: "markdown", state: { mode: "source" }, active: true },
      { scroll: 7 },
    );
  });

  it("closes the new tab and fails if reopening fails or saving is impossible", async () => {
    const { move, group, newTab, floating, workspace } = setup();
    (group as { insertChild?: unknown }).insertChild = undefined;
    newTab.setViewState.mockRejectedValueOnce(new Error("cannot open"));
    await expect(move()).rejects.toThrow("cannot open");
    expect(newTab.detach).toHaveBeenCalled();
    workspace.getLeaf.mockClear();
    floating.view.save.mockRejectedValueOnce(new Error("disk full"));
    await expect(move()).rejects.toThrow("disk full");
    expect(workspace.getLeaf).not.toHaveBeenCalled();
  });
});
