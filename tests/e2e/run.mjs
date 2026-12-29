/**
 * End-to-end tests against a real Obsidian (Linux; needs xvfb-run unless DISPLAY is set).
 *
 *   pnpm build && OBSIDIAN_BIN=/path/to/obsidian pnpm test:e2e
 *
 * E2E_SHARD=1/3 runs only every third test, so that several processes can share the work.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch } from "./obsidian.mjs";

const bin = process.env.OBSIDIAN_BIN;
if (!bin) {
  console.error("Set OBSIDIAN_BIN to the Obsidian executable");
  process.exit(2);
}
const dist = path.resolve("dist");
const ID = "hover-editor-enhanced";
const cmd = name => `${ID}:${name}`;

let session = await launch({ bin, plugins: [dist] });
let { page } = session;
const results = [];

const [shard, shards] = (process.env.E2E_SHARD ?? "1/1").split("/").map(Number);
let index = 0;

async function test(name, run) {
  if (index++ % shards !== shard - 1) return;
  try {
    // start from a single "Home" tab and no popovers
    await page.evaluate(async id => {
      const plugin = app.plugins.plugins[id];
      plugin.activePopovers.forEach(he => he.hide());
      [...app.workspace.floatingSplit.children].forEach(w => w.close());
      const leaves = [];
      app.workspace.iterateRootLeaves(l => void leaves.push(l));
      leaves.slice(1).forEach(l => l.detach());
      leaves[0].detach();
      await sleep(150);
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getAbstractFileByPath("Home.md"), { state: { mode: "preview" } });
      app.workspace.setActiveLeaf(leaf, { focus: true });
      await sleep(150);
    }, ID);
    await page.mouse.move(5, 5);
    await run();
    results.push(true);
    console.log(`ok   ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL ${name}\n     ${String(e.stack ?? e).split("\n").slice(0, 8).join("\n     ")}`);
  }
}

const command = name => page.evaluate(id => app.commands.executeCommandById(id), cmd(name));
const wait = ms => page.waitForTimeout(ms);
const popovers = () => page.locator(".popover.hover-editor");

/** Open a file in a new popover through the file's own leaf, like the commands do */
async function open(file, state) {
  await page.evaluate(
    async ([id, file, state]) => {
      const plugin = app.plugins.plugins[id];
      const leaf = plugin.spawnPopover(undefined, () => app.workspace.setActiveLeaf(leaf, { focus: true }));
      await leaf.openFile(app.vault.getAbstractFileByPath(file), state);
      window.testLeaf = leaf;
      window.testView = leaf.view;
      await sleep(700);
    },
    [ID, file, state],
  );
}
const hover = async file => {
  await page.mouse.move(5, 5);
  await page.locator(`.workspace-split.mod-root a.internal-link[data-href="${file}"]`).hover();
  await popovers().first().waitFor({ state: "visible" });
  await wait(700);
};
const setting = patch =>
  page.evaluate(
    async ([id, patch]) => {
      const plugin = app.plugins.plugins[id];
      Object.assign(plugin.settings, patch);
      await plugin.saveSettings();
      plugin.activePopovers.forEach(he => he.updateControls());
      plugin.updateAppearance();
    },
    [ID, patch],
  );
const tabs = () =>
  page.evaluate(() => {
    const list = [];
    app.workspace.iterateRootLeaves(l => {
      if (l.containerEl.closest(".hover-popover")) return;
      const active = l === app.workspace.activeLeaf;
      list.push((active ? "*" : "") + (l.view.file?.path ?? l.getViewState().state?.file ?? l.view.getViewType()));
    });
    return list;
  });
const maximize = options => page.locator(".popover.hover-editor .mod-maximize").last().click(options);

await test("click: converts to a new active tab, keeps the original tab, closes the popover", async () => {
  await open("Long.md");
  await maximize();
  await wait(300);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
  assert.equal(await popovers().count(), 0);
  assert.equal(await page.evaluate(() => app.workspace.activeLeaf.view === window.testView), true, "same view instance");
  assert.equal(
    await page.evaluate(() => {
      const group = app.workspace.activeLeaf.parent;
      return group.children.length === 2 && group.containerEl.closest(".mod-root") !== null;
    }),
    true,
    "in the current tab group",
  );
});

await test("hover preview (not pinned) converts too", async () => {
  await hover("Long");
  await maximize();
  await wait(900);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
  assert.equal(await popovers().count(), 0);
});

await test("shift+click: maximizes and restores the floating window", async () => {
  await open("Long.md");
  const before = await popovers().boundingBox();
  await maximize({ modifiers: ["Shift"] });
  await wait(200);
  const maximized = await popovers().boundingBox();
  const { innerWidth, innerHeight } = await page.evaluate(() => ({ innerWidth, innerHeight }));
  assert.ok(maximized.width > innerWidth - 60 && maximized.height > innerHeight - 60, JSON.stringify(maximized));
  await maximize({ modifiers: ["Shift"] });
  await wait(200);
  assert.deepEqual(await popovers().boundingBox(), before);
  assert.deepEqual(await tabs(), ["Home.md"]);
});

await test("setting reverses the button, its icon and tooltip", async () => {
  await open("Long.md");
  const look = () => page.locator(".hover-editor .mod-maximize").evaluate(el => [el.ariaLabel, el.innerHTML]);
  const tab = await look();
  await setting({ maximizeAction: "maximize" });
  const max = await look();
  assert.match(tab[0], /^新規タブに変換/);
  assert.match(max[0], /^最大化/);
  assert.notEqual(tab[1], max[1]);
  assert.ok(tab[1].includes("<svg") && max[1].includes("<svg"));
  await maximize();
  await wait(200);
  assert.match((await look())[0], /^元のサイズに戻す/);
  await maximize({ modifiers: ["Shift"] });
  await wait(300);
  await setting({ maximizeAction: "tab" });
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
});

