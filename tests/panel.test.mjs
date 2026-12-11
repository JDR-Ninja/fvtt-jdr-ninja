import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import Handlebars from "handlebars";
import { registerSettings } from "../scripts/settings.js";
import { PAIRING_TEMPLATE } from "../scripts/ui/pairing.js";
import { MENU_TEMPLATE } from "../scripts/ui/menu.js";
import { creatureClient } from "../scripts/creatures/api.js";

class Application {
  rendered = false;
  renders = [];
  fronted = 0;
  async render() { this.rendered = true; this.renders.push(await this._prepareContext()); return this; }
  async close() { this.rendered = false; return this; }
  bringToFront() { this.fronted++; }
  // The real mixin swaps the part's HTML: here the "HTML" is the list of fields the new content holds.
  _replaceHTML(result, content) { content.fields = result; }
}
globalThis.foundry = { applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: base => base } },
  utils: { escapeHTML: value => Handlebars.escapeExpression(value),
    isNewerVersion: (version, other) => String(version).localeCompare(String(other), undefined, { numeric: true }) > 0 } };
globalThis.game = { settings: { get: (_module, key) => key.endsWith("Token") ? "fixture-secret" : "https://www.jdr.ninja" },
  user: { isGM: true, name: "GM" }, world: { title: "Test world" }, i18n: { localize: key => key, format: key => key } };
const { ConnectionPanel, accountStatus, accountState, overlayState, creatureState, atlasState, streamDeckState } = await import("../scripts/connection-panel.js");
const { streamDeckBridge } = await import("../scripts/stream-deck/bridge.js");
const { MonsterGeneratorPanel, NpcGeneratorPanel } = await import("../scripts/creatures/panel.js");
const { VariablePanel } = await import("../scripts/variables/panel.js");
const { MacroArgumentsPanel } = await import("../scripts/variables/macro-panel.js");

const flush = () => new Promise(resolve => setImmediate(resolve));
// Earlier tests leave a locale installed: these ones compare keys, so they read the key itself as the text.
const keysAsText = () => { game.i18n = { localize: key => key, format: key => key }; };
/** Settings whose values a test controls; anything unset reads as saved tokens, the default site and switched-off features. */
const fixtureSettings = (values = {}) => ({ values,
  get: (_module, key) => key in values ? values[key] : key.endsWith("Token") ? "fixture-secret" : key.endsWith("Origin") ? "https://www.jdr.ninja" : false,
  set: async (_module, key, value) => { values[key] = value; } });
/** A GM world where the creature generators can import and Atlas can sync. */
const compatibleWorld = () => {
  game.system = { id: "dnd5e", title: "Dungeons & Dragons Fifth Edition", version: "5.3.3" };
  game.release = { generation: 14 };
};
const leaveWorld = () => { delete game.system; delete game.release; };
/** Records the answer a check gave, for the credential the panel holds now. */
const settle = (panel, kind, result) => { panel._results[kind] = { ...result, stamp: panel._stamp(kind) }; };
const withTemplate = async (language, callback) => {
  const copy = JSON.parse(await readFile(new URL(`../lang/${language}.json`, import.meta.url), "utf8"));
  const renderer = Handlebars.create();
  renderer.registerHelper("localize", key => copy[key] ?? key);
  renderer.registerPartial(PAIRING_TEMPLATE, await readFile(new URL("../templates/pairing.hbs", import.meta.url), "utf8"));
  renderer.registerPartial(MENU_TEMPLATE, await readFile(new URL("../templates/menu.hbs", import.meta.url), "utf8"));
  const render = renderer.compile(await readFile(new URL("../templates/connections.hbs", import.meta.url), "utf8"));
  return callback(render, copy);
};
/** A window element that holds no listener: what `bindMenus` needs of the root it is given. */
const noEvents = { addEventListener() {}, removeEventListener() {} };
const count = (html, pattern) => (html.match(pattern) ?? []).length;
const actionNames = state => state.actions.map(control => control.variant ? `${control.name}.${control.variant}` : control.name);

test("settings keep the account credential client-scoped and everything Atlas world-scoped, outside native configuration fields", () => {
  const settings = [];
  let menu;
  const previous = game.settings;
  game.settings = { register: (_module, key, options) => settings.push({ key, ...options }),
    registerMenu: (_module, key, options) => { if (key === "connections") menu = options; } };
  try { registerSettings({ menus: { connections: ConnectionPanel } }); } finally { game.settings = previous; }
  assert.equal(settings.length, 25);
  // Atlas has no credential setting: the account's token and address are the only ones. Its own settings are the world, the
  // exclusions, the secrets switch, the state of a new article, the live job and the one-time notice,
  // plus the GM's language on the site, which belongs to the account and stays in the browser with it.
  assert.deepEqual(settings.map(setting => setting.key).filter(key => key.startsWith("atlas")).sort(),
    ["atlasAccountNotice", "atlasCampaignId", "atlasEnabled", "atlasExclusions", "atlasIncludeSecrets", "atlasLiveJobId",
      "atlasMarkClaimable", "atlasNewArticleAccess", "atlasSheetLocale", "atlasWorldId"]);
  const byKey = key => settings.find(setting => setting.key === key);
  assert.deepEqual(["atlasExclusions", "atlasIncludeSecrets", "atlasNewArticleAccess", "atlasLiveJobId", "atlasWorldId"].map(key => [byKey(key).type, byKey(key).default]),
    [[Object, { types: [], articles: [] }], [Boolean, false], [String, "draft"], [String, ""], [String, ""]]);
  for (const setting of settings) {
    assert.equal(setting.scope, setting.key === "variablesPersonal" ? "user" : setting.key === "variablesWorld" || (setting.key.startsWith("atlas") && setting.key !== "atlasSheetLocale") ? "world" : "client");
  }
  const toggle = settings.find(setting => setting.key === "atlasEnabled");
  assert.equal(toggle.type, Boolean);
  assert.equal(toggle.default, false);
  for (const key of ["overlayEnabled", "overlayTableCommandsEnabled"]) {
    const setting = settings.find(setting => setting.key === key);
    assert.equal(setting.type, Boolean);
    assert.equal(setting.default, false);
    assert.equal(setting.scope, "client");
  }
  assert.equal(menu.restricted, false);
  assert(menu.type.prototype instanceof Application);
  assert.equal(menu.type.panel, ConnectionPanel);
});

test("the settings tab lists one line, Connections, and no setting of the module is a native line", () => {
  const settings = new Map(), menus = new Map();
  const callbacks = { onAtlasChange() {}, onAccountChange() {}, onOverlaySwitch() {}, onOverlayPreference() {}, onStreamDeckChange() {}, onCreaturesChange() {} };
  const previous = game.settings, previousGM = game.user.isGM;
  game.settings = { register: (_module, key, options) => settings.set(key, options), registerMenu: (_module, key, options) => menus.set(key, options) };
  try {
    for (const isGM of [true, false]) {
      game.user.isGM = isGM;
      settings.clear(); menus.clear();
      registerSettings({ menus: { connections: ConnectionPanel }, ...callbacks });
      assert.deepEqual([...menus.keys()], ["connections"], `GM ${isGM}`);
      // V14 SettingsConfig#_prepareCategoryData lists the `config` settings of a module after all its menus.
      assert.deepEqual([...settings].filter(([, setting]) => setting.config).map(([key]) => key), [], `GM ${isGM}`);
      for (const [key, setting] of settings) {
        assert.equal(setting.name, undefined, key);
        assert.equal(setting.hint, undefined, key);
      }
      assert.equal(settings.size, 25);
    }
    // The saved values survive: keys, scopes, defaults, choices and callbacks are those of the native lines.
    const field = key => settings.get(key);
    assert.deepEqual([field("atlasEnabled").scope, field("atlasEnabled").default, field("atlasEnabled").onChange], ["world", false, callbacks.onAtlasChange]);
    assert.deepEqual([field("creaturesEnabled").scope, field("creaturesEnabled").default, field("creaturesEnabled").onChange], ["client", false, callbacks.onCreaturesChange]);
    assert.deepEqual([field("overlayEnabled").scope, field("overlayEnabled").default, field("overlayEnabled").onChange], ["client", false, callbacks.onOverlaySwitch]);
    assert.deepEqual([field("overlayTableCommandsEnabled").default, field("overlayTableCommandsEnabled").onChange], [false, callbacks.onOverlaySwitch]);
    assert.deepEqual([field("streamDeckEnabled").scope, field("streamDeckEnabled").default, field("streamDeckEnabled").onChange], ["client", false, callbacks.onStreamDeckChange]);
    const filter = field("overlayForwardFilter"), hold = field("overlayCardHoldSeconds");
    assert.deepEqual([filter.type, filter.default, Object.keys(filter.choices), filter.onChange], [String, "allPublic", ["allPublic", "playersOnly"], callbacks.onOverlayPreference]);
    assert.deepEqual([hold.type, hold.default, Object.keys(hold.choices), hold.onChange], [String, "0", ["0", "1", "2", "3", "5"], callbacks.onOverlayPreference]);
  } finally { game.settings = previous; game.user.isGM = previousGM; }
});

test("Connections is the module's one settings line: a launcher that opens the window's singleton, never a second window", async () => {
  const menus = new Map();
  const previous = game.settings;
  game.settings = { register() {}, registerMenu: (_module, key, options) => menus.set(key, options) };
  try {
    // Window classes handed over for the lines that are gone register nothing.
    registerSettings({ menus: { connections: ConnectionPanel, monster: MonsterGeneratorPanel, npc: NpcGeneratorPanel,
      variables: VariablePanel, macroArguments: MacroArgumentsPanel } });
  } finally { game.settings = previous; }
  assert.deepEqual([...menus.keys()], ["connections"]);
  const menu = menus.get("connections");
  assert.equal(menu.name, "JDRNINJA.menu.name");
  assert.equal(menu.label, "JDRNINJA.menu.label");
  assert.equal(menu.icon, "fa-solid fa-link");
  assert.equal(menu.restricted, false, "a player has the line too");
  // The strings of the removed lines are gone from every language.
  for (const locale of ["fr", "en", "es", "de", "it"]) {
    const copy = JSON.parse(await readFile(new URL(`../lang/${locale}.json`, import.meta.url), "utf8"));
    for (const key of ["variables.menu.variablesButton", "variables.menu.macroArgumentsButton", "creatures.monsterMenuHint", "creatures.npcMenuHint"]) {
      assert.equal(copy[`JDRNINJA.${key}`], undefined, `${locale} ${key}`);
    }
    assert.notEqual(copy["JDRNINJA.variables.hint"], copy["JDRNINJA.variables.macroHint"], locale);
  }
  assert(menu.type.prototype instanceof Application);
  assert(!(menu.type.prototype instanceof ConnectionPanel));
  // V14 SettingsConfig#onOpenSubmenu: `new menu.type()` then `render(true)`.
  const open = ConnectionPanel.open, opened = { window: "connections" };
  ConnectionPanel.open = () => opened;
  try { assert.equal(await new menu.type().render(true), opened); }
  finally { ConnectionPanel.open = open; }
});

