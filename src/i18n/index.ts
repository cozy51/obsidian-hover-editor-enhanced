/** All user visible strings live in ja.ts / en.ts; everything else only refers to their keys. */
import { en } from "./en";
import { ja } from "./ja";

export type Language = "ja" | "en";
export type TranslationKey = keyof typeof ja;

const dictionaries: Record<Language, Record<TranslationKey, string>> = { ja, en };
let current: Language = "ja";

export function setLanguage(language: Language) {
  current = language;
}

export function t(key: TranslationKey, vars: Record<string, string | number> = {}): string {
  return dictionaries[current][key].replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}
