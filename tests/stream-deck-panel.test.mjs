import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import Handlebars from "handlebars";
import { streamDeckBridge } from "../scripts/stream-deck/bridge.js";
import { MENU_TEMPLATE } from "../scripts/ui/menu.js";

class Application {
  rendered = true;
  async render() { return this; }
  async close() { this.rendered = false; return this; }
  bringToFront() { this.brought = true; }
  _onRender() {}
}
/** What the confirmation dialog answers, and the options it was opened with. */
const dialog = { answer: true, opened: [] };
globalThis.foundry = { applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: base => base,
  DialogV2: { confirm: async options => { dialog.opened.push(options); return dialog.answer; } } } }, utils: { escapeHTML: value => value } };
const { StreamDeckPanel, STREAM_DECK_LEVELS, streamDeckPill, paintStreamDeckPill, displayedState } = await import("../scripts/stream-deck/panel.js");

/** A rendered status pill reduced to what the panel touches: its class, its icon and its text. */
const pillElement = () => ({ className: "", icon: { className: "" }, text: { textContent: "" },
  querySelector(selector) { return selector === "[data-pill-icon]" ? this.icon : this.text; } });

function fixture({ enabled = true, key = "a".repeat(64) } = {}) {
  const settings = { streamDeckEnabled: enabled, streamDeckUrl: "ws://127.0.0.1:19114/jdr-ninja", streamDeckKey: key };
  const writes = [];
  globalThis.game = { user: { isGM: false }, i18n: { localize: key => key }, settings: {
    get: (_module, key) => settings[key], set: async (_module, key, value) => { writes.push([key, value]); settings[key] = value; },
  } };
  const panel = new StreamDeckPanel();
  const fields = { streamDeckUrl: { value: "wss://localhost:19114/jdr-ninja" }, streamDeckKey: { value: "b".repeat(64) },
    status: pillElement(), error: {} };
  panel.element = { querySelector: selector => selector === "[data-stream-deck-status]" ? fields.status
    : selector === "[data-stream-deck-error]" ? fields.error
    : fields[/name="([^"]+)"/.exec(selector)?.[1]] };
  return { panel, fields, settings, writes };
}

test("saving switches consent off while the endpoint and key change, then on: the click is the explicit consent, even for a player", async () => {
  const f = fixture(); await f.panel._save();
  assert.deepEqual(f.writes, [["streamDeckEnabled", false], ["streamDeckKey", ""],
    ["streamDeckUrl", "wss://localhost:19114/jdr-ninja"], ["streamDeckKey", "b".repeat(64)], ["streamDeckEnabled", true]]);
  const context = await f.panel._prepareContext();
  assert.equal(context.enabled, true); assert.equal(context.configured, true);
  assert(!JSON.stringify(context).includes("b".repeat(64)));
});

test("saving a Stream Deck switched off elsewhere, with nothing typed, saves the stored key again and switches it on", async () => {
  const f = fixture({ enabled: false });
  f.fields.streamDeckKey.value = ""; f.fields.streamDeckUrl.value = f.settings.streamDeckUrl;
  await f.panel._save();
  assert.deepEqual(f.writes, [["streamDeckEnabled", false], ["streamDeckKey", ""],
    ["streamDeckUrl", "ws://127.0.0.1:19114/jdr-ninja"], ["streamDeckKey", "a".repeat(64)], ["streamDeckEnabled", true]]);
  assert.equal(f.settings.streamDeckEnabled, true);
  assert.equal(f.panel._error, "");
});

test("saving uses a generated key before the stored one, and forgets it once saved", async () => {
  const f = fixture({ enabled: false });
  f.fields.streamDeckKey.value = ""; f.panel._generated = "c".repeat(64);
  await f.panel._save();
  assert.deepEqual(f.writes.map(([key]) => key), ["streamDeckEnabled", "streamDeckKey", "streamDeckUrl", "streamDeckKey", "streamDeckEnabled"]);
  assert.deepEqual(f.writes[3], ["streamDeckKey", "c".repeat(64)]);
  assert.deepEqual(f.writes[4], ["streamDeckEnabled", true]);
  assert.equal(f.panel._generated, "");
});