test("Connections has one window: reopening fronts it, the menu reuses it and closing allows a fresh one", async () => {
  const first = ConnectionPanel.open();
  await flush();
  assert.equal(first.renders.length, 1);
  assert.equal(ConnectionPanel.open(), first);
  const previous = game.settings;
  let menu;
  game.settings = { register() {}, registerMenu: (_module, key, options) => { if (key === "connections") menu = options; } };
  try { registerSettings({ menus: { connections: ConnectionPanel } }); } finally { game.settings = previous; }
  assert.equal(await new menu.type().render(true), first);
  assert.equal(first.renders.length, 1);
  assert.equal(first.fronted, 2);
  await first.close();
  assert.equal(ConnectionPanel.instance, null);
  const second = ConnectionPanel.open();
  assert.notEqual(second, first);
  await second.close();
});

test("the Connections window is titled like its menu", () => {
  assert.equal(ConnectionPanel.DEFAULT_OPTIONS.window.title, "JDRNINJA.menu.name");
  assert.equal(ConnectionPanel.DEFAULT_OPTIONS.window.icon, "fa-solid fa-link");
});

test("render context never contains saved credentials or equates a stored token with verified authentication", async () => {
  keysAsText();
  const panel = new ConnectionPanel();
  const context = await panel._prepareContext();
  assert(!JSON.stringify(context).includes("fixture-secret"));
  assert.equal(context.account.state, "unchecked");
  assert.equal(context.account.pill.label, "JDRNINJA.status.saved");
  assert.equal(context.account.label, "");
  settle(panel, "account", { ok: true, label: "Test account", allowed: false });
  const checked = await panel._prepareContext();
  assert(!JSON.stringify(checked).includes("fixture-secret"));
  assert.equal(checked.account.state, "verified");
  assert.equal(checked.account.pill.label, "JDRNINJA.panel.state.active");
  assert.equal(checked.account.label, "Test account");
});

test("a player sees the account, Stream Deck and the overlay, never the creatures or Atlas", async () => {
  const previous = game.user.isGM;
  game.user.isGM = false;
  try {
    const context = await new ConnectionPanel()._prepareContext();
    assert.equal(context.isGM, false);
    assert.deepEqual(context.features.map(feature => feature.id), ["stream-deck", "overlay"]);
    assert.equal(context.atlas, undefined);
  } finally { game.user.isGM = previous; }
});

test("a subscription link appears only where a subscription is missing, never for a missing account", async () => {
  keysAsText();
  const savedAccess = creatureClient.access, savedSettings = game.settings;
  compatibleWorld();
  try {
    await withTemplate("fr", async render => {
      for (const [values, account, atlas, access, links] of [
        [{ accountToken: "" }, null, null, null, []],
        [{}, null, null, null, []],
        [{ overlayEnabled: true }, { ok: false, reason: "unauthorized" }, null, null, []],
        [{ overlayEnabled: true }, { ok: true, label: "GM", allowed: false }, null, null, ["overlay"]],
        [{ overlayEnabled: true, creaturesEnabled: true }, { ok: true, label: "GM", allowed: true }, null,
          { allowed: false, entitled: false, reason: "tierRequired" }, ["creatures"]],
        [{ atlasEnabled: true, atlasWorldId: "world-1" }, { ok: true, label: "GM", allowed: true },
          { ok: true, worlds: [{ id: "world-1", title: "World", canSync: false }] }, null, ["atlas"]],
        [{ atlasEnabled: true, atlasWorldId: "world-1" }, { ok: true, label: "GM", allowed: true },
          { ok: true, worlds: [{ id: "world-1", title: "World", canSync: true }] }, null, []],
      ]) {
        game.settings = fixtureSettings(values);
        creatureClient.access = access;
        const panel = new ConnectionPanel();
        if (account) settle(panel, "account", account);
        if (atlas) settle(panel, "atlas", atlas);
        const html = render(await panel._prepareContext());
        assert.deepEqual([...html.matchAll(/data-jdr-subscriptions="(\w+)"/g)].map(match => match[1]), links, JSON.stringify(values));
        // The overlay has its own offers page; every other link opens the subscriptions of the site.
        for (const link of html.matchAll(/<a href="([^"]+)"[^>]*data-jdr-subscriptions="(\w+)"/g)) {
          const path = link[2] === "overlay" ? "/vtt-overlay/abonnement" : "/abonnements";
          assert(link[0].startsWith(`<a href="https://www.jdr.ninja${path}" target="_blank" rel="noopener noreferrer"`), link[0]);
        }
        // Nothing carries a premium marker.
        assert(!html.includes("fa-gem")); assert(!html.includes("(Premium)"));
      }
      // The links follow the saved site address, not the default one.
      game.settings = fixtureSettings({ accountOrigin: "http://localhost:3000", atlasEnabled: true, atlasWorldId: "world-1" });
      const localPanel = new ConnectionPanel();
      settle(localPanel, "account", { ok: true, label: "GM", allowed: true });
      settle(localPanel, "atlas", { ok: true, worlds: [{ id: "world-1", title: "World", canSync: false }] });
      const local = render(await localPanel._prepareContext());
      assert(local.includes('<a href="http://localhost:3000/abonnements" target="_blank" rel="noopener noreferrer" data-jdr-subscriptions="atlas">'));
    });
  } finally { creatureClient.access = savedAccess; game.settings = savedSettings; leaveWorld(); }
});

test("the panel serializes operations and closing aborts a pending flow without rendering a late result", async () => {
  const panel = new ConnectionPanel();
  let signal;
  let release;
  const pending = panel._run("account", async currentSignal => {
    signal = currentSignal;
    return new Promise(resolve => { release = resolve; });
  });
  // Allow the initial render and action to begin.
  await flush();
  let duplicate = false;
  await panel._run("account", async () => { duplicate = true; });
  assert.equal(duplicate, false);
  await panel.close();
  assert.equal(signal.aborted, true);
  const rendersAtClose = panel.renders.length;
  release({ ok: true, label: "Late account", allowed: true });
  await pending;
  assert.equal(panel._results.account, null);
  assert.equal(panel.renders.length, rendersAtClose);
  assert.equal(panel._operation, null);
});

test("a cancelled challenge is removed and another attempt is allowed", async () => {
  const panel = new ConnectionPanel();
  const challenge = { userCode: "fixture-code", verificationUrl: "https://www.jdr.ninja/vtt-overlay/lier" };
  panel._connections.pairAccount = async options => {
    await options.onChallenge(challenge);
    return new Promise(resolve => options.signal.addEventListener("abort", () => resolve({ ok: false, reason: "cancelled" }), { once: true }));
  };
  const pending = panel._pair();
  await flush();
  assert.equal((await panel._prepareContext()).account.state, "pairing");
  // The code is the shared component's: the window renders what the flow holds.
  assert.deepEqual((await panel._prepareContext()).pairing.challenge, challenge);
  panel._cancel();
  await pending;
  assert.equal(panel._flow.challenge, null);
  assert.equal(panel._operation, null);
  assert.equal(panel._pairing, null);
  await panel._run("account", async () => ({ ok: true, label: "Another account", allowed: true }));
  assert.equal(panel._results.account.label, "Another account");
});

test("the real template renders every locale, keeps creatures and Atlas from players, and escapes server-provided labels", async () => {
  const source = await readFile(new URL("../templates/connections.hbs", import.meta.url), "utf8");
  const partial = await readFile(new URL("../templates/pairing.hbs", import.meta.url), "utf8");
  const previousGM = game.user.isGM;
  try {
    for (const locale of ["fr", "en", "es", "de", "it"]) {
      const copy = JSON.parse(await readFile(new URL(`../lang/${locale}.json`, import.meta.url), "utf8"));
      game.i18n = { localize: key => copy[key] ?? key, format: (key, values) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), copy[key] ?? key) };
      const renderer = Handlebars.create();
      renderer.registerHelper("localize", key => copy[key] ?? key);
      renderer.registerPartial(PAIRING_TEMPLATE, partial);
      renderer.registerPartial(MENU_TEMPLATE, await readFile(new URL("../templates/menu.hbs", import.meta.url), "utf8"));
      const render = renderer.compile(source);
      game.user.isGM = true;
      const panel = new ConnectionPanel();
      settle(panel, "account", { ok: true, label: '<img src=x onerror="fixture()">', allowed: true });
      const context = await panel._prepareContext();
      context.features.find(feature => feature.id === "atlas").summary = '<img src=y onerror="fixture()">';
      context.busy = true;
      context.pairing = { active: true, error: "", instruction: copy["JDRNINJA.pairing.instruction"],
        challenge: { userCode: "ABCD-EFGH", verificationUrl: "https://www.jdr.ninja/vtt-overlay/lier?code=ABCD-EFGH" } };
      const html = render(context);
      assert(!html.includes("JDRNINJA."), `${locale}: unresolved locale key`);
      assert(!html.includes("<img"));
      assert(html.includes("&lt;img src&#x3D;x") && html.includes("&lt;img src&#x3D;y"));
      assert(!html.includes("fixture-secret"));
      // No Atlas credential at all: no token field, one site address for the whole module.
      assert(!html.includes('name="atlasToken"'));
      assert.equal(count(html, /name="accountOrigin"/g), 1);
      assert.equal(count(html, /type="url"/g), 1);
      assert(!html.includes('name="atlasOrigin"'));
      assert(html.includes('name="atlasEnabled" type="checkbox"'));
      assert(html.includes('data-compatibility="dndRequired"'));
      assert(html.includes(Handlebars.escapeExpression(copy["JDRNINJA.creatures.compatibility.dndRequired"])));
      assert(html.includes('data-action="cancel"'));
      assert(html.includes("ABCD-EFGH"));
      game.user.isGM = false;
      const player = render(await new ConnectionPanel()._prepareContext());
      for (const hook of ['name="atlasEnabled"', 'name="creaturesEnabled"']) {
        assert(!player.includes(hook), `${locale}: ${hook}`);
      }
      assert.equal(count(player, /name="accountOrigin"/g), 1, locale);
      // States are pills with an icon and their text, never badges; the blocks are a card, rows and sections, never fieldsets.
      assert(!html.includes("<fieldset") && !html.includes("<legend") && !html.includes('class="badge'));
      for (const action of [...html.matchAll(/data-action="(\w+)"/g), ...player.matchAll(/data-action="(\w+)"/g)]) {
        assert.equal(typeof ConnectionPanel.DEFAULT_OPTIONS.actions[action[1]], "function", action[1]);
      }
    }
  } finally { game.user.isGM = previousGM; }
});