await test("editing: mode, cursor, scroll, undo history and unsaved text survive", async () => {
  await open("Long.md", { state: { mode: "source" } });
  await page.evaluate(() => {
    const { editor } = window.testView;
    editor.setCursor({ line: 150, ch: 3 });
    editor.scrollIntoView({ from: { line: 150, ch: 0 }, to: { line: 150, ch: 0 } }, true);
  });
  await wait(200);
  const scroll = () => page.evaluate(() => window.testView.currentMode.getScroll());
  const before = await scroll();
  await page.keyboard.type("UNSAVED");
  await maximize();
  await wait(1000);
  const after = await page.evaluate(() => {
    const view = app.workspace.activeLeaf.view;
    return { mode: view.getMode(), cursor: view.editor.getCursor(), line: view.editor.getLine(150), focus: view.editor.hasFocus() };
  });
  assert.equal(after.mode, "source");
  assert.deepEqual(after.cursor, { line: 150, ch: 10 });
  assert.ok(after.line.includes("UNSAVED"));
  assert.equal(after.focus, true);
  assert.ok(Math.abs((await scroll()) - before) < 3, `scroll ${before} -> ${await scroll()}`);
  await wait(2500);
  assert.ok(fs.readFileSync(path.join(session.vault, "Long.md"), "utf8").includes("UNSAVED"), "written to disk");
  await page.evaluate(() => app.workspace.activeLeaf.view.editor.undo());
  assert.ok(!(await page.evaluate(() => app.workspace.activeLeaf.view.editor.getLine(150))).includes("UNSAVED"));
});

await test("reading view: mode and scroll survive", async () => {
  await open("Long.md", { state: { mode: "preview" } });
  await page.evaluate(() => window.testView.currentMode.applyScroll(120));
  await wait(500);
  await maximize();
  await wait(1000);
  const [mode, scroll] = await page.evaluate(() => {
    const { view } = app.workspace.activeLeaf;
    return [view.getMode(), view.currentMode.getScroll()];
  });
  assert.equal(mode, "preview");
  assert.ok(Math.abs(scroll - 120) < 3, `scroll ${scroll}`);
});

for (const [file, type] of [["Doc.pdf", "pdf"], ["Pic.png", "image"], ["Table.base", "bases"], ["Board.canvas", "canvas"]]) {
  await test(`converts ${type}`, async () => {
    await hover(file);
    if (type === "pdf") await wait(1500);
    await maximize();
    await wait(1000);
    assert.deepEqual(await tabs(), ["Home.md", "*" + file]);
    assert.equal(await popovers().count(), 0);
    const [viewType, w, h] = await page.evaluate(() => {
      const { view } = app.workspace.activeLeaf;
      return [view.getViewType(), view.contentEl.clientWidth, view.contentEl.clientHeight];
    });
    assert.equal(viewType, type);
    assert.ok(w > 500 && h > 500, `${w}x${h}`);
  });
}

await test("PDF: page survives", async () => {
  await open("Doc.pdf");
  await wait(1500);
  const topPage = () =>
    page.evaluate(() => {
      const scroller = window.testView.containerEl.querySelector(".pdf-viewer-container");
      const { top } = scroller.getBoundingClientRect();
      const found = [...scroller.querySelectorAll(".page")].find(p => p.getBoundingClientRect().bottom > top + 1);
      return found?.dataset.pageNumber;
    });
  await page.evaluate(() => {
    const scroller = window.testView.containerEl.querySelector(".pdf-viewer-container");
    const { top } = scroller.getBoundingClientRect();
    scroller.scrollTop += scroller.querySelector('[data-page-number="7"]').getBoundingClientRect().top - top + 30;
  });
  await wait(300);
  assert.equal(await topPage(), "7");
  await maximize();
  await wait(1500);
  assert.equal(await topPage(), "7");
});

await test("empty and not yet created notes convert, and can still be created", async () => {
  await hover("Missing note");
  await maximize();
  await wait(400);
  assert.equal(await popovers().count(), 0);
  await page.locator(".mod-root .empty-state-action").last().click();
  await wait(700);
  assert.deepEqual(await tabs(), ["Home.md", "*Missing note.md"]);
});

await test("several popovers: only the clicked one converts, next to the current tab", async () => {
  await open("Long.md");
  await page.mouse.move(5, 5);
  await open("Table.base");
  assert.equal(await popovers().count(), 2);
  await page.evaluate(() => {
    const [a, b] = app.plugins.plugins["hover-editor-enhanced"].activePopovers;
    a.setRect({ left: 60, top: 60 });
    b.setRect({ left: 700, top: 60 });
  });
  await page.locator(".popover.hover-editor .mod-maximize").first().click();
  await wait(400);
  assert.equal(await popovers().count(), 1);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
});

await test("a popover with a split converts all of its views", async () => {
  await open("Long.md");
  await page.evaluate(async () => {
    const leaf = app.workspace.createLeafBySplit(window.testLeaf);
    await leaf.openFile(app.vault.getAbstractFileByPath("Table.base"));
    app.workspace.setActiveLeaf(window.testLeaf);
    await sleep(200);
  });
  await maximize();
  await wait(500);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md", "Table.base"]);
  assert.equal(await popovers().count(), 0);
});

await test("command works without view header, menu and focus", async () => {
  await open("Long.md");
  assert.equal(await page.locator(".hover-editor.show-navbar").count(), 0);
  await page.evaluate(() => {
    let root;
    app.workspace.iterateRootLeaves(l => void (l.containerEl.closest(".hover-popover") || (root = l)));
    app.workspace.setActiveLeaf(root, { focus: true });
  });
  assert.equal(await command("convert-active-popover-to-tab"), true);
  await wait(400);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
  const available = await page.evaluate(id => app.commands.commands[id].checkCallback(true), cmd("convert-active-popover-to-tab"));
  assert.equal(available, false, "unavailable without a popover");
});

await test("a user-assigned hotkey converts", async () => {
  await page.evaluate(id => {
    app.hotkeyManager.setHotkeys(id, [{ modifiers: ["Mod", "Alt"], key: "9" }]);
    app.hotkeyManager.bake?.();
  }, cmd("convert-active-popover-to-tab"));
  await open("Long.md");
  await page.keyboard.press("Control+Alt+9");
  await wait(400);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
});