test("invalid endpoint/key never changes saved configuration or consent, off or on", async () => {
  for (const enabled of [true, false]) {
    const f = fixture({ enabled }); f.fields.streamDeckUrl.value = "wss://example.com/jdr-ninja";
    await f.panel._save(); assert.equal(f.writes.length, 0);
    assert.equal(f.panel._error, "JDRNINJA.streamDeck.error.invalidEndpoint");
    f.fields.streamDeckUrl.value = f.settings.streamDeckUrl; f.fields.streamDeckKey.value = "short";
    await f.panel._save(); assert.equal(f.writes.length, 0);
    assert.equal(f.panel._error, "JDRNINJA.streamDeck.error.invalidKey");
    assert.equal(f.settings.streamDeckEnabled, enabled);
  }
  // No key anywhere: nothing typed, nothing generated, nothing saved.
  const empty = fixture({ enabled: false }); empty.settings.streamDeckKey = ""; empty.fields.streamDeckKey.value = "";
  await empty.panel._save(); assert.equal(empty.writes.length, 0);
  assert.equal(empty.panel._error, "JDRNINJA.streamDeck.error.invalidKey");
});

test("the window is 600 wide, reuses its one instance and forgets it when closed", async () => {
  assert.equal(StreamDeckPanel.DEFAULT_OPTIONS.position.width, 600);
  fixture(); StreamDeckPanel.instance = null;
  const first = StreamDeckPanel.open();
  assert(first instanceof StreamDeckPanel && StreamDeckPanel.instance === first);
  first.brought = false;
  assert.equal(StreamDeckPanel.open(), first); assert.equal(first.brought, true);
  await first.close(); assert.equal(StreamDeckPanel.instance, null);
  const second = StreamDeckPanel.open();
  assert.notEqual(second, first);
  await second.close(); assert.equal(StreamDeckPanel.instance, null);
});

test("live status updates repaint the pill but do not erase unsaved endpoint/key edits, and closing unsubscribes", async () => {
  const f = fixture(); f.panel._onRender({}, {});
  streamDeckBridge.notify("synchronizing");
  assert.equal(f.fields.status.text.textContent, "JDRNINJA.streamDeck.state.synchronizing");
  assert.equal(f.fields.status.className, "jn-pill jn-pill--warning");
  assert.equal(f.fields.status.icon.className, "fa-solid fa-spinner fa-spin");
  assert.equal(f.fields.streamDeckKey.value, "b".repeat(64));
  assert.equal(f.fields.streamDeckUrl.value, "wss://localhost:19114/jdr-ninja");
  streamDeckBridge.notify("disconnected", "connectionFailed");
  assert.equal(f.fields.status.className, "jn-pill jn-pill--error");
  assert.equal(f.fields.error.textContent, "JDRNINJA.streamDeck.error.connectionFailed");
  assert.equal(f.fields.error.hidden, false);
  streamDeckBridge.notify("ready");
  assert.equal(f.fields.status.className, "jn-pill jn-pill--success");
  assert.equal(f.fields.error.hidden, true);
  await f.panel.close(); streamDeckBridge.notify("disabled");
  assert.equal(f.fields.status.text.textContent, "JDRNINJA.streamDeck.state.ready");
});

test("disconnect asks first, in Foundry's dialog, then disables integration and removes the local key", async () => {
  const f = fixture(); f.panel._generated = "unsaved";
  dialog.opened.length = 0; dialog.answer = false;
  await f.panel._disconnect();
  assert.equal(dialog.opened.length, 1, "the confirmation is Foundry's DialogV2");
  assert.equal(dialog.opened[0].modal, true);
  assert.deepEqual(f.writes, [], "declined: nothing changes");
  assert.equal(f.panel._generated, "unsaved");
  dialog.answer = true;
  await f.panel._disconnect();
  assert.deepEqual(f.writes, [["streamDeckEnabled", false], ["streamDeckKey", ""]]);
  assert.equal(f.panel._generated, "");
  assert.equal(dialog.opened[1].yes.label, "JDRNINJA.streamDeck.disconnect");
  assert.equal(dialog.opened[1].window.title, "JDRNINJA.streamDeck.disconnectTitle");
  assert.equal(dialog.opened[1].content, "<p>JDRNINJA.streamDeck.disconnectText</p>");
});

