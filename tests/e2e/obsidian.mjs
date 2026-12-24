/** Starts a real Obsidian on a throw-away vault and connects to it with Playwright. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { chromium } from "playwright-core";

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const pixels = Buffer.alloc((width * 3 + 1) * height, 150);
  for (let y = 0; y < height; y++) pixels[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function pdf(pages) {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => `${4 + 2 * i} 0 R`).join(" ")}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 40 Tf 100 600 Td (Page ${i + 1}) Tj ET`;
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + 2 * i} 0 R>>`,
      `<</Length ${text.length}>>stream\n${text}\nendstream`,
    );
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  return out + `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
}

function createVault(vault) {
  const write = (name, data) => fs.writeFileSync(path.join(vault, name), data);
  fs.mkdirSync(path.join(vault, ".obsidian/plugins"), { recursive: true });
  write("Home.md", "# Home\n\n[[Long]] [[Doc.pdf]] [[Pic.png]] [[Table.base]] [[Board.canvas]] [[Missing note]]\n");
  const lines = Array.from({ length: 200 }, (_, i) => `Line ${i + 1} lorem ipsum [[Home]]`);
  write("Long.md", `# Long\n\n${lines.join("\n\n")}\n`);
  const props = "tags:\n  - alpha\n  - beta\nstatus: open";
  write("Props.md", `---\n${props}\n---\n\n# Props\n\nBody [[Props2]]\n\n## Section\n\nText\n`);
  write("Props2.md", `---\n${props}\n---\n\n# Props 2\n`);
  write("Table.base", "views:\n  - type: table\n    name: T\n    order:\n      - file.name\n");
  const node = { id: "a", type: "text", text: "hello", x: 0, y: 0, width: 200, height: 100 };
  write("Board.canvas", JSON.stringify({ nodes: [node], edges: [] }));
  write("Pic.png", png(300, 200));
  write("Doc.pdf", pdf(12));
}

/**
 * @param options.bin      Obsidian executable
 * @param options.plugins  directories with main.js/manifest.json/styles.css; all are enabled
 * @param options.data     plugin id => data.json contents
 * @param options.theme    { name, dir }
 * @param options.base     directory of an earlier run, to restart on the same vault
 */
export async function launch({ bin, plugins = [], data = {}, theme, base }) {
  const restart = !!base;
  base ??= fs.mkdtempSync(path.join(process.env.E2E_TMP ?? os.tmpdir(), "hee-e2e-"));
  const cfg = path.join(base, "cfg");
  const vault = path.join(base, "vault");
  if (!restart) {
    fs.mkdirSync(cfg);
    createVault(vault);
    const ids = plugins.map(source => {
      const { id } = JSON.parse(fs.readFileSync(path.join(source, "manifest.json"), "utf8"));
      const target = path.join(vault, ".obsidian/plugins", id);
      fs.mkdirSync(target);
      for (const file of ["main.js", "manifest.json", "styles.css"]) {
        const from = path.join(source, file);
        if (fs.existsSync(from)) fs.copyFileSync(from, path.join(target, file));
      }
      if (data[id]) fs.writeFileSync(path.join(target, "data.json"), JSON.stringify(data[id]));
      return id;
    });
    fs.writeFileSync(path.join(vault, ".obsidian/community-plugins.json"), JSON.stringify(ids));
    if (theme) {
      fs.cpSync(theme.dir, path.join(vault, ".obsidian/themes", theme.name), { recursive: true });
      fs.writeFileSync(path.join(vault, ".obsidian/appearance.json"), JSON.stringify({ cssTheme: theme.name }));
    }
    const vaults = { abc123abc123abc1: { path: vault, ts: Date.now(), open: true } };
    fs.writeFileSync(path.join(cfg, "obsidian.json"), JSON.stringify({ vaults, updateDisabled: true }));
  }

  const port = 9300 + Math.floor(Math.random() * 600);
  const args = [bin, "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${cfg}`];
  const command = process.env.DISPLAY ? args : ["xvfb-run", "-a", "-s", "-screen 0 1400x900x24", ...args];
  const log = fs.openSync(path.join(base, "log.txt"), "a");
  const child = spawn(command[0], command.slice(1), {
    detached: true,
    stdio: ["ignore", log, log],
    env: { ...process.env, XDG_CONFIG_HOME: cfg, LANG: "en_US.UTF-8" },
  });

  let browser;
  for (let i = 0; i < 80 && !browser?.contexts()[0]?.pages().length; i++) {
    await sleep(400);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
  }
  if (!browser) throw new Error("Obsidian did not start; see " + path.join(base, "log.txt"));
  const page = browser.contexts()[0].pages()[0];
  // Closing a popout window may count as a dialog, which can be gone by the time that Playwright handles it
  page.context().on("dialog", dialog => dialog.accept().catch(() => {}));
  const errors = [];
  page.on("pageerror", e => errors.push(String(e.stack ?? e).slice(0, 600)));
  page.on("console", m => m.type() === "error" && errors.push(m.text().slice(0, 400)));
  await page.waitForFunction(() => window.app?.workspace?.layoutReady, null, { timeout: 60000 });
  if (!restart) {
    await page.evaluate(() => window.app.plugins.setEnable(true));
    await page.waitForTimeout(1200);
    await page.keyboard.press("Escape"); // the "trust this vault" dialog
  }
  await page.waitForTimeout(1000);

  const close = async () => {
    await browser.close().catch(() => {});
    try {
      process.kill(-child.pid);
    } catch {}
    await sleep(800);
  };
  return { page, errors, vault, base, close };
}
