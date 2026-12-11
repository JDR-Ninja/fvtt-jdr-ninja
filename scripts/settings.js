import { MODULE_ID, I18N, DEFAULT_ORIGIN, SETTINGS, emptyExclusions } from "./constants.js";
import { registerOverlaySettings } from "./overlay/settings.js";
import { registerStreamDeckSettings } from "./stream-deck/settings.js";
import { registerVariableSettings } from "./variables/settings.js";
import { registerCreatureSettings } from "./creatures/settings.js";

const noop = () => {};

/**
 * V14 opens a settings menu with `new menu.type()` then `render(true)` (`SettingsConfig#onOpenSubmenu`), and
 * `ApplicationV2#_insertElement` replaces a page element that has the same id. Registered directly, a window class
 * would strand the open window: still marked rendered and subscribed, but out of the page. The menu registers this
 * launcher instead; it is never rendered and forwards to the window's own singleton `open()`.
 */
export function menuLauncher(panel) {
  return class extends foundry.applications.api.ApplicationV2 {
    static panel = panel;
    async render() { return panel.open(); }
  };
}

/**
 * `menus.connections` is the Connections window class (with a static `open()`). The account credential, the overlay switches
 * and the overlay preferences have separate callbacks, so a local preference never resets account-bound state.
 */
export function registerSettings({ menus = {}, onAtlasChange = noop, onAtlasWorldChange = noop, onAccountChange = noop,
  onOverlaySwitch = noop, onOverlayPreference = noop, onStreamDeckChange = noop, onCreaturesChange = noop } = {}) {
  const launcher = panel => panel ? menuLauncher(panel) : undefined;
  // Connections is the module's one line in Configure Settings, for a player as for a GM: every other window opens from it
  // (the generators, the variables and the compatible macros included), from a directory shortcut or from another window.
  // The activations and preferences that Connections and the feature windows own are not listed at all.
  if (menus.connections) game.settings.registerMenu(MODULE_ID, "connections", {
    name: `${I18N}.menu.name`, label: `${I18N}.menu.label`, hint: `${I18N}.menu.hint`,
    icon: "fa-solid fa-link", type: launcher(menus.connections), restricted: false,
  });
  // One credential for every feature: the account's, saved in this browser (client scope).
  game.settings.register(MODULE_ID, SETTINGS.accountOrigin, {
    scope: "client", config: false, type: String, default: DEFAULT_ORIGIN, onChange: onAccountChange,
  });
  game.settings.register(MODULE_ID, SETTINGS.accountToken, {
    scope: "client", config: false, type: String, default: "", onChange: onAccountChange,
  });
  // Atlas: what is shared by every GM of this Foundry world. Only the switch resets the Atlas surface; the world is
  // part of the connection stamp, so a world picked while a request is in flight cancels it by itself.
  game.settings.register(MODULE_ID, SETTINGS.atlasEnabled, {
    scope: "world", config: false, type: Boolean, default: false, onChange: onAtlasChange,
  });
  game.settings.register(MODULE_ID, SETTINGS.atlasWorldId, {
    scope: "world", config: false, type: String, default: "", onChange: onAtlasWorldChange,
  });
  game.settings.register(MODULE_ID, SETTINGS.atlasCampaignId, {
    scope: "world", config: false, type: String, default: "",
  });
  game.settings.register(MODULE_ID, SETTINGS.atlasMarkClaimable, {
    scope: "world", config: false, type: Boolean, default: false,
  });
  // Article sync: the types and single articles left out, the secrets switch (off: GM secrets stay on the site), the
  // site state given to an article created from Foundry, and the bulk job being followed.
  game.settings.register(MODULE_ID, SETTINGS.atlasExclusions, {
    scope: "world", config: false, type: Object, default: emptyExclusions(),
  });
  game.settings.register(MODULE_ID, SETTINGS.atlasIncludeSecrets, {
    scope: "world", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, SETTINGS.atlasNewArticleAccess, {
    scope: "world", config: false, type: String, default: "draft",
  });
  game.settings.register(MODULE_ID, SETTINGS.atlasLiveJobId, {
    scope: "world", config: false, type: String, default: "",
  });
  // The time the GM was told that Atlas now uses the account connection (shown once).
  game.settings.register(MODULE_ID, SETTINGS.atlasAccountNotice, {
    scope: "world", config: false, type: String, default: "",
  });
  // The GM's language on the site, kept with the account it was read for: `{ account, locale, at }`.
  game.settings.register(MODULE_ID, SETTINGS.atlasSheetLocale, {
    scope: "client", config: false, type: Object, default: {},
  });
  registerCreatureSettings(onCreaturesChange);
  registerOverlaySettings({ onSwitch: onOverlaySwitch, onPreference: onOverlayPreference });
  registerStreamDeckSettings(onStreamDeckChange);
  registerVariableSettings();
}