test("the integration checkbox persists a boolean, checks a saved world token as it turns on, and refuses a player", async () => {
  const saved = [], checks = [];
  const previous = game.settings;
  const previousGM = game.user.isGM;
  game.settings = { ...previous, set: async (_module, key, value) => saved.push([key, value]) };
  const panel = new ConnectionPanel();
  panel._autoCheck = kind => checks.push(kind);
  try {
    await panel._toggleAtlas({ currentTarget: { checked: true } });
    await panel._toggleAtlas({ currentTarget: { checked: false } });
    assert.deepEqual(saved, [["atlasEnabled", true], ["atlasEnabled", false]]);
    assert.deepEqual(checks, ["atlas"]);
    game.user.isGM = false;
    await panel._toggleAtlas({ currentTarget: { checked: true } });
    assert.equal(saved.length, 2);
  } finally { game.settings = previous; game.user.isGM = previousGM; }
});

test("cancelling before the initial render completes prevents a local operation", async () => {
  const panel = new ConnectionPanel();
  let finishRender;
  panel.render = () => new Promise(resolve => { finishRender = resolve; });
  let changed = false;
  const pending = panel._run("account", async () => { changed = true; });
  await panel.close();
  finishRender();
  await pending;
  assert.equal(changed, false);
});

test("the account banner maps each state to one pill, its message and only the actions that state needs", () => {
  keysAsText();
  const row = state => [state.state, state.pill.level, state.pill.label, actionNames(state), state.error];
  assert.deepEqual(row(accountState({ configured: false })),
    ["none", "neutral", "JDRNINJA.status.disconnected", ["pair.bright"], ""]);
  const none = accountState({ configured: false, result: { ok: false, reason: "unconfigured" } });
  assert.deepEqual([none.state, none.intro, none.link.kind, none.link.href], ["none", "JDRNINJA.account.needed", "account", "https://www.jdr.ninja/abonnements"]);
  assert.deepEqual(row(accountState({ configured: false, pairing: true })), ["pairing", "info", "JDRNINJA.panel.state.pending", [], ""]);
  const checking = accountState({ configured: true, checking: true });
  assert.deepEqual([...row(checking), checking.pill.icon], ["checking", "info", "JDRNINJA.panel.state.checking", ["disconnectAccount.jn-danger"], "", "fa-spinner fa-spin"]);
  const verified = accountState({ configured: true, result: { ok: true, label: "Demo GM", allowed: false } });
  assert.deepEqual([...row(verified), verified.label, verified.intro, verified.link],
    ["verified", "success", "JDRNINJA.panel.state.active", ["pair", "disconnectAccount.jn-danger"], "", "Demo GM", "", null]);
  assert.equal(verified.actions[0].label, "JDRNINJA.account.change");
  for (const reason of ["network", "server", "rateLimited", "invalidClientHeader"]) {
    const state = accountState({ configured: true, result: { ok: false, reason } });
    assert.deepEqual(row(state), ["retry", "error", "JDRNINJA.panel.state.error", ["checkAccount", "disconnectAccount.jn-danger"], `JDRNINJA.error.${reason}`], reason);
    assert.equal(state.actions[0].label, "JDRNINJA.button.retry");
  }
  for (const reason of ["unauthorized", "invalidResponse"]) {
    const state = accountState({ configured: true, result: { ok: false, reason } });
    assert.deepEqual(row(state), ["reconnect", "error", "JDRNINJA.panel.state.error", ["pair", "disconnectAccount.jn-danger"], `JDRNINJA.error.${reason}`], reason);
    assert.equal(state.actions[0].label, "JDRNINJA.button.reconnect");
  }
  assert.deepEqual(row(accountState({ configured: true })), ["unchecked", "warning", "JDRNINJA.status.saved", ["checkAccount", "disconnectAccount.jn-danger"], ""]);
  // A failed pairing keeps the state of the saved credential and adds its own message.
  assert.deepEqual(row(accountState({ configured: true, result: { ok: true, label: "Demo GM" }, error: "Denied" })),
    ["verified", "success", "JDRNINJA.panel.state.active", ["pair", "disconnectAccount.jn-danger"], "Denied"]);
  // An outdated module has its own sentence, not an « error » key of its own.
  assert.equal(accountState({ configured: true, result: { ok: false, reason: "moduleOutdated" } }).error, "JDRNINJA.status.moduleOutdated");
  assert.equal(accountStatus({ configured: true, result: { ok: true }, checking: true }), "checking");
  assert.equal(accountStatus({ configured: true, result: { ok: false, reason: "unconfigured" } }), "unchecked");
});

test("the overlay row needs the account, then its subscription, and says which step is missing", () => {
  keysAsText();
  const row = state => [state.state, state.pill.level, state.pill.label, state.step?.level ?? null, state.step?.role ?? null, state.step?.text ?? null];
  assert.deepEqual(row(overlayState({ enabled: false, account: "verified", allowed: true })), ["disabled", "neutral", "JDRNINJA.panel.state.disabled", null, null, null]);
  assert.deepEqual(row(overlayState({ enabled: true, legacy: true, account: "verified", allowed: true })),
    ["unavailable", "error", "JDRNINJA.panel.state.unavailable", "error", "alert", "JDRNINJA.overlay.error.legacyActive"]);
  assert.deepEqual(row(overlayState({ enabled: true, account: "none" })),
    ["accountRequired", "warning", "JDRNINJA.panel.state.accountRequired", "warning", "status", "JDRNINJA.panel.step.connectAccount"]);
  assert.deepEqual(row(overlayState({ enabled: true, account: "checking" })), ["checking", "info", "JDRNINJA.panel.state.checking", null, null, null]);
  const limited = overlayState({ enabled: true, account: "verified", allowed: false });
  assert.deepEqual([...row(limited), limited.step.link.kind],
    ["subscriptionRequired", "warning", "JDRNINJA.panel.state.subscriptionRequired", "warning", "status", "JDRNINJA.overlay.error.notEntitled", "overlay"]);
  assert.deepEqual(row(overlayState({ enabled: true, account: "verified", allowed: true })), ["active", "success", "JDRNINJA.panel.state.active", null, null, null]);
  assert.equal(overlayState({ enabled: true, account: "reconnect" }).step.text, "JDRNINJA.panel.step.reconnectAccount");
  for (const account of ["retry", "unchecked"]) {
    assert.deepEqual(row(overlayState({ enabled: true, account })),
      ["attention", "warning", "JDRNINJA.panel.state.attention", "warning", "status", "JDRNINJA.panel.step.checkAccount"], account);
  }
});

