import { App, Platform, PluginSettingTab, Setting } from "obsidian";

import { disableOriginal, isOriginalEnabled } from "../conflict";
import { Language, t, TranslationKey } from "../i18n";
import HoverEditorPlugin from "../main";
import { parseCssUnitValue } from "../utils/misc";
import {
  APPEARANCE_RANGES,
  ColorAppearanceKey,
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DoubleClickAction,
  HoverEditorSettings,
  InitialPosition,
  MaximizeAction,
  NumericAppearanceKey,
  PropertiesDisplay,
} from "./model";

type KeysOfType<T> = {
  [K in keyof HoverEditorSettings]: HoverEditorSettings[K] extends T ? K : never;
}[keyof HoverEditorSettings];

// What a slider shows as long as the setting follows the theme
const SLIDER_START: Record<NumericAppearanceKey, number> = {
  borderWidth: 1,
  borderRadius: 6,
  shadowStrength: 50,
  fontSize: 16,
  opacity: 100,
};

export class SettingTab extends PluginSettingTab {
  plugin: HoverEditorPlugin;

  constructor(app: App, plugin: HoverEditorPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl, plugin } = this;
    const { settings } = plugin;
    containerEl.empty();

    if (isOriginalEnabled(this.app)) {
      new Setting(containerEl).setDesc(t("notice.conflict")).addButton(button =>
        button
          .setButtonText(t("notice.conflictDisable"))
          .setWarning()
          .onClick(async () => {
            await disableOriginal(this.app);
            this.display();
          }),
      );
    }

    // The language names are the same in every language
    this.dropdown("language", { ja: "日本語", en: "English" }, value => {
      plugin.changeLanguage(value as Language);
      this.display();
    });

    this.heading("settings.heading.behavior");
    this.dropdown(
      "maximizeAction",
      { tab: t("settings.maximizeAction.tab"), maximize: t("settings.maximizeAction.maximize") },
      value => {
        settings.maximizeAction = value as MaximizeAction;
        plugin.activePopovers.forEach(popover => popover.updateControls());
      },
    );
    this.dropdown(
      "titleBarDoubleClick",
      { tab: t("settings.titleBarDoubleClick.tab"), minimize: t("settings.titleBarDoubleClick.minimize") },
      value => (settings.titleBarDoubleClick = value as DoubleClickAction),
    );
    this.dropdown(
      "defaultMode",
      {
        preview: t("settings.defaultMode.preview"),
        source: t("settings.defaultMode.source"),
        match: t("settings.defaultMode.match"),
      },
      value => (settings.defaultMode = value),
    );
    const displays: PropertiesDisplay[] = ["collapsed", "expanded", "hidden", "obsidian"];
    this.dropdown(
      "propertiesDisplay",
      Object.fromEntries(displays.map(d => [d, t(`settings.propertiesDisplay.${d}` as TranslationKey)])),
      value => (settings.propertiesDisplay = value as PropertiesDisplay),
    );
    this.dropdown(
      "autoPin",
      { onMove: t("settings.autoPin.onMove"), always: t("settings.autoPin.always") },
      value => (settings.autoPin = value),
    );
    this.toggle("autoFocus");
    this.delay("triggerDelay");
    this.delay("closeDelay");
    this.toggle("showViewHeader");
    this.toggle("rollDown");
    this.toggle("imageZoom");

    this.heading("settings.heading.trigger");
    this.toggle("hoverEmbeds");
    this.alwaysNever("headings");
    this.alwaysNever("blocks");
    this.alwaysNever("footnotes");

    this.heading("settings.heading.window");
    this.cssSize("initialWidth");
    this.cssSize("initialHeight");
    this.toggle("rememberSize");
    const positions: InitialPosition[] = ["mouse", "center", "right", "left", "last"];
    this.dropdown(
      "initialPosition",
      Object.fromEntries(positions.map(p => [p, t(`settings.initialPosition.${p}` as TranslationKey)])),
      value => (settings.initialPosition = value as InitialPosition),
    );
    if (Platform.isDesktopApp) {
      this.toggle("dragTabToConvert");
      this.toggle("popOutOnDrag");
    }
    this.toggle("keepInViewport");
    this.toggle("snapToEdges");

