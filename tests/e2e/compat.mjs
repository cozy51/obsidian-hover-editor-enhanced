/**
 * Checks coexistence with other themes/plugins in a real Obsidian. They aren't part of this repository:
 *
 *   OBSIDIAN_BIN=... pnpm build && node tests/e2e/compat.mjs --theme path/to/minimal --plugin path/to/style-settings ...
 *
 * Every directory has to contain the files of a release (manifest.json, main.js/theme.css, styles.css).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch } from "./obsidian.mjs";

const args = process.argv.slice(2);
const option = name => args.flatMap((arg, i) => (arg === name ? [path.resolve(args[i + 1])] : []));
const [themeDir] = option("--theme");
const theme = themeDir && { dir: themeDir, name: JSON.parse(fs.readFileSync(themeDir + "/manifest.json", "utf8")).name };
const plugins = option("--plugin");

const { page, errors, base, close } = await launch({
  bin: process.env.OBSIDIAN_BIN,
  plugins: [path.resolve("dist"), ...plugins],
  theme,
});
let failed = false;
try {
  await page.evaluate(async () => {
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(app.vault.getAbstractFileByPath("Home.md"), { state: { mode: "preview" } });
    document.body.classList.add("minimal-focus-mode"); // hides view headers with Minimal
    await sleep(500);
  });
  // the "Properties" heading has to stay visible and usable
  for (const mode of ["preview", "source"]) {
    await page.evaluate(async mode => {
      const plugin = app.plugins.plugins["hover-editor-enhanced"];
      const leaf = plugin.spawnPopover();
      await leaf.openFile(app.vault.getAbstractFileByPath("Props.md"), { state: { mode } });
      window.testLeaf = leaf;
    }, mode);
    await page.waitForTimeout(900);
    const heading = page.locator(".hover-editor .metadata-properties-heading:visible");
    const rows = page.locator(".hover-editor .metadata-property:visible");
    assert.equal(await heading.count(), 1, "heading");
    assert.equal(await rows.count(), 0, "collapsed");
    await page.screenshot({ path: `${base}/properties-${mode}.png` });
    await heading.click();
    await page.waitForTimeout(400);
    assert.equal(await rows.count(), 2, "expanded");
    await page.evaluate(() => window.testLeaf.detach());
    await page.waitForTimeout(400);
    console.log(`ok   properties (${mode})`);
  }
  for (const file of ["Long", "Doc.pdf", "Table.base", "Board.canvas", "Pic.png"]) {
    await page.mouse.move(5, 5);
    await page.evaluate(() => app.workspace.iterateRootLeaves(l => {
      if (l.view.file?.path === "Home.md") app.workspace.setActiveLeaf(l);
    }));
    await page.waitForTimeout(400);
    await page.locator(`a.internal-link[data-href="${file}"]:visible`).first().hover();
    const popover = page.locator(".popover.hover-editor");
    await popover.waitFor({ state: "visible" });
    await page.waitForTimeout(900);
    await popover.locator(".mod-show-navbar").click();
    await page.waitForTimeout(500);
    const more = popover.locator(".view-actions > *").last();
    const opacity = await more.evaluate(el => {
      let result = 1;
      for (let e = el; e; e = e.parentElement) result *= Number(getComputedStyle(e).opacity);
      return result;
    });
    assert.equal(opacity, 1, `${file}: the more options button is visible`);
    await more.click();
    const menu = page.locator(".menu").last();
    await menu.waitFor({ state: "visible" });
    await page.screenshot({ path: `${base}/${file}.png` });
    await page.keyboard.press("Escape");
    await popover.locator(".mod-maximize").click();
    await page.waitForTimeout(700);
    const active = await page.evaluate(() => app.workspace.activeLeaf.view.file?.path);
    assert.equal(active, file === "Long" ? "Long.md" : file);
    assert.equal(await popover.count(), 0);
    console.log(`ok   ${file}`);
  }
} catch (e) {
  failed = true;
  console.log(e);
  await page.screenshot({ path: `${base}/failure.png` });
}
console.log("plugins:", (await page.evaluate(() => Object.keys(app.plugins.plugins))).join(", "));
console.log("theme:", await page.evaluate(() => app.vault.getConfig("cssTheme") || "default"), "screenshots:", base);
if (errors.length) console.log("Errors logged by Obsidian:\n" + errors.join("\n"));
await close();
process.exit(failed ? 1 : 0);