test("the creatures row puts the system first, asks for no second permission, and has no button and no step once active", () => {
  keysAsText();
  const compatible = { compatible: true, code: "compatible", label: "compatible" };
  const state = options => creatureState({ compatibility: compatible, ...options });
  const row = value => [value.state, value.pill.level, value.pill.label, value.step?.text ?? null, value.step?.action?.name ?? null, value.step?.link?.kind ?? null];
  // Another game system cannot import at all; an untested version only warns. Both name the cause and the requirement.
  const other = creatureState({ compatibility: { compatible: false, code: "dndRequired", label: "D&D required", current: "System: pf2e" }, restriction: "disabled" });
  assert.deepEqual([...row(other), other.step.detail, other.step.role], ["incompatible", "error", "D&D required", "System: pf2e", null, null, "JDRNINJA.creatures.error.incompatibleSystem", "alert"]);
  const version = creatureState({ compatibility: { compatible: false, code: "versionUnsupported", label: "Untested version", current: "System: dnd5e 4" } });
  assert.deepEqual(row(version).slice(0, 3), ["incompatible", "warning", "Untested version"]);
  assert.deepEqual(row(state({ restriction: "disabled" })), ["disabled", "neutral", "JDRNINJA.panel.state.disabled", null, null, null]);
  assert.deepEqual(row(state({ restriction: "connectionRequired" })),
    ["accountRequired", "warning", "JDRNINJA.panel.state.accountRequired", "JDRNINJA.panel.step.connectAccount", null, null]);
  assert.deepEqual(row(state({ checking: true })), ["checking", "info", "JDRNINJA.panel.state.checking", null, null, null]);
  // One word for « it works »: the same pill as every other feature, and nothing to add under it.
  const available = state({ access: { allowed: true, entitled: true } });
  assert.deepEqual(row(available), ["available", "success", "JDRNINJA.panel.state.active", null, null, null]);
  assert.deepEqual(row(state({ access: { allowed: false, entitled: false, reason: "tierRequired" } })),
    ["tierRequired", "warning", "JDRNINJA.panel.state.subscriptionRequired", "JDRNINJA.creatures.error.tierRequired", null, "creatures"]);
  for (const reason of ["unauthorized", "wrongDeviceKind"]) {
    assert.deepEqual(row(state({ result: { ok: false, reason } })), ["attention", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.panel.step.reconnectAccount", null, null], reason);
  }
  assert.deepEqual(row(state({})), ["notChecked", "neutral", "JDRNINJA.status.saved", "", "checkCreatures", null]);
  for (const reason of ["verificationUnavailable", "apiUnavailable", "network", "somethingNew"]) {
    const failed = state({ result: { ok: false, reason } });
    assert.deepEqual([...row(failed), failed.step.role, failed.step.action.label],
      ["unavailable", "error", "JDRNINJA.panel.state.unavailable", `JDRNINJA.creatures.error.${reason}`, "checkCreatures", null, "alert", "JDRNINJA.button.retry"], reason);
  }
  // A grant wins over an older failure of this window.
  assert.equal(state({ access: { allowed: true }, result: { ok: false, reason: "network" } }).state, "available");
  // No state asks for a new authorization any more: one approval grants the generators with everything else.
  const every = [other, version, state({ restriction: "disabled" }), state({ restriction: "connectionRequired" }), state({ checking: true }), available,
    state({ access: { allowed: false, reason: "tierRequired" } }), state({ result: { ok: false, reason: "unauthorized" } }), state({}),
    state({ result: { ok: false, reason: "network" } })];
  assert.deepEqual(every.filter(value => value.step?.action?.name === "pairCreatures"), []);
  assert.deepEqual(every.filter(value => /permission/i.test(value.pill.label) || /devicePermission/.test(value.step?.text ?? "")), []);
});

test("the Atlas row follows the account, then the worlds the account owns, and offers a new check only after a failure", () => {
  keysAsText();
  const row = value => [value.state, value.pill.level, value.pill.label, value.step?.text ?? null, value.step?.action?.name ?? null, value.label];
  const world = (canSync = true) => ({ ok: true, worlds: [{ id: "world-1", title: "Sunken Crown", canSync }, { id: "world-2", title: "Other", canSync: true }] });
  const atlas = options => atlasState({ enabled: true, account: "verified", worldId: "world-1", ...options });
  assert.deepEqual(row(atlasState({ enabled: true, notice: "Legacy module", account: "verified" })), ["unavailable", "error", "JDRNINJA.panel.state.unavailable", "Legacy module", null, ""]);
  assert.deepEqual(row(atlasState({ enabled: false, account: "verified" })), ["disabled", "neutral", "JDRNINJA.panel.state.disabled", null, null, ""]);
  // The account comes first, and says what it needs.
  assert.deepEqual(row(atlasState({ enabled: true, account: "none" })), ["accountRequired", "warning", "JDRNINJA.panel.state.accountRequired", "JDRNINJA.panel.step.connectAccount", null, ""]);
  assert.deepEqual(row(atlasState({ enabled: true, account: "reconnect" })), ["attention", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.panel.step.reconnectAccount", null, ""]);
  assert.deepEqual(row(atlasState({ enabled: true, account: "unchecked" })), ["attention", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.panel.step.checkAccount", null, ""]);
  assert.deepEqual(row(atlasState({ enabled: true, account: "checking" })), ["checking", "info", "JDRNINJA.panel.state.checking", null, null, ""]);
  assert.deepEqual(row(atlas({ checking: true })), ["checking", "info", "JDRNINJA.panel.state.checking", null, null, ""]);
  // Then the worlds: none owned, none chosen, a chosen one that is not the account's, one the plan does not allow, or active.
  assert.deepEqual(row(atlas({ result: { ok: true, worlds: [] } })), ["actionRequired", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.sync.noWorld", null, ""]);
  assert.deepEqual(row(atlas({ worldId: "", result: world() })), ["actionRequired", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.sync.header.pickWorld", null, ""]);
  assert.deepEqual(row(atlas({ worldId: "gone", result: world() })), ["actionRequired", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.sync.blocked.notOwner", null, ""]);
  const limited = atlas({ result: world(false) });
  assert.deepEqual([...row(limited), limited.step.link.kind],
    ["subscriptionRequired", "warning", "JDRNINJA.panel.state.subscriptionRequired", "JDRNINJA.sync.blocked.subscription", null, "", "atlas"]);
  assert.deepEqual(row(atlas({ result: world() })), ["active", "success", "JDRNINJA.panel.state.active", null, null, "Sunken Crown"]);
  // A refused token needs the account again; any other failure can be retried.
  assert.deepEqual(row(atlas({ result: { ok: false, reason: "unauthorized" } })), ["attention", "warning", "JDRNINJA.panel.state.attention", "JDRNINJA.panel.step.reconnectAccount", null, ""]);
  const failed = atlas({ result: { ok: false, reason: "network" } });
  assert.deepEqual([...row(failed), failed.step.role, failed.step.action.label], ["failed", "error", "JDRNINJA.panel.state.error", "JDRNINJA.error.network", "checkAtlas", "", "alert", "JDRNINJA.button.retry"]);
  assert.equal(atlas({ result: { ok: false, reason: "moduleOutdated" } }).step.text, "JDRNINJA.status.moduleOutdated");
  assert.deepEqual(row(atlas({})), ["unchecked", "warning", "JDRNINJA.status.saved", "", "checkAtlas", ""]);
  // A failed attempt of the window says why without changing the state of the row.
  const kept = atlas({ result: world(), error: "Refused" });
  assert.deepEqual([kept.state, kept.step.text, kept.label], ["active", "Refused", "Sunken Crown"]);
});

test("the Stream Deck row carries the pill of the bridge state and asks for the companion key only when it is missing", async () => {
  keysAsText();
  const saved = streamDeckBridge.state;
  try {
    for (const [state, level] of [["ready", "success"], ["connecting", "warning"], ["disabled", "neutral"], ["disconnected", "error"], ["unconfigured", "warning"]]) {
      streamDeckBridge.state = state;
      const row = (await new ConnectionPanel()._prepareContext()).features[0];
      assert.equal(row.id, "stream-deck");
      assert.equal(row.pill.level, level, state);
      assert.equal(row.pill.label, `JDRNINJA.streamDeck.state.${state}`);
      assert.equal(row.step?.text ?? null, state === "unconfigured" ? "JDRNINJA.panel.step.streamDeckKey" : null, state);
      assert.equal(row.step?.action ?? null, null);
    }
    assert.deepEqual(streamDeckState("unconfigured").step.role, "status");
  } finally { streamDeckBridge.state = saved; }
});

test("the Stream Deck pill follows the bridge without a new render, and closing stops it", async () => {
  keysAsText();
  const pill = { className: "", icon: { className: "" }, text: { textContent: "" },
    querySelector(selector) { return selector === "[data-pill-icon]" ? this.icon : this.text; } };
  const panel = new ConnectionPanel();
  panel.rendered = true;
  panel.element = { querySelector: selector => selector === "[data-stream-deck-status]" ? pill : null, ...noEvents };
  const saved = streamDeckBridge.state;
  try {
    // A second render never adds a second subscription.
    panel._onRender({}, {});
    panel._onRender({}, {});
    streamDeckBridge.notify("ready");
    assert.equal(pill.className, "jn-pill jn-pill--success");
    assert.equal(pill.icon.className, "fa-solid fa-circle-check");
    assert.equal(pill.text.textContent, "JDRNINJA.streamDeck.state.ready");
    streamDeckBridge.notify("disconnected", "connectionFailed");
    assert.equal(pill.className, "jn-pill jn-pill--error");
    assert.equal(pill.text.textContent, "JDRNINJA.streamDeck.state.disconnected");
    await panel.close();
    streamDeckBridge.notify("ready");
    assert.equal(pill.text.textContent, "JDRNINJA.streamDeck.state.disconnected");
  } finally { await panel.close(); streamDeckBridge.state = saved; streamDeckBridge.error = ""; }
});

/** A window for a signed-in GM whose every feature works: the resting state of the first mock (C1). */
const workingWindow = async ({ values = {}, account = { ok: true, label: "Miguel", allowed: true }, atlas = true, todo = 0 } = {}) => {
  game.settings = fixtureSettings({ streamDeckEnabled: true, overlayEnabled: true, creaturesEnabled: true, atlasEnabled: true, atlasWorldId: "world-1", ...values });
  creatureClient.access = { allowed: true, entitled: true };
  streamDeckBridge.state = "ready";
  const panel = new ConnectionPanel();
  if (account) settle(panel, "account", account);
  if (atlas) settle(panel, "atlas", { ok: true, worlds: [{ id: "world-1", title: "Althar", canSync: true }] });
  ConnectionPanel.atlasTodoCount = () => todo;
  return panel;
};
/** Runs a mock's test in a GM world, restoring everything it changed. */
const inWorld = async (callback) => {
  const savedSettings = game.settings, savedAccess = creatureClient.access, savedBridge = streamDeckBridge.state, savedGM = game.user.isGM;
  const savedTodo = ConnectionPanel.atlasTodoCount;
  compatibleWorld();
  game.user.isGM = true;
  try { return await callback(); }
  finally {
    game.settings = savedSettings; creatureClient.access = savedAccess; streamDeckBridge.state = savedBridge; game.user.isGM = savedGM;
    ConnectionPanel.atlasTodoCount = savedTodo; leaveWorld(); keysAsText();
  }
};
/** The language of a locale installed as the interface's, with the placeholders of `format` filled in. */
const installLocale = copy => {
  game.i18n = { localize: key => copy[key] ?? key,
    format: (key, values) => Object.entries(values).reduce((sentence, [name, value]) => sentence.replace(`{${name}}`, value), copy[key] ?? key) };
};
const textOf = html => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("Connections shows each connection once: the account on one line with no card, then one row per feature (C1)", async () => {
  keysAsText();
  await inWorld(async () => {
    for (const language of ["en", "fr"]) await withTemplate(language, async (render, copy) => {
      const html = render(await (await workingWindow())._prepareContext());
      // No card and no box: the account is a section with a rule under it, the rows are a list with a rule between them.
      assert(!html.includes("jn-card") && !html.includes("<fieldset") && !html.includes("<legend") && !html.includes('class="badge'), language);
      assert(html.includes('<section class="jn-banner jn-account" role="group" aria-labelledby="jdr-ninja-account-name" data-state="verified">'));
      assert(html.includes('<h3 id="jdr-ninja-account-name" data-connection-label="account">Miguel</h3>'));
      assert(html.includes('<ul class="jn-rows jn-features">'));
      assert.deepEqual([...html.matchAll(/data-feature="([\w-]+)"/g)].map(match => match[1]), ["stream-deck", "overlay", "creatures", "atlas"]);
      for (const service of ["stream-deck", "overlay", "creatures", "atlas"]) {
        assert(html.includes(`<h4 id="jdr-ninja-service-${service}">`), service);
        assert(html.includes(`role="group" aria-labelledby="jdr-ninja-service-${service}"`), service);
      }
      // The section titles, the duplicated blocks, the shortcuts and the information icon left the window.
      assert(!html.includes("jn-status") && !html.includes("jn-services") && !html.includes("jn-section__title") && !html.includes("jn-info"));
      for (const key of ["panel.intro", "account.hint", "atlas.hint", "panel.enableBrowser", "panel.enableWorld", "creatures.permissionHint",
        "account.disconnect", "account.limited", "atlas.heading"]) {
        assert(!html.includes(`JDRNINJA.${key}`) && !(`JDRNINJA.${key}` in copy), key);
      }
      // The words the window no longer reads are not rendered, whatever the language still holds.
      for (const key of ["panel.features", "field.serverHint", "account.deviceName", "account.manualHint", "streamDeck.enableHint", "account.needed",
        "panel.step.creaturesAvailable", "pairing.creatures"]) {
        assert(!html.includes(Handlebars.escapeExpression(copy[`JDRNINJA.${key}`] ?? "\u0000")), key);
      }
      for (const action of ["manageAccount", "saveAtlas", "pairCreatures"]) {
        assert(!html.includes(`data-action="${action}"`), action);
        assert.equal(ConnectionPanel.DEFAULT_OPTIONS.actions[action], undefined, action);
      }
      game.user.isGM = false;
      const player = render(await new ConnectionPanel()._prepareContext());
      assert.deepEqual([...player.matchAll(/data-feature="([\w-]+)"/g)].map(match => match[1]), ["stream-deck", "overlay"]);
      game.user.isGM = true;
      // A pill is never colour alone: it holds an icon and a text. One pill for the account and one per feature.
      assert.equal(count(html, /class="jn-pill /g), 5);
      for (const pill of html.matchAll(/<span class="jn-pill [^>]*>(.*?)<\/span>(?!<\/span>)/g)) {
        assert(/<i class="fa-solid [\w -]+" aria-hidden="true"/.test(pill[1]), pill[0]);
        assert(/[^<>\s]/.test(pill[1].replace(/<[^>]*>/g, "")), pill[0]);
      }
      // Every field has its label, and every switch is a switch named « Enable » plus its feature, with no word beside it.
      for (const input of html.matchAll(/<input id="([\w-]+)"/g)) assert(html.includes(`for="${input[1]}"`), input[1]);
      const switches = [...html.matchAll(/<input id="jdr-ninja-([\w-]+)-enabled" name="(\w+)" type="checkbox" role="switch" aria-labelledby="([^"]+)"/g)];
      assert.deepEqual(switches.map(match => match[2]), ["streamDeckEnabled", "overlayEnabled", "creaturesEnabled", "atlasEnabled"]);
      for (const [, id, , labelledBy] of switches) assert.equal(labelledBy, `jdr-ninja-${id}-enabled-label jdr-ninja-service-${id}`);
      assert.equal(count(html, new RegExp(`class="jn-sr-only">${copy["JDRNINJA.panel.enable"]}</label>`, "g")), 4);
      // The last control of every line opens that feature's window, and it is always the same icon.
      for (const action of ["openOverlay", "openAtlas"]) {
        assert(new RegExp(`<button type="button" class="jn-icon-button jn-open" data-action="${action}" aria-label="[^"]+" data-tooltip="[^"]+" ><i class="fa-solid fa-arrow-up-right-from-square"`).test(html), action);
      }
      // Stream Deck and the generators open a menu from that same icon: three windows for the first, two for the second.
      assert.equal(count(html, /data-jn-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-label="[^"]+" data-tooltip="[^"]+" ><i class="fa-solid fa-arrow-up-right-from-square"/g), 2);
      assert.equal(count(html, /fa-arrow-up-right-from-square/g), 4);
      for (const action of ["openStreamDeck", "openVariables", "openMacroArguments", "openMonster", "openNpc"]) {
        assert(html.includes(`role="menuitem" class="jn-menu-item" data-action="${action}"`), action);
      }
      // No settings or refresh icon on a line: the sliders are the Variables entry of the Stream Deck menu, nowhere else.
      assert(!html.includes("fa-gear") && !html.includes("fa-arrows-rotate"));
      assert.equal(count(html, /fa-sliders/g), 1);
    });
  });
});

test("the last control of a line names the window it opens; Stream Deck and the generators open a menu (C1 notes 3 to 5)", async () => {
  await inWorld(async () => {
    const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
    installLocale(copy);
    const context = await (await workingWindow())._prepareContext();
    const byId = Object.fromEntries(context.features.map(feature => [feature.id, feature]));
    // Stream Deck: its window, then the variables and the compatible macros, which have no settings line of their own.
    assert.equal(byId["stream-deck"].open, undefined);
    assert.equal(byId["stream-deck"].openMenu.label, "Ouvrir Stream Deck");
    assert.equal(byId["stream-deck"].openMenu.disabled, false, "the menu does not wait for the local connection to be switched on");
    assert.deepEqual(byId["stream-deck"].openMenu.items.map(item => [item.action, item.label, item.icon]),
      [["openStreamDeck", "Stream Deck", "fa-table-cells"], ["openVariables", copy["JDRNINJA.streamDeck.openVariables"], "fa-sliders"],
        ["openMacroArguments", copy["JDRNINJA.streamDeck.openMacros"], "fa-code"]]);
    const openedTools = [], [variables, macros] = [VariablePanel.open, MacroArgumentsPanel.open];
    VariablePanel.open = () => openedTools.push("variables"); MacroArgumentsPanel.open = () => openedTools.push("macros");
    try {
      const actions = ConnectionPanel.DEFAULT_OPTIONS.actions, window = await workingWindow();
      actions.openVariables.call(window); actions.openMacroArguments.call(window);
    } finally { VariablePanel.open = variables; MacroArgumentsPanel.open = macros; }
    assert.deepEqual(openedTools, ["variables", "macros"]);
    assert.equal(byId.overlay.open.label, "Ouvrir Overlay VTT");
    assert.equal(byId.atlas.open.label, "Ouvrir Synchronisation Atlas");
    assert.equal(byId.creatures.open, undefined);
    assert.equal(byId.creatures.openMenu.label, "Ouvrir Générateurs D&D");
    assert.deepEqual(byId.creatures.openMenu.items.map(item => [item.action, item.label]), [["openMonster", "Monstres D&D"], ["openNpc", "PNJ D&D"]]);
    // The two entries are actions of the window, and they open the two generator windows.
    const opened = [];
    const [monster, npc] = [MonsterGeneratorPanel.open, NpcGeneratorPanel.open];
    MonsterGeneratorPanel.open = () => opened.push("monster"); NpcGeneratorPanel.open = () => opened.push("npc");
    try {
      ConnectionPanel.DEFAULT_OPTIONS.actions.openMonster.call(new ConnectionPanel());
      ConnectionPanel.DEFAULT_OPTIONS.actions.openNpc.call(new ConnectionPanel());
    } finally { MonsterGeneratorPanel.open = monster; NpcGeneratorPanel.open = npc; }
    assert.deepEqual(opened, ["monster", "npc"]);
    // « Les générateurs sont dans l'onglet Acteurs » is gone, and the generators' menu has nothing to open while they are off.
    assert(!JSON.stringify(context).includes(copy["JDRNINJA.panel.step.creaturesAvailable"]));
    for (const values of [{ creaturesEnabled: false }]) {
      const off = (await (await workingWindow({ values }))._prepareContext()).features.find(feature => feature.id === "creatures");
      assert.equal(off.state, "disabled"); assert.equal(off.openMenu.disabled, true);
    }
    const noAccount = (await (await workingWindow({ account: null, values: { accountToken: "" } }))._prepareContext()).features.find(feature => feature.id === "creatures");
    assert.equal(noAccount.state, "accountRequired"); assert.equal(noAccount.openMenu.disabled, true);
    assert.equal(context.features.find(feature => feature.id === "creatures").openMenu.disabled, false);
  });
});

test("the account line: the working state is « Actif », and changing account and disconnecting are in its quiet menu (C1 notes 1 and 2)", async () => {
  await inWorld(async () => {
    const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
    installLocale(copy);
    await withTemplate("fr", async render => {
      installLocale(copy);
      const html = render(await (await workingWindow())._prepareContext());
      const text = textOf(html);
      assert(text.includes("Miguel Compte JDR Ninja · ce navigateur Actif"), text.slice(0, 200));
      // The five lines of the resting state all say « Actif »; nothing says Prêt, Disponible or Connecté.
      assert.equal(count(html, />Actif<\/span>/g), 5);
      for (const word of ["Prêt", "Disponible", "Connecté", "Compte requis"]) assert(!text.includes(word), word);
      assert(text.includes("Monde : Althar · tous les MJ de ce monde"));
      // The menu of the account holds the two entries; the disconnection is quiet (no error colour at rest) and nothing else is loud.
      const menu = html.match(/<div class="jn-menu-wrap" data-jn-menu>.*?<\/ul>/s)[0];
      assert(menu.includes('data-action="pair"') && menu.includes("Changer de compte"));
      assert(menu.includes('class="jn-menu-item jn-quiet" data-action="disconnectAccount"'));
      assert(!html.includes("jn-danger") && !html.includes('class="bright"'));
      assert.equal(count(html, /data-action="disconnectAccount"/g), 1);
      // The menu's button is named for assistive technology.
      assert(/data-jn-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-label="Autres actions"/.test(html));
    });
  });
});

test("without an account: the sentence, then the one primary button, then the code once the site waits (C2)", async () => {
  await inWorld(async () => {
    const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
    await withTemplate("fr", async render => {
      installLocale(copy);
      const panel = await workingWindow({ account: null, atlas: false, values: { accountToken: "", atlasEnabled: false, creaturesEnabled: false, streamDeckEnabled: false } });
      creatureClient.access = null;
      streamDeckBridge.state = "disabled";
      const context = await panel._prepareContext();
      const html = render(context);
      assert.equal(context.account.state, "none");
      assert(html.includes("<h3 id=\"jdr-ninja-account-name\" data-connection-label=\"account\">Compte JDR Ninja</h3>"));
      assert(textOf(html).includes("Compte requis"));
      assert(html.includes(Handlebars.escapeExpression(copy["JDRNINJA.connections.oneAccount"])));
      assert(!html.includes(Handlebars.escapeExpression(copy["JDRNINJA.account.needed"])));
      // The one primary button of the window is connecting; there is no menu, no subscription link and no footer yet.
      assert.equal(count(html, /class="bright"/g), 1);
      assert(/<button type="button" class="bright" data-action="pair" ><i class="fa-solid fa-link" aria-hidden="true"><\/i> Connecter mon compte<\/button>/.test(html), html);
      assert(!html.includes('<div class="jn-menu-wrap" data-jn-menu>') && !html.includes("data-jdr-subscriptions") && !html.includes("jn-footer"));
      // Rows: Stream Deck needs no account, the overlay does, the generators are off, Atlas keeps its summary and is switched off.
      const rows = Object.fromEntries(context.features.map(feature => [feature.id, feature]));
      assert.equal(rows["stream-deck"].state, "disabled"); assert.equal(rows.overlay.state, "accountRequired");
      assert.equal(rows.creatures.state, "disabled"); assert.equal(rows.atlas.state, "disabled");
      assert.equal(rows.atlas.summary, copy["JDRNINJA.connections.atlasSummary"]);
      assert.equal(rows.atlas.open.disabled, false, "the sync window pairs the account and turns Atlas on in place");
      assert.equal(rows.creatures.openMenu.disabled, true);
      assert(!JSON.stringify(rows["stream-deck"]).includes("accountRequired"));
      // The pairing: the code and the link in the shared component, the primary button gone, the one way out in the footer.
      let release;
      panel._connections.pairAccount = async options => {
        await options.onChallenge({ userCode: "KTRW-4829", verificationUrl: "https://www.jdr.ninja/vtt-overlay/lier?code=KTRW-4829" });
        return new Promise(resolve => { release = resolve; });
      };
      const pending = panel._pair();
      await flush();
      const pairing = render(await panel._prepareContext());
      assert(pairing.includes('<strong class="jn-pairing-code">KTRW-4829</strong>') && pairing.includes('data-pairing="code"'));
      assert(!pairing.includes('class="bright"') && !pairing.includes('data-action="pair"'));
      assert(pairing.includes('<div class="jn-well">'));
      // The footer holds only the way out: the waiting line is in the pairing component, once.
      const footer = pairing.match(/<footer.*<\/footer>/s)[0];
      assert(footer.includes('data-action="cancel"') && !footer.includes(Handlebars.escapeExpression(copy["JDRNINJA.pairing.waiting"])) && count(pairing, /En attente d(?:'|&#x27;)une réponse/g) === 1, footer);
      assert.equal(count(footer, /<button/g), 1);
      assert.equal((await panel._prepareContext()).account.state, "pairing");
      panel._cancel(); release({ ok: false, reason: "cancelled" }); await pending;
      // A check that is running (no code to show) says so in the footer.
      panel._operationKind = "account"; panel._operation = new AbortController();
      const checking = render(await panel._prepareContext());
      assert(checking.match(/<footer.*<\/footer>/s)[0].includes(Handlebars.escapeExpression(copy["JDRNINJA.pairing.waiting"])));
    });
  });
});

test("the states of the account no mock draws keep their one next step beside the pill, and the menu keeps the way out (C1, C2)", async () => {
  await inWorld(async () => {
    const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
    await withTemplate("fr", async render => {
      installLocale(copy);
      for (const [account, state, button, label] of [
        [{ ok: false, reason: "network" }, "retry", "checkAccount", "Réessayer"],
        [{ ok: false, reason: "unauthorized" }, "reconnect", "pair", "Reconnecter"],
        [null, "unchecked", "checkAccount", "Vérifier la connexion"],
      ]) {
        const panel = await workingWindow({ account, atlas: false });
        panel._autoCheck = () => {};
        const html = render(await panel._prepareContext());
        assert(html.includes(`data-state="${state}"`), state);
        // One plain button for the next step, never the loud one; the menu still offers changing account and disconnecting.
        assert(new RegExp(`<button type="button" data-action="${button}" ><i class="fa-solid [\\w-]+" aria-hidden="true"></i> ${label}</button>`).test(html), `${state} ${button}`);
        assert(!html.includes('class="bright"'));
        assert(html.includes('data-action="disconnectAccount"'));
        assert(state === "reconnect" ? count(html, /data-action="pair"/g) === 1 : true, state);
      }
    });
  });
});

test("a feature that needs attention has one sentence under its line: the key, the subscription, what waits (C3)", async () => {
  await inWorld(async () => {
    const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
    await withTemplate("fr", async render => {
      installLocale(copy);
      const panel = await workingWindow({ todo: 7 });
      streamDeckBridge.state = "unconfigured";
      panel._result("account").allowed = false;
      const context = await panel._prepareContext();
      const html = render(context);
      const rows = Object.fromEntries(context.features.map(feature => [feature.id, feature]));
      assert.deepEqual(["stream-deck", "overlay", "creatures", "atlas"].map(id => rows[id].pill.label),
        ["Connexion requise", "Abonnement requis", "Actif", "Action requise"]);
      assert.equal(rows["stream-deck"].step.text, "Ouvrez la configuration pour saisir la clé de jumelage.");
      assert.equal(rows.overlay.step.text, copy["JDRNINJA.overlay.error.notEntitled"]);
      assert.deepEqual([rows.overlay.step.link.label, rows.overlay.step.link.kind], ["Consulter les abonnements", "overlay"]);
      assert.equal(rows.atlas.step.text, "7 éléments à synchroniser.");
      assert.equal(rows.atlas.state, "actionRequired");
      assert.equal(rows.creatures.step, null);
      // At most one step per line, under the line, as a sentence; a subscription limit is not an error.
      assert.equal(count(html, /class="notice notice-/g), 3);
      assert.equal(count(html, /notice-error/g), 0);
      assert.deepEqual([...html.matchAll(/data-jdr-subscriptions="(\w+)"/g)].map(match => match[1]), ["overlay"]);
      // What waits only shows while Atlas is otherwise active, and nothing waiting says nothing.
      assert.equal((await (await workingWindow({ todo: 0 }))._prepareContext()).features.at(-1).step, null);
      assert.equal((await (await workingWindow({ todo: 1 }))._prepareContext()).features.at(-1).step.text, "1 élément à synchroniser.", "one item has its own sentence");
      const world = await workingWindow({ todo: 3, atlas: false });
      assert.equal((await world._prepareContext()).features.at(-1).state, "unchecked");
    });
  });
});

test("no Atlas credential is asked for anywhere, and the advanced options are the site address, the browser's name and the account token (C4)", async () => {
  await inWorld(async () => {
    const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
    await withTemplate("fr", async render => {
      installLocale(copy);
      for (const [values, atlas] of [
        [{ atlasEnabled: true, atlasWorldId: "world-1" }, null],
        [{ atlasEnabled: true, atlasWorldId: "world-1" }, { ok: false, reason: "unauthorized" }],
        [{ atlasEnabled: true, atlasWorldId: "world-1" }, { ok: true, worlds: [{ id: "world-1", title: "World", canSync: true }] }],
        [{ atlasEnabled: false, accountToken: "" }, null],
      ]) {
        game.settings = fixtureSettings(values);
        const panel = new ConnectionPanel();
        if (atlas) settle(panel, "atlas", atlas);
        const html = render(await panel._prepareContext()), advanced = html.indexOf("<details");
        for (const hook of ['name="atlasToken"', 'name="atlasOrigin"', "jdr-ninja-atlas-token", "data-atlas-origin", 'data-action="saveAtlas"',
          'data-action="manageAtlas"', 'data-action="disconnectAtlas"', "atlas-token"]) assert(!html.includes(hook), `${hook} ${JSON.stringify([values, atlas])}`);
        // The site address stays in the advanced options even when they are closed: saving and pairing read it.
        assert(html.indexOf('name="accountOrigin"') > advanced);
      }
      game.settings = fixtureSettings({ accountOrigin: "https://www.jdr.ninja" });
      const html = render(await new ConnectionPanel()._prepareContext());
      const advanced = html.slice(html.indexOf('<details class="jn-advanced" data-sync="advanced">'));
      assert(advanced.length > 0 && !/<details[^>]*\bopen\b/.test(html), "the options start folded and keep their state across renders");
      assert(/<summary>Options avancées<i class="fa-solid fa-chevron-right jn-chevron"/.test(advanced));
      // Three rows, each a label and its field; no section title, no hint under the fields.
      assert.deepEqual([...advanced.matchAll(/<label for="([\w-]+)">([^<]+)<\/label>/g)].map(match => [match[1], match[2]]),
        [["jdr-ninja-account-origin", "Adresse du site"], ["jdr-ninja-device-name", "Nom de ce navigateur"], ["jdr-ninja-account-token", "Jeton de connexion"]]);
      assert.deepEqual([...advanced.matchAll(/<input id="[\w-]+" name="(\w+)" type="(\w+)"/g)].map(match => [match[1], match[2]]),
        [["accountOrigin", "url"], ["deviceName", "text"], ["accountToken", "password"]]);
      assert.equal(count(advanced, /class="jn-row jn-kv"/g), 3);
      assert(advanced.includes('name="accountToken" type="password" placeholder="Collez un jeton créé sur JDR Ninja"'), "the empty token field says what to paste");
      assert(/<button type="button" data-action="saveAccount" >Vérifier et enregistrer<\/button>/.test(advanced));
      assert(!advanced.includes("jn-section") && !advanced.includes('class="hint"') && !advanced.includes("form-group"));
      // The note says the address is saved with a connected account, and links the site's page of paired browsers.
      assert(advanced.includes("L&#x27;adresse n&#x27;est enregistrée qu&#x27;avec un compte connecté. · <a href=\"https://www.jdr.ninja/streamer/foundry\" target=\"_blank\" rel=\"noopener noreferrer\">Gérer mes navigateurs sur JDR Ninja</a>"), advanced);
      assert.equal(count(html, /name="accountOrigin"/g), 1);
      assert.equal((await new ConnectionPanel()._prepareContext()).manageUrl, "https://www.jdr.ninja/streamer/foundry");
    });
  });
});

test("Connections has one primary action at most, and nothing destructive shows at rest", async () => {
  keysAsText();
  const savedSettings = game.settings, savedAccess = creatureClient.access;
  compatibleWorld();
  try {
    await withTemplate("en", async render => {
      const states = [];
      for (const [values, account, atlas, access] of [
        [{ accountToken: "" }, null, null, null],
        [{ accountToken: "", atlasEnabled: true, creaturesEnabled: true }, null, null, null],
        [{ atlasEnabled: true, atlasWorldId: "world-1", creaturesEnabled: true, overlayEnabled: true }, { ok: true, label: "GM", allowed: true },
          { ok: true, worlds: [{ id: "world-1", title: "World", canSync: true }] }, { allowed: true }],
        [{ atlasEnabled: true, creaturesEnabled: true }, { ok: false, reason: "network" }, { ok: false, reason: "unauthorized" }, { allowed: false, entitled: false, reason: "tierRequired" }],
      ]) {
        game.settings = fixtureSettings(values);
        creatureClient.access = access;
        const panel = new ConnectionPanel();
        if (account) settle(panel, "account", account);
        if (atlas) settle(panel, "atlas", atlas);
        const html = render(await panel._prepareContext());
        states.push(html);
        assert(count(html, /class="bright"/g) <= 1, JSON.stringify(values));
        // No error colour on any control of the window, and no button but the primary one is as loud as it.
        assert(!html.includes("jn-danger"), JSON.stringify(values));
      }
      // Without an account the one primary action is connecting it; once a token is saved there is none.
      assert.equal(count(states[0], /class="bright" data-action="pair"/g), 1);
      assert.equal(count(states[2], /class="bright"/g), 0);
      // The account is the one credential: its disconnection is an entry of the menu, quiet and confirmed; Atlas has none of its own.
      for (const html of states.slice(2)) assert(html.includes('class="jn-menu-item jn-quiet" data-action="disconnectAccount"'));
      for (const html of states) for (const action of ["disconnectAtlas", "saveAtlas", "manageAtlas", "pairCreatures"]) assert(!html.includes(`data-action="${action}"`), action);
    });
  } finally { game.settings = savedSettings; creatureClient.access = savedAccess; leaveWorld(); }
});

test("the menus are bound by each render once, and closing undoes them", async () => {
  keysAsText();
  const added = [], removed = [];
  const root = { addEventListener: (type, handler) => added.push([type, handler]), removeEventListener: (type, handler) => removed.push([type, handler]),
    querySelector: () => null };
  const panel = new ConnectionPanel();
  panel.rendered = true; panel.element = root;
  panel._onRender({}, {});
  assert.deepEqual(added.map(([type]) => type), ["click", "keydown"]);
  panel._onRender({}, {});
  assert.equal(added.length, 4); assert.equal(removed.length, 2, "the previous render's listeners go before the next are set");
  await panel.close();
  assert.equal(removed.length, 4);
  assert.deepEqual(removed.slice(2).map(([type]) => type), ["click", "keydown"]);
});

test("pairing asks for no capability, whoever the user is: one approval, one credential", async () => {
  keysAsText();
  const savedSettings = game.settings, previousGM = game.user.isGM;
  try {
    for (const [isGM, creaturesEnabled] of [[true, true], [true, false], [false, true], [false, false]]) {
      game.settings = fixtureSettings({ creaturesEnabled });
      game.user.isGM = isGM;
      const panel = new ConnectionPanel();
      const requests = [];
      panel._connections.pairAccount = async options => {
        requests.push(Object.keys(options).sort());
        return { ok: false, reason: "denied" };
      };
      await panel._pair();
      assert.deepEqual(requests, [["deviceName", "onChallenge", "origin", "signal"]], JSON.stringify([isGM, creaturesEnabled]));
      // The failed attempt is reported without changing what is known of the saved token.
      const context = await panel._prepareContext();
      assert.deepEqual([context.account.state, context.account.error], ["unchecked", "JDRNINJA.error.denied"]);
      assert.equal(panel._pairCreatures, undefined);
      assert.equal(ConnectionPanel.DEFAULT_OPTIONS.actions.pairCreatures, undefined);
    }
  } finally { game.settings = savedSettings; game.user.isGM = previousGM; }
});

/** A window whose fields hold these values, as `_field()` reads them from the rendered form. */
const withFields = (panel, fields) => {
  panel.element = { querySelector: selector => {
    const name = /^\[name="(\w+)"\]$/.exec(selector)?.[1];
    return name in fields ? { value: fields[name] } : null;
  } };
  return panel;
};

test("the one site address is read by the pairing and by the token save", async () => {
  keysAsText();
  const savedSettings = game.settings;
  try {
    game.settings = fixtureSettings({});
    const fields = { accountOrigin: "https://other.example", accountToken: "account-token", deviceName: "My table" };
    const panel = withFields(new ConnectionPanel(), fields);
    const calls = [];
    panel._connections.pairAccount = async options => { calls.push(["pair", options.origin, options.deviceName]); return { ok: false, reason: "denied" }; };
    panel._connections.connect = async options => { calls.push(["account", options.origin, options.token]); return { ok: false, reason: "denied" }; };
    await panel._pair();
    await panel._saveAccount();
    assert.deepEqual(calls, [["pair", "https://other.example", "My table"], ["account", "https://other.example", "account-token"]]);
    // Atlas has no save of its own: its token and its address are the account's.
    assert.equal(panel._saveAtlas, undefined);
  } finally { game.settings = savedSettings; }
});

test("an edited site address saves nothing without a newly pasted token, and is saved only with the token being connected", async () => {
  keysAsText();
  const savedSettings = game.settings, savedAccess = creatureClient.access, savedCheck = creatureClient.check;
  creatureClient.check = () => new Promise(() => {});
  try {
    const values = { accountToken: "saved-account", accountOrigin: "https://www.jdr.ninja" };
    const writes = [], settings = fixtureSettings(values), set = settings.set;
    settings.set = async (module, key, value) => { writes.push([key, value]); return set(module, key, value); };
    game.settings = settings;
    const requests = [];
    const fields = { accountOrigin: "https://other.example", accountToken: "", deviceName: "My table" };
    const panel = withFields(new ConnectionPanel(), fields);
    panel._connections.request = async ({ origin, token }) => {
      requests.push([origin, token]);
      return { ok: true, data: { ok: true, tokenKind: "foundry", account: "Demo", entitled: true } };
    };
    // The saved token never goes to the edited address: no request, no write, and the window says why.
    await panel._saveAccount();
    assert.deepEqual([writes, requests], [[], []]);
    assert.equal(panel._errors.account, "JDRNINJA.error.originChanged");
    assert.deepEqual([values.accountToken, values.accountOrigin], ["saved-account", "https://www.jdr.ninja"]);
    // An unchanged address with no new token still re-saves the saved one: nothing travels to another site.
    fields.accountOrigin = "https://www.jdr.ninja";
    await panel._saveAccount();
    assert.deepEqual(requests, [["https://www.jdr.ninja", "saved-account"]]);

    // With a new token the address and the token are saved together, the old token cleared first.
    writes.length = 0; requests.length = 0;
    Object.assign(fields, { accountOrigin: "https://other.example", accountToken: "new-account-token" });
    await panel._saveAccount();
    assert.deepEqual(writes, [["accountToken", ""], ["accountOrigin", "https://other.example"], ["accountToken", "new-account-token"]]);
    assert.deepEqual(requests, [["https://other.example", "new-account-token"]]);
    assert.equal(values.accountOrigin, "https://other.example");
  } finally { game.settings = savedSettings; creatureClient.access = savedAccess; creatureClient.check = savedCheck; }
});

test("automatic checks run once per opening in the background, and never without a saved token or a known creature access", async () => {
  keysAsText();
  const savedSettings = game.settings, savedAccess = creatureClient.access, savedCheck = creatureClient.check;
  compatibleWorld();
  const calls = [], release = {};
  const pending = kind => new Promise(resolve => { release[kind] = resolve; });
  creatureClient.check = signal => { calls.push(["creatures", signal]); return pending("creatures"); };
  try {
    game.settings = fixtureSettings({ atlasEnabled: true, creaturesEnabled: true, overlayEnabled: true });
    creatureClient.access = null;
    const panel = new ConnectionPanel();
    panel._connections.check = (kind, { signal }) => { calls.push([kind, signal]); return pending(kind); };
    const opening = await panel._prepareContext({ isFirstRender: true });
    assert.deepEqual(calls.map(([kind]) => kind), ["account", "atlas", "creatures"]);
    // The window stays usable: no busy footer, and only the checked blocks say so.
    assert.equal(opening.busy, false);
    assert.equal(opening.account.state, "checking");
    assert.deepEqual(opening.features.slice(1).map(feature => feature.state), ["checking", "checking", "checking"]);
    // Neither the next render nor another first-render call of the same window checks again.
    panel.rendered = true;
    await panel.render();
    await panel._prepareContext({ isFirstRender: true });
    assert.equal(calls.length, 3);
    release.account({ ok: true, label: "Demo GM", allowed: true });
    release.atlas({ ok: false, reason: "network" });
    creatureClient.access = { allowed: true, entitled: true };
    release.creatures({});
    await flush();
    const checked = panel.renders.at(-1);
    assert.deepEqual([checked.account.state, ...checked.features.slice(1).map(feature => feature.state)], ["verified", "active", "available", "failed"]);
    // A failure is never retried on its own.
    await panel.render();
    assert.equal(calls.length, 3);
    await panel.close();

    // Nothing is checked without a saved token, and a creature access the Actors directory already knows is reused.
    calls.length = 0;
    game.settings = fixtureSettings({ accountToken: "", atlasToken: "", atlasEnabled: true, creaturesEnabled: true });
    const empty = new ConnectionPanel();
    empty._connections.check = (kind, { signal }) => { calls.push([kind, signal]); return pending(kind); };
    await empty._prepareContext({ isFirstRender: true });
    assert.deepEqual(calls, []);
    game.settings = fixtureSettings({ atlasEnabled: false, creaturesEnabled: true });
    creatureClient.access = { allowed: false, entitled: false, reason: "tierRequired" };
    const known = new ConnectionPanel();
    known._connections.check = (kind, { signal }) => { calls.push([kind, signal]); return pending(kind); };
    const context = await known._prepareContext({ isFirstRender: true });
    assert.deepEqual(calls.map(([kind]) => kind), ["account"]);
    assert.equal(context.features.find(feature => feature.id === "creatures").state, "tierRequired");
    await known.close();
  } finally { game.settings = savedSettings; creatureClient.access = savedAccess; creatureClient.check = savedCheck; leaveWorld(); }
});

test("closing aborts the automatic checks, an explicit operation replaces its own, and a late answer for another token is dropped", async () => {
  keysAsText();
  const savedSettings = game.settings, savedAccess = creatureClient.access, savedCheck = creatureClient.check;
  compatibleWorld();
  const calls = [], release = {};
  const pending = kind => new Promise(resolve => { release[kind] = resolve; });
  creatureClient.check = signal => { calls.push(["creatures", signal]); return pending("creatures"); };
  try {
    game.settings = fixtureSettings({ atlasEnabled: true, creaturesEnabled: true });
    creatureClient.access = null;
    const closing = new ConnectionPanel();
    closing._connections.check = (kind, { signal }) => { calls.push([kind, signal]); return pending(kind); };
    await closing._prepareContext({ isFirstRender: true });
    closing.rendered = true;
    await closing.close();
    assert(calls.every(([, signal]) => signal.aborted));
    const renders = closing.renders.length;
    release.account({ ok: true, label: "Late", allowed: true });
    release.atlas({ ok: true, label: "Late", allowed: true });
    await flush();
    assert.deepEqual([closing._results.account, closing._results.atlas, closing.renders.length], [null, null, renders]);

    // A token saved while the check ran makes its answer describe nothing on screen.
    calls.length = 0;
    const values = { atlasEnabled: false, creaturesEnabled: false };
    game.settings = fixtureSettings(values);
    const stale = new ConnectionPanel();
    stale._connections.check = (kind, { signal }) => { calls.push([kind, signal]); return pending(kind); };
    await stale._prepareContext({ isFirstRender: true });
    values.accountToken = "another-secret";
    release.account({ ok: true, label: "Old account", allowed: true });
    await flush();
    assert.equal(stale._results.account, null);
    assert.equal((await stale._prepareContext()).account.state, "unchecked");

    // « Try again » starts an explicit check, which replaces the automatic one.
    values.accountToken = "fixture-secret";
    const explicit = new ConnectionPanel();
    explicit._connections.check = (kind, { signal }) => { calls.push([kind, signal]); return pending(kind); };
    await explicit._prepareContext({ isFirstRender: true });
    const automatic = calls.at(-1)[1];
    const retry = explicit._checkAccount();
    await flush();
    assert.equal(automatic.aborted, true);
    assert.equal(explicit._checks.account, null);
    assert.equal((await explicit._prepareContext()).busy, true);
    release.account({ ok: true, label: "Demo GM", allowed: true });
    await retry;
    assert.equal((await explicit._prepareContext()).account.label, "Demo GM");
  } finally { game.settings = savedSettings; creatureClient.access = savedAccess; creatureClient.check = savedCheck; leaveWorld(); }
});

test("a check that ends before the first render completes is drawn once by that render, and never after the window closes", async () => {
  keysAsText();
  const savedSettings = game.settings, savedAccess = creatureClient.access, savedCheck = creatureClient.check;
  creatureClient.access = { allowed: true, entitled: true };
  const panels = [];
  try {
    game.settings = fixtureSettings({ atlasEnabled: false, creaturesEnabled: false });
    const open = async () => {
      const panel = new ConnectionPanel(); panels.push(panel);
      panel._connections.check = async () => ({ ok: false, reason: "network" });
      // The window is not rendered yet: the first render is still preparing its context when the check fails.
      await panel._prepareContext({ isFirstRender: true }); await flush();
      assert.equal(panel.rendered, false); assert.equal(panel.renders.length, 0, "nothing can be redrawn before the window is rendered");
      assert.equal(panel._drawOnRender, true);
      panel.element = { querySelector: () => null, ...noEvents };
      return panel;
    };
    const panel = await open();
    panel.rendered = true; panel._onRender({}, { isFirstRender: true }); await flush();
    assert.equal(panel.renders.length, 1); assert.equal(panel.renders[0].account.state, "retry");
    panel._onRender({}, {}); await flush();
    assert.equal(panel.renders.length, 1, "a later render does not draw it again");

    // Closed before the first render completes, or between that render and the redraw: nothing is drawn.
    const closed = await open();
    await closed.close(); await flush();
    assert.equal(closed._drawOnRender, false); assert.equal(closed.renders.length, 0);
    const leaving = await open();
    leaving.rendered = true; leaving._onRender({}, { isFirstRender: true }); leaving.rendered = false; await flush();
    assert.equal(leaving.renders.length, 0);
  } finally {
    for (const panel of panels) await panel.close();
    game.settings = savedSettings; creatureClient.access = savedAccess; creatureClient.check = savedCheck;
  }
});

test("creature access is checked when its switch turns on and after a pairing succeeds, only while it is unknown", async () => {
  keysAsText();
  const savedSettings = game.settings, savedAccess = creatureClient.access, savedCheck = creatureClient.check;
  compatibleWorld();
  let checks = 0;
  creatureClient.check = () => { checks++; return new Promise(() => {}); };
  try {
    const values = { creaturesEnabled: false };
    game.settings = fixtureSettings(values);
    creatureClient.access = null;
    const panel = new ConnectionPanel();
    await panel._toggleCreatures({ currentTarget: { checked: true } });
    assert.equal(values.creaturesEnabled, true);
    assert.equal(checks, 1);
    assert.equal((await panel._prepareContext()).features.find(feature => feature.id === "creatures").state, "checking");
    await panel.close();

    creatureClient.access = { allowed: true };
    const known = new ConnectionPanel();
    await known._toggleCreatures({ currentTarget: { checked: true } });
    assert.equal(checks, 1);

    creatureClient.access = null;
    const paired = new ConnectionPanel();
    paired._connections.pairAccount = async () => ({ ok: true, label: "Demo GM", allowed: true });
    await paired._pair();
    assert.equal(checks, 2);
    assert.equal(paired._results.account.label, "Demo GM");
    await paired.close();
  } finally { game.settings = savedSettings; creatureClient.access = savedAccess; creatureClient.check = savedCheck; leaveWorld(); }
});

test("disconnecting asks first: cancelling or closing keeps the token, confirming removes it, and Atlas has no disconnection of its own", async () => {
  keysAsText();
  const savedSettings = game.settings, savedDialog = foundry.applications.api.DialogV2;
  const dialogs = [];
  let answer = false;
  foundry.applications.api.DialogV2 = { confirm: async config => { dialogs.push(config); return answer; } };
  try {
    const values = { accountToken: "fixture-secret" };
    game.settings = fixtureSettings(values);
    const panel = new ConnectionPanel();
    answer = false; await panel._disconnectAccount();
    answer = null; await panel._disconnectAccount();
    assert.equal(values.accountToken, "fixture-secret");
    answer = true; await panel._disconnectAccount();
    assert.equal(values.accountToken, "");
    assert.equal(dialogs.length, 3);
    const [account] = dialogs;
    assert.equal(account.window.title, "JDRNINJA.account.disconnectTitle");
    assert(account.content.includes("<p>JDRNINJA.account.disconnectHint</p>"));
    assert(account.content.includes('<a href="https://www.jdr.ninja/streamer/foundry" target="_blank" rel="noopener noreferrer">JDRNINJA.account.manage</a>'));
    assert.deepEqual([account.yes.label, account.yes.class, account.no.label, account.modal], ["JDRNINJA.button.disconnect", "jn-danger", "JDRNINJA.button.cancel", true]);
    assert(account.classes.includes("jdr-ninja"));
    assert.equal(panel._disconnectAtlas, undefined);
    // An address that is not a valid origin leaves the link out instead of failing.
    values.accountToken = "fixture-secret"; values.accountOrigin = "javascript:alert(1)";
    answer = false;
    await panel._disconnectAccount();
    assert(!dialogs.at(-1).content.includes("<a"));
    assert.equal(values.accountToken, "fixture-secret");
  } finally { game.settings = savedSettings; foundry.applications.api.DialogV2 = savedDialog; }
});

test("a redraw keeps what is being typed, while an explicit operation starts from the saved state", () => {
  const panel = new ConnectionPanel();
  const field = (name, value, defaultValue = value) => ({ name, value, defaultValue });
  const rendered = () => [field("atlasToken", ""), field("deviceName", "Test world / GM"), field("accountOrigin", "https://new.example")];
  const content = { fields: [field("atlasToken", "typed", ""), field("deviceName", "My table", "Test world / GM"), field("accountOrigin", "https://www.jdr.ninja")],
    querySelectorAll: () => content.fields, querySelector: selector => content.fields.find(input => selector === `input[name="${input.name}"]`) };
  panel._replaceHTML(rendered(), content, {});
  // An untouched field shows the newly saved value.
  assert.deepEqual(content.fields.map(input => input.value), ["typed", "My table", "https://new.example"]);
  content.fields[0].value = "typed again";
  panel._replaceHTML(rendered(), content, { resetFields: true });
  assert.deepEqual(content.fields.map(input => input.value), ["", "Test world / GM", "https://new.example"]);
  // The one site address, typed and not yet saved, survives a redraw such as a finished background check.
  const address = [field("accountOrigin", "http://localhost:3000", "https://www.jdr.ninja")];
  const typed = { fields: address, querySelectorAll: () => typed.fields, querySelector: selector => typed.fields.find(input => selector === `input[name="${input.name}"]`) };
  panel._replaceHTML([field("accountOrigin", "https://www.jdr.ninja")], typed, {});
  assert.equal(typed.fields[0].value, "http://localhost:3000");
});