    this.heading("settings.heading.appearance").setDesc(t("settings.heading.appearance.desc"));
    this.color("windowBackground");
    this.color("titleBarBackground");
    this.color("titleBarText");
    this.color("borderColor");
    this.slider("borderWidth");
    this.slider("borderRadius");
    this.slider("shadowStrength");
    this.slider("fontSize");
    this.slider("opacity");
    this.item("settings.resetAppearance", "settings.resetAppearance.desc").addButton(button =>
      button.setButtonText(t("settings.resetAppearance.button")).onClick(async () => {
        settings.appearance = { ...DEFAULT_APPEARANCE };
        await this.appearanceChanged();
        this.display();
      }),
    );
  }

  private item(name: TranslationKey, desc?: TranslationKey) {
    const setting = new Setting(this.containerEl).setName(t(name));
    if (desc) setting.setDesc(t(desc));
    return setting;
  }

  private heading(name: TranslationKey) {
    return this.item(name).setHeading();
  }

  private dropdown(
    key: "language" | "maximizeAction" | "defaultMode" | "autoPin" | "initialPosition" | "propertiesDisplay" | "titleBarDoubleClick",
    options: Record<string, string>,
    apply: (value: string) => unknown,
  ) {
    this.item(`settings.${key}` as const, `settings.${key}.desc` as const).addDropdown(cb =>
      cb
        .addOptions(options)
        .setValue(this.plugin.settings[key])
        .onChange(async value => {
          apply(value);
          await this.plugin.saveSettings();
        }),
    );
  }

  private toggle(key: KeysOfType<boolean>) {
    this.item(`settings.${key}` as const, `settings.${key}.desc` as const).addToggle(cb =>
      cb.setValue(this.plugin.settings[key]).onChange(async value => {
        this.plugin.settings[key] = value;
        await this.plugin.saveSettings();
      }),
    );
  }

  private alwaysNever(key: KeysOfType<"always" | "never">) {
    this.item(`settings.${key}` as const, `settings.${key}.desc` as const).addToggle(cb =>
      cb.setValue(this.plugin.settings[key] === "always").onChange(async value => {
        this.plugin.settings[key] = value ? "always" : "never";
        await this.plugin.saveSettings();
      }),
    );
  }

  private cssSize(key: "initialWidth" | "initialHeight") {
    this.item(`settings.${key}` as const, "settings.initialSize.desc").addText(cb =>
      cb
        .setPlaceholder(DEFAULT_SETTINGS[key])
        .setValue(this.plugin.settings[key])
        .onChange(async value => {
          this.plugin.settings[key] = parseCssUnitValue(value) || DEFAULT_SETTINGS[key];
          await this.plugin.saveSettings();
        }),
    );
  }

  private delay(key: "triggerDelay" | "closeDelay") {
    this.item(`settings.${key}` as const, `settings.${key}.desc` as const).addText(cb => {
      cb.inputEl.type = "number";
      cb.inputEl.min = "0";
      cb.setPlaceholder(String(DEFAULT_SETTINGS[key]))
        .setValue(String(this.plugin.settings[key]))
        .onChange(async value => {
          const delay = value === "" ? NaN : Number(value);
          this.plugin.settings[key] = delay >= 0 ? delay : DEFAULT_SETTINGS[key];
          await this.plugin.saveSettings();
        });
    });
  }

  private async appearanceChanged() {
    this.plugin.updateAppearance();
    await this.plugin.saveSettings();
  }

  private color(key: ColorAppearanceKey) {
    const { settings } = this.plugin;
    const setting = this.item(`settings.${key}` as const);
    const describe = () => {
      const value = settings.appearance[key];
      setting.setDesc(value ? t("settings.current", { value }) : t("settings.unset"));
    };
    describe();
    setting
      .addExtraButton(cb =>
        cb
          .setIcon("rotate-ccw")
          .setTooltip(t("settings.resetOne"))
          .onClick(async () => {
            settings.appearance[key] = "";
            await this.appearanceChanged();
            this.display();
          }),
      )
      .addColorPicker(cb => {
        if (settings.appearance[key]) cb.setValue(settings.appearance[key]);
        cb.onChange(async value => {
          settings.appearance[key] = value;
          describe();
          await this.appearanceChanged();
        });
      });
  }

  private slider(key: NumericAppearanceKey) {
    const { settings } = this.plugin;
    const setting = this.item(`settings.${key}` as const);
    const describe = () => {
      const value = settings.appearance[key];
      const state = value === null ? t("settings.unset") : t("settings.current", { value });
      setting.setDesc(key === "opacity" ? `${t("settings.opacity.desc")} ${state}` : state);
    };
    describe();
    const [min, max, step] = APPEARANCE_RANGES[key];
    setting
      .addExtraButton(cb =>
        cb
          .setIcon("rotate-ccw")
          .setTooltip(t("settings.resetOne"))
          .onClick(async () => {
            settings.appearance[key] = null;
            await this.appearanceChanged();
            this.display();
          }),
      )
      .addSlider(cb =>
        cb
          .setLimits(min, max, step)
          .setValue(settings.appearance[key] ?? SLIDER_START[key])
          .setDynamicTooltip()
          .onChange(async value => {
            settings.appearance[key] = value;
            describe();
            await this.appearanceChanged();
          }),
      );
  }
}