await test("failure: popover and content stay, a notice is shown", async () => {
  await open("Long.md");
  await page.evaluate(() => {
    let root;
    app.workspace.iterateRootLeaves(l => void (l.containerEl.closest(".hover-popover") || (root = l)));
    window.testGroup = root.parent;
    window.testGroup.insertChild = () => {
      throw new Error("simulated failure");
    };
  });
  await maximize();
  await wait(700);
  await page.evaluate(() => delete window.testGroup.insertChild);
  assert.equal(await popovers().count(), 1);
  assert.equal(await page.locator(".hover-editor .workspace-leaf").count(), 1);
  assert.deepEqual(await tabs(), ["Home.md"]);
  assert.ok((await page.locator(".notice").allInnerTexts()).some(text => text.includes("新規タブへの変換に失敗")));
  await maximize(); // and it can be tried again
  await wait(400);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
});

await test("fallback without the private API reopens the view in a tab", async () => {
  await open("Long.md", { state: { mode: "source" } });
  await page.evaluate(() => {
    window.testView.editor.setCursor({ line: 100, ch: 2 });
    let root;
    app.workspace.iterateRootLeaves(l => void (l.containerEl.closest(".hover-popover") || (root = l)));
    window.testParent = window.testLeaf.parent;
    window.testParent.removeChild = undefined; // shadows the method
    setTimeout(() => delete window.testParent.removeChild, 5);
  });
  await page.evaluate(() => {
    window.testParent.removeChild = undefined;
    const he = app.plugins.plugins["hover-editor-enhanced"].activePopovers[0];
    const done = app.plugins.plugins["hover-editor-enhanced"].convertPopoverToTab(he);
    // needed again to close the popover
    return Promise.resolve().then(() => Promise.resolve()).then(() => delete window.testParent.removeChild).then(() => done);
  });
  await wait(600);
  const [mode, cursor] = await page.evaluate(() => {
    const { view } = app.workspace.activeLeaf;
    return [view.getMode(), view.editor.getCursor()];
  });
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
  assert.equal(await popovers().count(), 0);
  assert.equal(mode, "source");
  assert.deepEqual(cursor, { line: 100, ch: 2 });
});

await test("pane -> popover -> dock command", async () => {
  await page.evaluate(async () => {
    await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Long.md"));
    await sleep(200);
  });
  await command("convert-active-pane-to-popover");
  await wait(900);
  assert.deepEqual(await tabs(), ["Home.md"]);
  assert.equal(await popovers().count(), 1);
  await command("dock-active-popover-to-workspace");
  await wait(400);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
  assert.equal(await popovers().count(), 0);
});

await test("more options menu: visible with many header buttons, and opens", async () => {
  await open("Long.md");
  await page.evaluate(() => {
    for (let i = 0; i < 16; i++) window.testView.addAction("star", "Extra " + i, () => {});
  });
  await page.locator(".mod-show-navbar").click();
  await wait(400);
  const box = await popovers().boundingBox();
  const button = page.locator(".hover-editor .view-actions > *").last();
  const buttonBox = await button.boundingBox();
  assert.ok(buttonBox.x >= box.x && buttonBox.x + buttonBox.width <= box.x + box.width, "inside of the popover");
  await button.click();
  await page.locator(".menu").waitFor({ state: "visible" });
  const text = await page.locator(".menu").innerText();
  assert.ok(text.includes("Hover Editorをワークスペースに移動"), text);
  await page.keyboard.press("Escape");
});

await test("native menus: an unpinned popover stays open while the menu is showing", async () => {
  await hover("Long");
  const count = await page.evaluate(async () => {
    const he = app.plugins.plugins["hover-editor-enhanced"].activePopovers[0];
    // A native menu has no DOM; simulate that by not letting the menu's element be found
    const he2 = he;
    he2.onMenuOpen();
    he2.onHover = he2.onTarget = false;
    he2.transition();
    await sleep(900);
    const open = document.querySelectorAll(".hover-editor").length;
    he2.onMenuClose();
    await sleep(900);
    return [open, document.querySelectorAll(".hover-editor").length];
  });
  assert.deepEqual(count, [1, 0]);
});

await test("menu open/close is tracked", async () => {
  await hover("Long");
  await page.locator(".mod-show-navbar").click();
  await wait(300);
  await page.locator(".hover-editor .view-actions > *").last().click();
  await wait(200);
  const menus = () => page.evaluate(() => app.plugins.plugins["hover-editor-enhanced"].activePopovers[0].openMenus);
  assert.equal(await menus(), 1);
  await page.keyboard.press("Escape");
  await wait(200);
  assert.equal(await menus(), 0);
});

await test("tile and close all", async () => {
  for (const file of ["Long.md", "Table.base", "Board.canvas"]) await open(file);
  await command("tile-popovers-horizontally");
  await wait(300);
  const boxes = async () => Promise.all((await popovers().all()).map(p => p.boundingBox()));
  let list = (await boxes()).sort((a, b) => a.x - b.x);
  assert.equal(list.length, 3);
  assert.ok(list.every((b, i) => b.y === list[0].y && (!i || Math.abs(list[i - 1].x + list[i - 1].width - b.x) < 2)));
  await command("tile-popovers-vertically");
  await wait(300);
  list = (await boxes()).sort((a, b) => a.y - b.y);
  assert.ok(list.every((b, i) => b.x === list[0].x && (!i || Math.abs(list[i - 1].y + list[i - 1].height - b.y) < 2)));
  await command("close-all-popovers");
  await wait(300);
  assert.equal(await popovers().count(), 0);
});