test("every state of the bridge maps to a pill level, with an icon and its translated name", async () => {
  fixture();
  const english = JSON.parse(await readFile(new URL("../lang/en.json", import.meta.url), "utf8"));
  const states = Object.keys(english).filter(key => key.startsWith("JDRNINJA.streamDeck.state.")).map(key => key.split(".").pop()).sort();
  // The states the bridge can enter are the states that have a name; each of them has a level.
  const bridge = await readFile(new URL("../scripts/stream-deck/bridge.js", import.meta.url), "utf8");
  const entered = new Set([...bridge.matchAll(/(?:notify|stop)\(\s*"(\w+)"/g)].map(match => match[1]));
  for (const state of ["disabled", "disconnected"]) entered.add(state);
  assert([...entered].every(state => states.includes(state)), `Unnamed bridge state: ${[...entered].filter(state => !states.includes(state))}`);
  assert.deepEqual(Object.keys(STREAM_DECK_LEVELS).sort(), states);
  assert.deepEqual({ ...STREAM_DECK_LEVELS }, { ready: "success",
    connecting: "warning", authenticating: "warning", awaitingAuthentication: "warning", synchronizing: "warning",
    disabled: "neutral", unconfigured: "warning", disconnected: "error", unavailable: "error" });
  for (const state of states) {
    const pill = streamDeckPill(state);
    assert.equal(pill.level, STREAM_DECK_LEVELS[state], state);
    assert.equal(pill.label, `JDRNINJA.streamDeck.state.${state}`);
    assert(/^fa-[\w-]+( fa-[\w-]+)*$/.test(pill.icon), state);
  }
  // A state the module does not know is shown as neutral rather than breaking the window.
  assert.equal(streamDeckPill("somethingNew").level, "neutral");
  // The icon tells the level apart even without colour.
  assert.equal(new Set(["success", "warning", "error", "neutral"].map(level => streamDeckPill(
    Object.keys(STREAM_DECK_LEVELS).find(state => STREAM_DECK_LEVELS[state] === level)).icon)).size, 4);
});

test("painting a pill sets its level class, its icon and its text, and tolerates a missing pill", () => {
  fixture();
  const pill = pillElement();
  paintStreamDeckPill(pill, "ready");
  assert.deepEqual([pill.className, pill.icon.className, pill.text.textContent],
    ["jn-pill jn-pill--success", "fa-solid fa-circle-check", "JDRNINJA.streamDeck.state.ready"]);
  paintStreamDeckPill(pill, "disabled");
  assert.deepEqual([pill.className, pill.icon.className], ["jn-pill jn-pill--neutral", "fa-solid fa-circle-minus"]);
  assert.doesNotThrow(() => paintStreamDeckPill(null, "ready"));
});

test("the context carries the pill of the bridge state", async () => {
  const f = fixture();
  for (const [state, level] of [["ready", "success"], ["connecting", "warning"], ["disabled", "neutral"], ["unavailable", "error"]]) {
    streamDeckBridge.state = state;
    const context = await f.panel._prepareContext();
    assert.equal(context.pill.level, level, state);
  }
  streamDeckBridge.state = "disabled";
});

async function renderTemplate(locale, { enabled = true, key = "a".repeat(64), state = "ready", busy = false, ...overrides } = {}) {
  const copy = JSON.parse(await readFile(new URL(`../lang/${locale}.json`, import.meta.url), "utf8"));
  const renderer = Handlebars.create();
  renderer.registerHelper("localize", key => copy[key] ?? key);
  renderer.registerPartial(MENU_TEMPLATE, await readFile(new URL("../templates/menu.hbs", import.meta.url), "utf8"));
  const f = fixture({ enabled, key }); f.panel._busy = busy;
  game.i18n = { localize: key => copy[key] ?? key };
  streamDeckBridge.state = state;
  const context = { ...await f.panel._prepareContext(), ...overrides };
  streamDeckBridge.state = "disabled";
  return { html: renderer.compile(await readFile(new URL("../templates/stream-deck.hbs", import.meta.url), "utf8"))(context), copy, context, f };
}
const escaped = text => Handlebars.escapeExpression(text);
const LOCALES = ["en", "fr", "es", "de", "it"];
/** The action names of a piece of markup, in order. */
const actionsIn = html => [...html.matchAll(/data-action="(\w+)"/g)].map(match => match[1]);

test("D1, working: the window renders every locale with one primary button, the key first, the address folded and Disconnect in the menu", async () => {
  for (const locale of LOCALES) {
    const { html, copy, context } = await renderTemplate(locale);
    assert(!html.includes("JDRNINJA."), `${locale}: unresolved locale key`);
    for (const hook of ['name="streamDeckUrl"', 'name="streamDeckKey"', "data-stream-deck-status", "data-stream-deck-error"]) assert(html.includes(hook), hook);
    // The switch lives in Connections only: no enabling control, no checkbox, nothing of its label or its tooltip here.
    assert(!html.includes("streamDeckEnabled") && !html.includes("jdr-stream-deck-enabled") && !html.includes('type="checkbox"'), locale);
    assert(!("JDRNINJA.streamDeck.enable" in copy) && !("JDRNINJA.streamDeck.enableHint" in copy), locale);
    // The window frame: content that scrolls, a footer that stays, no frame in a frame.
    assert(html.includes('class="standard-form jn-layout') && html.includes('<div class="jn-scroll">'));
    assert(!html.includes("<fieldset") && !html.includes("<legend") && !html.includes('class="badge'));
    // The pill comes first, « Actif » for a working Stream Deck, with its icon and its text, announced politely.
    assert.equal(context.pill.label, copy["JDRNINJA.streamDeck.state.ready"]);
    assert.equal(copy["JDRNINJA.streamDeck.state.ready"], copy["JDRNINJA.panel.state.active"], `${locale}: one word for it works`);
    const line = /<div class="jn-status-line">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
    assert(html.indexOf('<div class="jn-status-line">') < html.indexOf('<section class="jn-section"'), locale);
    assert(/aria-live="polite">\s*<span class="jn-pill jn-pill--success" data-stream-deck-status><i class="fa-solid fa-circle-check" aria-hidden="true" data-pill-icon><\/i><span data-pill-text>/.test(line), locale);
    assert(/<p class="notice notice-error" role="alert" data-stream-deck-error hidden>/.test(line));
    assert(line.indexOf("data-stream-deck-status") < line.indexOf("data-stream-deck-error"), locale);
    assert(!line.includes("jn-status-sentence"), "a working Stream Deck needs no sentence");
    assert.equal((html.match(/data-stream-deck-status/g) ?? []).length, 1);
    assert.equal((html.match(/data-stream-deck-error/g) ?? []).length, 1);
    // One primary button, first in the footer and at its natural width: it follows the state (working: Reconnect).
    const footer = html.slice(html.indexOf('<footer class="form-footer jn-footer">'), html.indexOf("</footer>"));
    assert(footer.length > 0, locale);
    assert.equal((html.match(/class="bright"/g) ?? []).length, 1);
    assert(/^<footer[^>]*>\s*<button type="button" class="bright" data-action="reconnect" data-primary >/.test(footer.trim()), locale);
    assert(footer.includes(`<span data-primary-label>${escaped(copy["JDRNINJA.streamDeck.reconnect"])}</span>`), locale);
    assert(!footer.includes('data-action="save"'));
    // No destructive control is loud: Disconnect is an entry of the footer's « ⋮ » menu, quiet, and nothing is red at rest.
    assert(!html.includes("jn-danger"), locale);
    const menu = /<div class="jn-menu-wrap" data-jn-menu>([\s\S]*?)<\/ul>/.exec(footer)?.[1] ?? "";
    assert(menu.includes(`aria-label="${escaped(copy["JDRNINJA.menu.otherActions"])}"`), locale);
    assert(menu.includes('class="jn-menu-item jn-quiet" data-action="disconnect"'), locale);
    assert(footer.indexOf('data-action="reconnect"') < footer.indexOf("data-jn-menu"), locale);
    assert.deepEqual(actionsIn(footer), ["reconnect", "disconnect"], locale);
    for (const action of new Set(actionsIn(html))) assert.equal(typeof StreamDeckPanel.DEFAULT_OPTIONS.actions[action], "function", action);
    // The key is the only field at first sight, with its generate button labelled (not a bare wand), and its hint.
    const connection = html.slice(html.indexOf('<section class="jn-section">'), html.indexOf("</section>"));
    const generate = /<button type="button" data-action="generate"[^>]*>([\s\S]*?)<\/button>/.exec(connection)?.[1] ?? "";
    assert(generate.includes(escaped(copy["JDRNINJA.streamDeck.generate"])), locale);
    assert(connection.indexOf('name="streamDeckKey"') < connection.indexOf('data-action="generate"'), locale);
    assert(html.includes(escaped(copy["JDRNINJA.streamDeck.keyHint"])));
    assert(/name="streamDeckKey"[^>]*placeholder="•+"/.test(html), "a saved key is shown as dots, never its value");
    assert(!html.includes("a".repeat(64)), "the key itself is never rendered");
    // The address folds: it is inside a closed <details>, with its hint and its detail as a tooltip on a focusable icon.
    const fold = /<details class="jn-fold"([^>]*)>([\s\S]*?)<\/details>/.exec(html);
    assert(fold, locale);
    assert(!/\bopen\b/.test(fold[1]), "closed unless the address was refused");
    assert(fold[2].includes(escaped(copy["JDRNINJA.streamDeck.address"])) && fold[2].includes('name="streamDeckUrl"'), locale);
    assert(!connection.slice(0, connection.indexOf("<details")).includes('name="streamDeckUrl"'), "the address is not at first sight");
    const tooltip = escaped(copy["JDRNINJA.streamDeck.urlDetail"]);
    assert(fold[2].includes(`tabindex="0" role="img" aria-label="${tooltip}" data-tooltip="${tooltip}"`), locale);
    // The security note is in plain words (the new sentence); the old one, with its identifier, is not read any more.
    assert.equal((html.match(/jn-note/g) ?? []).length, 1);
    assert(html.includes(escaped(copy["JDRNINJA.streamDeck.security"])), locale);
    assert(!("JDRNINJA.streamDeck.note" in copy), locale);
    // Every field is named, and its hint is attached to it.
    for (const input of html.matchAll(/<input id="([\w-]+)"([^>]*)>/g)) assert(html.includes(`for="${input[1]}"`) || /aria-label="[^"]+"/.test(input[2]), input[1]);
    for (const described of html.matchAll(/aria-describedby="([\w-]+)"/g)) assert(html.includes(`id="${described[1]}"`), described[1]);
    assert.equal(context.error, "");
  }
});

test("D1: the Variables and macros section sits after the key, in every locale, with the two buttons and the note, and stays usable while busy", async () => {
  for (const locale of LOCALES) {
    for (const busy of [false, true]) {
      const { html, copy } = await renderTemplate(locale, { busy });
      const sections = [...html.matchAll(/<section class="jn-section"[^>]*>[\s\S]*?<\/section>/g)].map(match => match[0]);
      assert.equal(sections.length, 2, locale);
      const [connection, shortcuts] = sections;
      assert(connection.includes('name="streamDeckUrl"') && !connection.includes("openVariables"), locale);
      const title = copy["JDRNINJA.streamDeck.variables"];
      assert(title && title !== copy["JDRNINJA.streamDeck.connection"], locale);
      assert(shortcuts.includes(`<h3 class="jn-section__title"><i class="fa-solid fa-layer-group" aria-hidden="true"></i>${escaped(title)}</h3>`), locale);
      const toolbar = /<div class="jn-toolbar">([\s\S]*?)<\/div>/.exec(shortcuts)?.[1] ?? "";
      const buttons = [...toolbar.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map(match => match[0]);
      assert.deepEqual(buttons, [
        `<button type="button" data-action="openVariables"><i class="fa-solid fa-sliders" aria-hidden="true"></i> ${escaped(copy["JDRNINJA.streamDeck.openVariables"])}</button>`,
        `<button type="button" data-action="openMacroArguments"><i class="fa-solid fa-code" aria-hidden="true"></i> ${escaped(copy["JDRNINJA.streamDeck.openMacros"])}</button>`,
      ], `${locale} busy=${busy}`);
      // The note follows the buttons; both sit before the footer.
      assert(shortcuts.indexOf("openMacroArguments") < shortcuts.indexOf("jn-note"), locale);
      assert(html.indexOf(shortcuts) < html.indexOf('<footer class="form-footer jn-footer">'), locale);
      assert.equal((html.match(/class="bright"/g) ?? []).length, 1, locale);
    }
  }
});

test("D2, first setup: no key, so « Connexion requise », the sentence that says what to do, « Enregistrer et activer » and nothing else", async () => {
  for (const locale of LOCALES) {
    const { html, copy, context } = await renderTemplate(locale, { enabled: false, key: "", state: "disabled" });
    assert(!html.includes("JDRNINJA."), locale);
    assert.equal(context.configured, false);
    // Whatever the bridge says, no key is a first setup.
    assert.equal(context.pill.label, copy["JDRNINJA.streamDeck.state.unconfigured"]);
    const line = /<div class="jn-status-line">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
    assert(line.includes(`<span class="jn-status-sentence">${escaped(copy["JDRNINJA.streamDeck.needKey"])}</span>`), locale);
    // One primary button, Save and enable, and no menu: there is nothing to disconnect.
    const footer = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
    assert.deepEqual(actionsIn(footer), ["save"], locale);
    assert.equal((html.match(/class="bright"/g) ?? []).length, 1);
    assert(footer.includes(`<span data-primary-label>${escaped(copy["JDRNINJA.streamDeck.save"])}</span>`), locale);
    assert(!html.includes("data-jn-menu"), locale);
    // The key and the folded address are there; the Variables and macros section and the security note are not, until it works.
    assert(html.includes('name="streamDeckKey"') && html.includes("jn-fold"));
    assert(!html.includes("••••"), "nothing is saved: no dots");
    assert(new RegExp(`name="streamDeckKey"[^>]*placeholder="${escaped(copy["JDRNINJA.streamDeck.keyPlaceholder"])}"`).test(html), `${locale}: the empty field says what to paste`);
    assert(!html.includes("openVariables") && !html.includes("openMacroArguments") && !html.includes("jn-note") && !html.includes("data-stream-deck-variables"), locale);
    assert.equal((html.match(/class="jn-section"/g) ?? []).length, 1);
  }
  assert.equal(displayedState({ configured: false, state: "disabled" }), "unconfigured");
  assert.equal(displayedState({ configured: true, state: "synchronizing" }), "synchronizing");
});

test("the primary button follows the state: Reconnect only when working and unchanged, otherwise Save and enable", async () => {
  const label = html => /data-primary-label>([^<]*)</.exec(html)?.[1];
  const action = html => /class="bright" data-action="(\w+)"/.exec(html)?.[1];
  const working = await renderTemplate("en");
  assert.deepEqual([action(working.html), label(working.html)], ["reconnect", "Reconnect"]);
  // Switched off from Connections, with a saved key: the click is the consent, and no Variables and macros yet.
  const off = await renderTemplate("en", { enabled: false, state: "disabled" });
  assert.deepEqual([action(off.html), label(off.html)], ["save", "Save and enable"]);
  assert.equal(off.context.pill.label, "Disabled");
  assert(!off.html.includes("openVariables"));
  assert(off.html.includes("data-jn-menu"), "a saved key can still be disconnected");
  // A generated key is a changed key: Save and enable, with the new key shown once, read only, with its own label.
  const f = fixture();
  assert.equal((await f.panel._prepareContext()).primary.action, "reconnect");
  f.panel._generated = "g".repeat(64);
  assert.equal((await f.panel._prepareContext()).primary.action, "save");
  const generated = await renderTemplate("en", { generated: "g".repeat(64), primary: { action: "save", icon: "fa-floppy-disk", label: "Save and enable" } });
  assert(/<input id="jdr-stream-deck-generated" type="text" value="g{64}" readonly/.test(generated.html));
  assert(generated.html.includes('for="jdr-stream-deck-generated"'));
  assert(generated.html.includes(escaped(generated.copy["JDRNINJA.streamDeck.generatedHint"])));
  assert(!(await renderTemplate("en")).html.includes("jdr-stream-deck-generated"));
});

test("typing a key or an address swaps the primary button in place, without a render", () => {
  const f = fixture();
  const button = { dataset: { action: "reconnect" }, i: { className: "" }, label: { textContent: "" },
    querySelector(selector) { return selector === "i" ? this.i : this.label; } };
  const inputs = { streamDeckKey: { value: "" }, streamDeckUrl: { value: "ws://127.0.0.1:19114/jdr-ninja" } };
  f.panel.element = { querySelector: selector => selector === "[data-primary]" ? button : inputs[/name="([^"]+)"/.exec(selector)?.[1]] };
  f.panel._paintPrimary();
  assert.deepEqual([button.dataset.action, button.i.className, button.label.textContent], ["reconnect", "fa-solid fa-rotate", "JDRNINJA.streamDeck.reconnect"]);
  inputs.streamDeckKey.value = "b".repeat(64); f.panel._paintPrimary();
  assert.deepEqual([button.dataset.action, button.i.className, button.label.textContent], ["save", "fa-solid fa-floppy-disk", "JDRNINJA.streamDeck.save"]);
  inputs.streamDeckKey.value = " "; inputs.streamDeckUrl.value = "wss://localhost:19114/jdr-ninja"; f.panel._paintPrimary();
  assert.equal(button.dataset.action, "save", "an edited address changes what the click does");
  inputs.streamDeckUrl.value = "ws://127.0.0.1:19114/jdr-ninja"; f.panel._paintPrimary();
  assert.equal(button.dataset.action, "reconnect", "back to what is saved");
  assert.doesNotThrow(() => { f.panel.element = { querySelector: () => null }; f.panel._paintPrimary(); });
});

test("the window renders its failures: a plain address says it needs a secure one, a refused address opens the fold, and nothing can change while busy", async () => {
  // A page with no Web Crypto (a plain http address that is not localhost): the sentence is the new one, not the old one.
  const crypto = streamDeckBridge.crypto;
  try {
    streamDeckBridge.crypto = {};
    const plain = await renderTemplate("fr");
    assert.equal(plain.context.error, plain.copy["JDRNINJA.streamDeck.insecure"]);
    assert(/<p class="notice notice-error" role="alert" data-stream-deck-error >/.test(plain.html));
    assert(plain.html.includes(escaped(plain.copy["JDRNINJA.streamDeck.insecure"])));
    // The bridge's own refusal reads the same sentence.
    streamDeckBridge.crypto = crypto;
    streamDeckBridge.notify("unavailable", "secureContext");
    const refused = await fixture().panel._prepareContext();
    assert.equal(refused.error, "JDRNINJA.streamDeck.insecure");
  } finally { streamDeckBridge.crypto = crypto; streamDeckBridge.notify("disabled"); }
  assert.equal((await renderTemplate("fr")).context.error, "");
  const failed = await renderTemplate("en", { error: "Boom" });
  assert(/<p class="notice notice-error" role="alert" data-stream-deck-error >Boom<\/p>/.test(failed.html));
  // The address was refused: the fold opens by itself, and the sentence is the one of the address.
  const f = fixture(); f.fields.streamDeckUrl.value = "wss://example.com/jdr-ninja";
  await f.panel._save();
  const context = await f.panel._prepareContext();
  assert.equal(context.addressOpen, true);
  assert.equal(context.error, "JDRNINJA.streamDeck.error.invalidEndpoint");
  const opened = await renderTemplate("en", { addressOpen: true });
  assert(/<details class="jn-fold"[^>]* open>/.test(opened.html));
  // A key refused leaves the fold closed.
  f.fields.streamDeckUrl.value = f.settings.streamDeckUrl; f.fields.streamDeckKey.value = "short";
  await f.panel._save();
  assert.equal((await f.panel._prepareContext()).addressOpen, false);
  // Nothing can be changed while an operation runs, the menu's entry included.
  const busy = await renderTemplate("en", { busy: true });
  assert(/data-action="generate"[^>]*disabled/.test(busy.html));
  assert(/data-primary disabled>/.test(busy.html));
  assert(/data-action="disconnect" disabled/.test(busy.html));
  for (const field of ["streamDeckUrl", "streamDeckKey"]) assert(new RegExp(`name="${field}"[^>]*disabled`).test(busy.html), field);
  assert(!busy.html.includes("streamDeckEnabled"));
});

test("the Stream Deck template escapes generated keys and errors, in every locale", async () => {
  for (const locale of LOCALES) {
    const { html } = await renderTemplate(locale, { generated: '"<script>', error: "<script>" });
    assert(!html.includes("<script>") && !html.includes("JDRNINJA."), locale);
  }
});

test("the Variables and macros actions open the variables window and the macro arguments window", async () => {
  const { VariablePanel } = await import("../scripts/variables/panel.js");
  const { MacroArgumentsPanel } = await import("../scripts/variables/macro-panel.js");
  const { actions } = StreamDeckPanel.DEFAULT_OPTIONS;
  const original = [VariablePanel.open, MacroArgumentsPanel.open];
  const opened = [];
  try {
    VariablePanel.open = () => { opened.push("variables"); return "variables window"; };
    MacroArgumentsPanel.open = () => { opened.push("macroArguments"); return "macro arguments window"; };
    const f = fixture();
    // The application calls an action with the panel as `this`; neither action touches the connection or its settings.
    assert.equal(actions.openVariables.call(f.panel), "variables window");
    assert.deepEqual(opened, ["variables"]);
    assert.equal(actions.openMacroArguments.call(f.panel), "macro arguments window");
    assert.deepEqual(opened, ["variables", "macroArguments"]);
    assert.equal(f.writes.length, 0);
    assert.equal(f.panel._busy, false);
  } finally { [VariablePanel.open, MacroArgumentsPanel.open] = original; }
});
