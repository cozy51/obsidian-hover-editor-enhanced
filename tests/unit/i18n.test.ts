import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguage, t } from "../../src/i18n";
import { en } from "../../src/i18n/en";
import { ja } from "../../src/i18n/ja";
import { styleSettingsCss } from "../../src/styleSettings";

afterEach(() => setLanguage("ja"));

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe("translations", () => {
  it("have the same keys and placeholders", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
    for (const key of Object.keys(ja) as (keyof typeof ja)[]) {
      expect(ja[key], key).not.toBe("");
      expect(placeholders(en[key]), key).toEqual(placeholders(ja[key]));
    }
  });
  it("follow the language and fill in values", () => {
    expect(t("view.createFile", { name: "$& {x}" })).toContain("「$& {x}」");
    setLanguage("en");
    expect(t("tooltip.close")).toBe("Close");
  });
  it("are the only place with Japanese text", () => {
    const files = fs.readdirSync("src", { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".ts"));
    const offenders = files
      .filter(f => !f.startsWith("i18n" + path.sep))
      .filter(f => /[ぁ-んァ-ヶ]/.test(fs.readFileSync(path.join("src", f), "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("styleSettingsCss", () => {
  it("is a single comment in the selected language", () => {
    const css = styleSettingsCss();
    expect(css.startsWith("/* @settings\n")).toBe(true);
    expect(css.indexOf("*/")).toBe(css.length - 2);
    expect(css).toContain('title: "タイトルバー"');
    setLanguage("en");
    expect(styleSettingsCss()).toContain('title: "Title bar"');
  });
  it("only offers variables that the stylesheet uses", () => {
    const styles = fs.readFileSync("styles.css", "utf8");
    for (const [, id] of styleSettingsCss().matchAll(/id: (he-\S+)/g)) expect(styles).toContain(`var(--${id})`);
  });
});