await test("initial positions, and staying on screen", async () => {
  const { innerWidth, innerHeight } = await page.evaluate(() => ({ innerWidth, innerHeight }));
  const at = async position => {
    await setting({ initialPosition: position });
    await open("Long.md");
    const box = await popovers().last().boundingBox();
    await command("close-all-popovers");
    await wait(150);
    return box;
  };
  const center = await at("center");
  assert.ok(Math.abs(center.x + center.width / 2 - innerWidth / 2) < 40, JSON.stringify(center));
  const left = await at("left");
  assert.ok(left.x < 80, JSON.stringify(left));
  const right = await at("right");
  assert.ok(Math.abs(right.x + right.width - innerWidth) < 20, JSON.stringify(right));
  await setting({ initialPosition: "mouse" });
  await open("Long.md");
  await page.evaluate(() => {
    const he = app.plugins.plugins["hover-editor-enhanced"].activePopovers[0];
    he.setRect({ left: 5000, top: 5000 });
    he.keepInViewport();
  });
  const box = await popovers().boundingBox();
  assert.ok(box.x + box.width <= innerWidth && box.y + box.height <= innerHeight, JSON.stringify(box));
});

await test("size and position are remembered after dragging", async () => {
  await setting({ rememberSize: true, initialPosition: "last" });
  await open("Long.md");
  const drag = async (locator, dx, dy) => {
    const b = await page.locator(locator).boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
    await wait(200);
  };
  await page.evaluate(() => app.plugins.plugins["hover-editor-enhanced"].activePopovers[0].setRect({ left: 200, top: 150 }));
  await drag(".hover-editor .resize-handle.bottom-right", 130, 90);
  await drag(".hover-editor .popover-title", 60, 40);
  const moved = await popovers().boundingBox();
  assert.ok(moved.width > 500 && moved.x > 240, JSON.stringify(moved));
  await command("close-all-popovers");
  await wait(200);
  await open("Long.md");
  const reopened = await popovers().boundingBox();
  for (const key of ["x", "y", "width", "height"])
    assert.ok(Math.abs(moved[key] - reopened[key]) < 3, `${key}: ${moved[key]} -> ${reopened[key]}`);
  await setting({ rememberSize: false, initialPosition: "mouse" });
});

await test("appearance applies at once and resets without a trace", async () => {
  await open("Long.md", { state: { mode: "source" } });
  const style = () => popovers().getAttribute("style");
  const before = await style();
  const unset = await page.evaluate(id => ({ ...app.plugins.plugins[id].settings.appearance }), ID);
  await setting({
    appearance: {
      windowBackground: "#112233", titleBarBackground: "#445566", titleBarText: "#ffeedd", borderColor: "#ff0000",
      borderWidth: 3, borderRadius: 12, shadowStrength: 60, fontSize: 22, opacity: 80,
    },
  });
  await wait(400);
  const css = await page.evaluate(() => {
    const he = document.querySelector(".hover-editor");
    const get = (selector, property) => getComputedStyle(selector ? he.querySelector(selector) : he)[property];
    return {
      background: get(".view-content", "backgroundColor"),
      title: get(".popover-titlebar", "backgroundColor"),
      text: get(".popover-title", "color"),
      shadow: get("", "boxShadow"),
      radius: get("", "borderTopLeftRadius"),
      opacity: get("", "opacity"),
      font: get(".cm-line:not(.HyperMD-header)", "fontSize"),
    };
  });
  assert.equal(css.background, "rgb(17, 34, 51)");
  assert.equal(css.title, "rgb(68, 85, 102)");
  assert.equal(css.text, "rgb(255, 238, 221)");
  assert.match(css.shadow, /^rgb\(255, 0, 0\) 0px 0px 0px 3px, /);
  assert.equal(css.radius, "12px");
  assert.equal(css.opacity, "0.8");
  assert.equal(css.font, "22px");
  await setting({ appearance: unset });
  assert.equal(await style(), before);
  assert.doesNotMatch(await popovers().getAttribute("class"), /hee-custom/);
});

await test("settings tab: Japanese by default, switches to English and back", async () => {
  // Newer versions show the settings in a window of their own, so go through the tab's element
  const names = () =>
    page.evaluate(() =>
      [...app.setting.activeTab.containerEl.querySelectorAll(".setting-item-name")].map(el => el.textContent),
    );
  const selectLanguage = language =>
    page.evaluate(language => {
      const select = app.setting.activeTab.containerEl.querySelector("select");
      select.value = language;
      select.dispatchEvent(new Event("change"));
    }, language);
  await page.evaluate(id => {
    app.setting.open();
    app.setting.openTabById(id);
  }, ID);
  await wait(400);
  const ja = await names();
  assert.ok(ja.includes("最大化ボタンの動作") && ja.includes("ウィンドウ背景色"), ja.join());
  await selectLanguage("en");
  await wait(300);
  const en = await names();
  assert.ok(en.includes("Maximize button action"), en.join());
  assert.equal(en.length, ja.length);
  assert.ok(en.every(name => !/[ぁ-んァ-ヶ]/.test(name) || name.startsWith("言語")));
  const commandName = () => page.evaluate(id => app.commands.commands[id].name, cmd("convert-active-popover-to-tab"));
  assert.equal(await commandName(), "Hover Editor Enhanced: Convert active Hover Editor to new tab");
  await selectLanguage("ja");
  await wait(300);
  assert.equal(await commandName(), "Hover Editor Enhanced: アクティブなHover Editorを新規タブに変換");
  await page.evaluate(() => app.setting.close());
});

await test("closed and converted popovers are garbage collected", async () => {
  await page.evaluate(async id => {
    const plugin = app.plugins.plugins[id];
    window.testRefs = [];
    for (let i = 0; i < 6; i++) {
      const leaf = plugin.spawnPopover(undefined, () => app.workspace.setActiveLeaf(leaf, { focus: true }));
      await leaf.openFile(app.vault.getAbstractFileByPath("Home.md"));
      await sleep(450);
      const [he] = plugin.activePopovers;
      window.testRefs.push(new WeakRef(he));
      if (i % 2) await plugin.convertPopoverToTab(he);
      else he.hide();
      await sleep(150);
    }
    await sleep(1000);
  }, ID);
  const cdp = await page.context().newCDPSession(page);
  for (let i = 0; i < 3; i++) {
    await cdp.send("HeapProfiler.collectGarbage");
    await wait(200);
  }
  const alive = await page.evaluate(() => window.testRefs.map(ref => !!ref.deref()));
  // The parent of a popover (the last converted tab) may refer to one of them until the next hover
  assert.ok(alive.filter(Boolean).length <= 1, alive.join());
});

