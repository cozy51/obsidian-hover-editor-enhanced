/** Detection of, and settings import from, the original Hover Editor plugin. */
import { App, normalizePath, Notice } from "obsidian";
import { t } from "./i18n";

export const ORIGINAL_ID = "obsidian-hover-editor";

/** PRIVATE API: app.plugins. Without it we simply can't tell, and don't warn. */
interface PluginManager {
  enabledPlugins?: Set<string>;
  disablePluginAndSave?(id: string): Promise<unknown>;
}

const manager = (app: App) => app.plugins as unknown as PluginManager | undefined;

export function isOriginalEnabled(app: App): boolean {
  return manager(app)?.enabledPlugins?.has?.(ORIGINAL_ID) ?? false;
}

export async function disableOriginal(app: App): Promise<boolean> {
  try {
    await manager(app)?.disablePluginAndSave?.(ORIGINAL_ID);
  } catch (e) {
    console.error(e);
  }
  const ok = !isOriginalEnabled(app);
  if (!ok) new Notice(t("notice.conflictFailed"));
  return ok;
}

export function showConflictNotice(app: App): Notice {
  const notice = new Notice(
    createFragment(el => {
      el.createDiv({ text: t("notice.conflict") });
      el.createEl("button", { text: t("notice.conflictDisable"), cls: "hee-notice-button" }, button => {
        button.addEventListener("click", () => void disableOriginal(app).then(() => notice.hide()));
      });
    }),
    0,
  );
  return notice;
}

/** The original plugin's saved settings, or null */
export async function readOriginalSettings(app: App): Promise<unknown> {
  const path = normalizePath(`${app.vault.configDir}/plugins/${ORIGINAL_ID}/data.json`);
  try {
    if (!(await app.vault.adapter.exists(path))) return null;
    return JSON.parse(await app.vault.adapter.read(path));
  } catch (e) {
    console.error("Hover Editor Enhanced: could not read the original plugin's settings", e);
    return null;
  }
}