/** Drag the title bar of the popover to a position of the page, which may be outside of it */
const dragTitle = async (x, y) => {
  const b = await page.locator(".hover-editor .popover-titlebar").boundingBox();
  await page.mouse.move(b.x + 60, b.y + 10);
  await page.mouse.down();
  await page.mouse.move((b.x + 60 + x) / 2, (b.y + 10 + y) / 2, { steps: 5 });
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
  await wait(1200);
};
const windows = () =>
  page.evaluate(() =>
    app.workspace.floatingSplit.children.map(w => {
      const files = [];
      app.workspace.iterateLeaves(l => void files.push(l.view.file?.path), w);
      const parent = w.win.electronWindow.getParentWindow();
      return { files, bounds: w.win.electronWindow.getBounds(), child: parent?.id === window.electronWindow.id };
    }),
  );
const closeWindows = async () => {
  await page.evaluate(() => [...app.workspace.floatingSplit.children].forEach(w => w.close()));
  await wait(500);
};

const popOut = async () => {
  await page.locator(".hover-editor .mod-pop-out").click();
  await wait(1200);
};
const mainBounds = async (width = 900) => {
  await page.evaluate(width => window.electronWindow.setBounds({ x: 100, y: 50, width, height: 700 }), width);
  await wait(500);
  return page.evaluate(() => window.electronWindow.getContentBounds());
};

await test("the button on the title bar opens a separate window at the same place", async () => {
  const frame = await mainBounds();
  await open("Long.md", { state: { mode: "source" } });
  await page.evaluate(() => {
    app.plugins.plugins["hover-editor-enhanced"].activePopovers[0].setRect({ left: 200, top: 150 });
    window.testView.editor.setCursor({ line: 4, ch: 2 });
  });
  assert.equal(await page.locator(".hover-editor .mod-pop-out").getAttribute("aria-label"), "独立したウィンドウにする");
  assert.ok(await page.locator(".hover-editor .mod-pop-out svg").isVisible(), "icon");
  const { width, height } = await popovers().boundingBox();
  await popOut();
  assert.equal(await popovers().count(), 0);
  const [w, ...others] = await windows();
  assert.equal(others.length, 0);
  assert.deepEqual(w.files, ["Long.md"]);
  assert.equal(w.child, true, "stays above the main window");
  const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 40, `${what}: ${a}, expected ${b}`);
  near(w.bounds.x, frame.x + 200, "x");
  near(w.bounds.y, frame.y + 150, "y");
  near(w.bounds.width, width, "width");
  near(w.bounds.height, height, "height");
  assert.equal(
    await page.evaluate(() => app.workspace.activeLeaf.view === window.testView && testView.editor.getCursor().line),
    4,
    "same view",
  );
  assert.deepEqual(await tabs(), ["Home.md"]);
  await closeWindows();
});

await test("the button: minimized, and with several views", async () => {
  await mainBounds();
  await open("Long.md");
  const { height } = await popovers().boundingBox();
  await page.locator(".hover-editor .mod-minimize").click();
  await wait(300);
  await popOut();
  const [w] = await windows();
  assert.ok(Math.abs(w.bounds.height - height) <= 40, `full height: ${w.bounds.height}, expected ${height}`);
  await closeWindows();

  await open("Long.md");
  await page.evaluate(async () => {
    const leaf = app.workspace.createLeafBySplit(window.testLeaf);
    await leaf.openFile(app.vault.getAbstractFileByPath("Table.base"));
    app.workspace.setActiveLeaf(window.testLeaf);
  });
  await popOut();
  assert.deepEqual((await windows()).map(w => w.files), [["Long.md", "Table.base"]]);
  assert.equal(await popovers().count(), 0);
  await closeWindows();
});

await test("dragging never opens a separate window", async () => {
  // narrow, so that there is enough space next to it on the screen
  const { width } = await mainBounds(700);
  await open("Long.md");
  await setting({ popOutOnDrag: true }); // saved by an earlier version
  for (const x of [300, width - 100, width + 100]) {
    await dragTitle(x, 200);
    assert.equal(await popovers().count(), 1, String(x));
    assert.equal((await windows()).length, 0, String(x));
    const box = await popovers().boundingBox();
    assert.ok(box.x + box.width <= width, `kept on screen: ${JSON.stringify(box)}`);
  }
});

await test("failure to open a window: the popover stays", async () => {
  await open("Long.md");
  await page.evaluate(() => {
    app.workspace.moveLeafToPopout = () => {
      throw new Error("simulated failure");
    };
  });
  await popOut();
  await page.evaluate(() => delete app.workspace.moveLeafToPopout);
  assert.equal(await popovers().count(), 1);
  assert.equal(await page.locator(".hover-editor .workspace-leaf").count(), 1);
});

await test("double click on the title bar: converts to a tab, or minimizes", async () => {
  await open("Long.md");
  await page.locator(".hover-editor .popover-title").dblclick();
  await wait(600);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
  assert.equal(await popovers().count(), 0);
  await setting({ titleBarDoubleClick: "minimize" });
  await open("Long.md");
  await page.locator(".hover-editor .popover-title").dblclick();
  await wait(400);
  assert.equal(await page.locator(".hover-editor.is-minimized").count(), 1);
  await page.locator(".hover-editor .popover-title").dblclick();
  await wait(400);
  assert.equal(await page.locator(".hover-editor.is-minimized").count(), 0);
  await setting({ titleBarDoubleClick: "tab" });
});

/** Drag the tab of a file to a position in the content of its tab group, given as fractions */
const dragTab = async (title, fx, fy, whileDragging) => {
  const tab = page.locator(".mod-root:not(.workspace-window) .workspace-tab-header", { hasText: title }).first();
  const b = await tab.boundingBox();
  const area = await page.locator(".mod-root .workspace-tab-container").first().boundingBox();
  const [x, y] = [area.x + area.width * fx, area.y + area.height * fy];
  await page.mouse.move(b.x + 30, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + b.height / 2 + 15, { steps: 3 });
  await page.mouse.move(x, y, { steps: 6 });
  await wait(100);
  const result = await whileDragging?.();
  await page.mouse.up();
  await wait(1200);
  return { x, y, result };
};
const openTab = async file => {
  await page.evaluate(async file => {
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(app.vault.getAbstractFileByPath(file), { state: { mode: "source" } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    window.testLeaf = leaf;
    window.testView = leaf.view;
    await sleep(300);
  }, file);
};
const groups = () => page.evaluate(() => document.querySelectorAll(".mod-root .workspace-tabs").length);

await test("dragging a tab down converts it to a Hover Editor there", async () => {
  await openTab("Long.md");
  await page.evaluate(() => window.testView.editor.setCursor({ line: 4, ch: 2 }));
  const preview = page.locator(".hee-tab-drag-preview");
  const { x, y, result } = await dragTab("Long", 0.4, 0.15, async () => [await preview.count(), await preview.innerText()]);
  assert.deepEqual(result, [1, "Hover Editorに変換"]);
  assert.equal(await preview.count(), 0);
  assert.equal(await popovers().count(), 1);
  assert.deepEqual(await tabs(), ["Home.md"]);
  const box = await popovers().boundingBox();
  assert.ok(Math.abs(box.x - (x - 60)) < 3 && Math.abs(box.y - (y - 14)) < 3, JSON.stringify([box, x, y]));
  assert.deepEqual(
    await page.evaluate(() => [
      window.testLeaf.view === window.testView && window.testView.editor.getCursor().line,
      !!window.testView.containerEl.closest(".hover-editor"),
      app.workspace.activeLeaf === window.testLeaf,
      document.body.classList.contains("is-grabbing"),
    ]),
    [4, true, true, false],
  );
  await maximize(); // and back again
  await wait(400);
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md"]);
});

await test("dragging an inactive tab, and the only tab", async () => {
  await openTab("Long.md");
  await dragTab("Home", 0.5, 0.5);
  assert.equal(await popovers().count(), 1);
  assert.deepEqual(await tabs(), ["Long.md"]);
  await dragTab("Long", 0.05, 0.2);
  assert.equal(await popovers().count(), 2);
  assert.deepEqual(await tabs(), ["empty"]);
});

await test("dragging tabs: splitting and reordering still work, and it can be turned off", async () => {
  await openTab("Long.md");
  await dragTab("Long", 0.5, 0.95);
  assert.equal(await popovers().count(), 0);
  assert.equal(await groups(), 2, "split down");
  await page.evaluate(() => window.testLeaf.detach());
  await wait(300);
  await openTab("Long.md");
  await dragTab("Long", 0.97, 0.6);
  assert.equal(await popovers().count(), 0);
  assert.equal(await groups(), 2, "split right");
  await page.evaluate(() => window.testLeaf.detach());
  await wait(300);
  await openTab("Long.md");
  await dragTab("Long", 0.01, -0.03);
  assert.equal(await popovers().count(), 0);
  assert.deepEqual(await tabs(), ["*Long.md", "Home.md"], "reordered");
  await setting({ dragTabToConvert: false });
  await dragTab("Long", 0.5, 0.4);
  assert.equal(await popovers().count(), 0);
  assert.equal((await tabs()).length, 2);
  await setting({ dragTabToConvert: true });
});

/** Use the item of the context menu of the first tab in the separate window */
const mergeByMenu = async () => {
  const popout = page.context().pages().find(p => p !== page && !p.isClosed());
  await popout.locator(".mod-root .workspace-tab-header").first().click({ button: "right" });
  // Not a mouse click: the window is so small that the menu has to be scrolled, and it closes during the click
  await popout.locator(".menu-item", { hasText: "Hover Editorを統合" }).evaluate(el => void setTimeout(() => el.click(), 50));
  await wait(1000);
};

await test("merging a separate window puts the tab back where it was", async () => {
  await openTab("Long.md");
  await page.evaluate(() => window.testView.editor.setCursor({ line: 4, ch: 2 }));
  await openTab("Table.base");
  assert.deepEqual(await tabs(), ["Home.md", "Long.md", "*Table.base"]);
  // tab -> Hover Editor -> separate window
  await dragTab("Long", 0.4, 0.15);
  await command("convert-active-popover-to-window");
  await wait(1200);
  assert.deepEqual((await windows()).map(w => w.files), [["Long.md"]]);
  assert.deepEqual((await tabs()).filter(t => !t.includes("Long")), ["Home.md", "Table.base"]);
  await mergeByMenu();
  assert.deepEqual(await tabs(), ["Home.md", "*Long.md", "Table.base"]);
  assert.equal((await windows()).length, 0, "the window is closed");
  assert.equal(await page.evaluate(() => app.workspace.activeLeaf.view.editor.getCursor().line), 4);
  await page.locator(".mod-root .workspace-tab-header.is-active").first().click({ button: "right" });
  await page.locator(".menu .menu-item-title", { hasText: "Hover Editor" }).first().waitFor();
  const items = await page.locator(".menu .menu-item-title").allInnerTexts();
  await page.keyboard.press("Escape");
  assert.ok(items.includes("Hover Editorに変換") && !items.some(i => i.includes("統合")), "only in separate windows");
});

await test("merging: the first and only tab, the command, and windows opened by Obsidian", async () => {
  await dragTab("Home", 0.4, 0.15);
  await command("convert-active-popover-to-window");
  await wait(1200);
  assert.equal(await command("merge-separate-window-tab"), true);
  await wait(800);
  assert.deepEqual(await tabs(), ["*Home.md"], "without the empty tab that replaced it");
  await openTab("Long.md");
  await page.evaluate(() => {
    let home;
    app.workspace.iterateRootLeaves(l => void (l.view.file?.path === "Home.md" && (home = l)));
    app.workspace.moveLeafToPopout(home);
  });
  await wait(1200);
  await mergeByMenu();
  assert.deepEqual(await tabs(), ["*Home.md", "Long.md"]);
});

await test("merging: next to the current tab if there is no original one", async () => {
  await openTab("Table.base");
  await openTab("Board.canvas");
  // from a tab group that doesn't exist any more
  await page.evaluate(async () => {
    const leaf = app.workspace.createLeafBySplit(app.workspace.activeLeaf);
    await leaf.openFile(app.vault.getAbstractFileByPath("Pic.png"));
    app.workspace.moveLeafToPopout(leaf);
    await sleep(1000);
  });
  assert.equal(await groups(), 1, "the other group is gone");
  await mergeByMenu();
  assert.deepEqual(await tabs(), ["Home.md", "Table.base", "Board.canvas", "*Pic.png"]);
  // never was a tab
  await open("Long.md");
  await command("convert-active-popover-to-window");
  await wait(1200);
  await mergeByMenu();
  assert.deepEqual(await tabs(), ["Home.md", "Table.base", "Board.canvas", "Pic.png", "*Long.md"]);
  assert.equal((await windows()).length, 0);
});

/** Shown state of the properties of a view: collapsed, expanded or hidden */
const properties = (view = "window.testView") =>
  page.evaluate(view => {
    const el = eval(view).metadataEditor.containerEl;
    if (!el.isConnected || !el.offsetHeight) return "hidden";
    if (!el.querySelector(".metadata-properties-title").offsetHeight) return "no heading";
    return el.querySelector(".metadata-property")?.offsetHeight ? "expanded" : "collapsed";
  }, view);
const activeView = "app.workspace.activeLeaf.view";
const clickHeading = () => page.locator(".hover-editor .metadata-properties-heading:visible").first().click();
const propsFile = () => fs.readFileSync(path.join(session.vault, "Props.md"), "utf8");
const stored = () => page.evaluate(() => app.loadLocalStorage("note-fold-Props.md"));
const toggleMode = async () => {
  await page.evaluate(() => window.testView.setMode(window.testView.modes[window.testView.getMode() === "preview" ? "source" : "preview"]));
  await wait(300);
};

for (const mode of ["preview", "source"]) {
  await test(`properties (${mode}): collapsed at first, stay as the user leaves them, tabs are unaffected`, async () => {
    const before = propsFile();
    const config = await page.evaluate(() => app.vault.getConfig("propertiesInDocument"));
    await open("Props.md", { state: { mode } });
    assert.equal(await properties(), "collapsed");
    await toggleMode();
    assert.equal(await properties(), "collapsed", "after changing the mode");
    await toggleMode();
    await clickHeading();
    await wait(400);
    assert.equal(await properties(), "expanded", "after a click");
    await toggleMode();
    assert.equal(await properties(), "expanded", "after a click and changing the mode");
    await toggleMode();
    await page.evaluate(() => window.testLeaf.openFile(app.vault.getAbstractFileByPath("Props2.md")));
    await wait(500);
    assert.equal(await properties(), "expanded", "another note in the same window");
    await page.evaluate(() => window.testLeaf.openFile(app.vault.getAbstractFileByPath("Props.md")));
    await wait(500);
    await clickHeading();
    await wait(800);
    assert.equal(await properties(), "collapsed", "after another click");
    assert.equal(await stored(), null, "not stored for tabs");
    await maximize();
    await wait(500);
    assert.equal(await properties(activeView), "expanded", "in a tab");
    await open("Props.md", { state: { mode } });
    assert.equal(await properties(), "collapsed", "in a new window");
    assert.equal(propsFile(), before);
    assert.equal(await page.evaluate(() => app.vault.getConfig("propertiesInDocument")), config);
  });
}

await test("properties: the state of a tab survives a visit to a Hover Editor", async () => {
  await setting({ propertiesDisplay: "expanded" });
  await page.evaluate(async () => {
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(app.vault.getAbstractFileByPath("Props.md"), { state: { mode: "source" } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    leaf.view.metadataEditor.setCollapse(true);
    window.testLeaf = leaf;
    window.testView = leaf.view;
    await sleep(700);
  });
  assert.equal(await properties(), "collapsed");
  const before = await stored();
  assert.equal(before.folds[0].from, 0);
  await command("convert-active-pane-to-popover");
  await wait(700);
  assert.equal(await page.evaluate(() => !!window.testView.containerEl.closest(".hover-editor")), true);
  assert.equal(await properties(), "expanded", "in the popover");
  await toggleMode();
  assert.equal(await properties(), "expanded");
  await toggleMode();
  await maximize();
  await wait(700);
  assert.equal(await properties(), "collapsed", "back in a tab");
  assert.deepEqual(await stored(), before);
  assert.deepEqual(await page.evaluate(() => ["editMode", "previewMode"].map(m => Object.hasOwn(testView[m], "getFoldInfo"))), [false, false]);
  await page.evaluate(() => window.testView.metadataEditor.toggleCollapse()); // tabs can save again
  await wait(300);
  assert.equal(await stored(), null);
  await setting({ propertiesDisplay: "collapsed" });
});

await test("properties: closing a window keeps heading folds and doesn't store collapsed properties", async () => {
  await open("Props.md", { state: { mode: "source" } });
  await page.evaluate(() => {
    const { editor } = window.testView;
    editor.setCursor({ line: 11, ch: 0 });
    editor.exec("toggleFold");
  });
  await wait(700);
  await page.evaluate(() => window.testLeaf.detach());
  await wait(500);
  assert.deepEqual((await stored()).folds.map(f => f.from), [11]);
  await page.evaluate(() => app.saveLocalStorage("note-fold-Props.md", null));
});

await test("properties: hidden, and following Obsidian", async () => {
  await setting({ propertiesDisplay: "hidden" });
  await open("Props.md", { state: { mode: "source" } });
  assert.equal(await properties(), "hidden");
  await toggleMode();
  assert.equal(await properties(), "hidden");
  await maximize();
  await wait(500);
  assert.equal(await properties(activeView), "expanded", "in a tab");
  await setting({ propertiesDisplay: "obsidian" });
  await open("Props.md", { state: { mode: "source" } });
  assert.equal(await properties(), "expanded");
  await setting({ propertiesDisplay: "collapsed" });
});

await test("properties: collapsed even if Obsidian hides them in tabs", async () => {
  await page.evaluate(() => app.vault.setConfig("propertiesInDocument", "hidden"));
  for (const mode of ["preview", "source"]) {
    await open("Props.md", { state: { mode } });
    assert.equal(await properties(), "collapsed", mode);
    await clickHeading();
    await wait(400);
    assert.equal(await properties(), "expanded", mode);
    await maximize();
    await wait(500);
    assert.equal(await properties(activeView), "hidden", mode + " in a tab");
  }
  await page.evaluate(() => app.vault.setConfig("propertiesInDocument", "visible"));
  await wait(2500); // Obsidian saves it with a delay; the restart test must not quit in the middle of that
});

await test("properties: collapsed in a hover preview", async () => {
  await page.evaluate(() => app.workspace.activeLeaf.openFile(app.vault.getAbstractFileByPath("Props.md"), { state: { mode: "preview" } }));
  await wait(400);
  await hover("Props2");
  await page.evaluate(() => void (window.testView = app.plugins.plugins["hover-editor-enhanced"].activePopovers[0].leaves()[0].view));
  assert.equal(await properties(), "collapsed");
  assert.equal(await properties("(() => { let v; app.workspace.iterateRootLeaves(l => { if (l.view.file?.path === 'Props.md') v = l.view; }); return v; })()"), "expanded", "the tab");
});

await test("file explorer: keeps the note of the tab selected while a popover is active", async () => {
  await page.evaluate(async () => {
    const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
    await app.workspace.revealLeaf(leaf);
    await leaf.loadIfDeferred?.();
    window.explorerLog = [];
    window.explorerObserver = new MutationObserver(records =>
      records.forEach(({ target }) => {
        if (target.matches(".is-active[data-path]")) window.explorerLog.push(target.dataset.path);
      }),
    );
    let last;
    app.workspace.iterateRootLeaves(l => void (last = l));
    app.workspace.setActiveLeaf(last, { focus: true });
    await sleep(300);
    window.explorerObserver.observe(leaf.view.containerEl, { subtree: true, attributeFilter: ["class"] });
  });
  const selected = () => page.locator(".nav-file-title.is-active").evaluateAll(els => els.map(el => el.dataset.path));
  const changes = () => page.evaluate(() => window.explorerLog.filter(path => path !== "Home.md"));
  assert.deepEqual(await selected(), ["Home.md"]);
  await hover("Long");
  assert.equal(await page.evaluate(() => app.workspace.getActiveFile().path), "Long.md", "the popover is active");
  assert.deepEqual(await selected(), ["Home.md"], "open");
  await popovers().locator(".view-content").click();
  await wait(300);
  assert.deepEqual(await selected(), ["Home.md"], "working in the popover");
  await page.evaluate(id => app.plugins.plugins[id].activePopovers.forEach(he => he.hide()), ID);
  await wait(400);
  assert.deepEqual(await selected(), ["Home.md"], "closed");
  assert.deepEqual(await changes(), [], "no flicker");
  await open("Long.md");
  await maximize();
  await wait(400);
  assert.deepEqual(await selected(), ["Long.md"], "converted to a tab");
  await page.locator('.nav-file-title[data-path="Props.md"]').click();
  await wait(400);
  assert.deepEqual(await selected(), ["Props.md"], "regular tabs");
  await open("Long.md");
  assert.deepEqual(await selected(), ["Props.md"]);
  await page.locator('.nav-file-title[data-path="Long.md"]').click();
  await wait(400);
  assert.deepEqual(await selected(), ["Long.md"], "opened from the file explorer while it is in a popover");
  await page.evaluate(() => window.explorerObserver.disconnect());
});

await test("view header: no extra icon", async () => {
  await open("Long.md");
  assert.equal(await popovers().locator(".view-header-icon").count(), 0);
});

await test("disable: removes popovers, patches and styles", async () => {
  await open("Long.md");
  const left = await page.evaluate(async id => {
    await app.plugins.disablePlugin(id);
    await sleep(500);
    const left = {
      popovers: document.querySelectorAll(".hover-editor").length,
      styles: document.querySelectorAll('[id^="hover-editor-enhanced"]').length,
      commands: Object.keys(app.commands.commands).filter(c => c.startsWith(id + ":")).length,
    };
    await app.plugins.enablePlugin(id);
    await sleep(500);
    return left;
  }, ID);
  assert.deepEqual(left, { popovers: 0, styles: 0, commands: 0 });
  await open("Long.md");
  assert.equal(await popovers().count(), 1);
});

const errors = [...session.errors];

await test("restart: settings and remembered size are restored", async () => {
  await setting({ language: "en", maximizeAction: "maximize", rememberSize: true });
  await page.evaluate(id => {
    const position = { left: 100, top: 100 };
    app.plugins.plugins[id].windowStore.save(position, "default", { width: 555, height: 333 });
  }, ID);
  await wait(300);
  // Quit like a user would: killing the process loses what Chromium didn't write to disk yet
  await page.evaluate(() => void setTimeout(() => window.electron.remote.app.quit(), 50));
  await new Promise(resolve => setTimeout(resolve, 3000));
  await session.close();
  session = await launch({ bin, base: session.base });
  page = session.page;
  await open("Long.md");
  assert.match(await page.locator(".hover-editor .mod-maximize").getAttribute("aria-label"), /^Maximize/);
  assert.equal((await popovers().boundingBox()).width, 555);
  await maximize({ modifiers: ["Shift"] });
  await wait(400);
  assert.ok((await tabs()).includes("*Long.md"));
});

await session.close();
errors.push(...session.errors);
const unexpected = errors.filter(e => !/simulated failure/.test(e));
if (unexpected.length) console.log("Errors logged by Obsidian:\n" + unexpected.join("\n"));
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) && !unexpected.length ? 0 : 1);
