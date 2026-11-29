import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import Handlebars from "handlebars";
import { emptyStore, copy } from "../scripts/variables/schema.js";
import { variableService } from "../scripts/variables/service.js";
import { registerVariableSettings } from "../scripts/variables/settings.js";
import { MENU_TEMPLATE } from "../scripts/ui/menu.js";
Handlebars.registerPartial(MENU_TEMPLATE, await readFile(new URL("../templates/menu.hbs", import.meta.url), "utf8"));

class App {
  rendered = false; renders = 0; fronted = 0;
  element = { querySelector: () => null, querySelectorAll: () => [], ownerDocument: {}, addEventListener() {}, removeEventListener() {} };
  async render() { this.rendered = true; this.renders++; this.context = await this._prepareContext(); this._onRender?.(this.context, {}); return this; }
  async close() { this.rendered = false; }
  bringToFront() { this.fronted++; }
}
const flush = () => new Promise(resolve => setImmediate(resolve));
/** Counts live subscriptions to the variable service and lets a test send its notifications. */
function subscriptions() {
  const active = new Set();
  variableService.subscribe = listener => { active.add(listener); return () => active.delete(listener); };
  return { active, notify: () => { for (const listener of active) listener({}); },
    restore: () => { delete variableService.subscribe; } };
}
globalThis.foundry = { applications: { api: { ApplicationV2: App, HandlebarsApplicationMixin: base => base, DialogV2: { confirm: async () => true } } } };
const user = { id: "gm", isGM: true, role: 4, active: true, can: () => true }, stored = { world: { ...emptyStore(), controller: "gm" }, personal: emptyStore() };
const collection = { contents: [], get: () => undefined };
globalThis.game = { user, world: { id: "fixture" }, users: { contents: [user], get: id => id === user.id ? user : null },
  settings: { get: (_m, key) => copy(stored[key === "variablesWorld" ? "world" : "personal"]) }, i18n: { localize: key => key },
  actors: collection, journal: collection, macros: collection, scenes: collection, playlists: collection, tables: collection, combats: collection };
globalThis.canvas = {};
globalThis.ui = { notifications: { warn: () => {} } };
const { VariablePanel, VT, variableError, dependencies, typedValue, PILLS, foldOpen, bindFolds } = await import("../scripts/variables/panel.js");
const { MacroArgumentsPanel } = await import("../scripts/variables/macro-panel.js");

test("variables use native user storage, have no activation preference and no line in Configure Settings", () => {
  const settings = [], menus = []; const previous = game.settings;
  game.settings = { register: (_m, key, options) => settings.push({ key, ...options }), registerMenu: (_m, key, options) => menus.push({ key, ...options }) };
  try { registerVariableSettings(); } finally { game.settings = previous; }
  assert.deepEqual(settings.map(s => [s.key, s.scope, s.config]), [["variablesWorld", "world", false], ["variablesPersonal", "user", false]]);
  assert.equal(menus.length, 0, "the two windows open from Connections and from the Stream Deck window");
  assert(!settings.some(s => s.key.endsWith("Enabled")));
});
test("management templates render in all five locales and escape authored fields and macro examples", async () => {
  const templates = await Promise.all(["variables", "macro-arguments"].map(name => readFile(new URL(`../templates/${name}.hbs`, import.meta.url), "utf8")));
  const authored = { id: "x", name: '<script>alert("x")</script>', type: "number", kind: "stored", constraints: {}, current: 1, default: 2 };
  stored.personal.variables = [authored]; const variablePanel = new VariablePanel(); variablePanel.draft = copy(authored); variablePanel.baseRevision = 0;
  for (const lang of ["fr", "en", "de", "es", "it"]) {
    const locale = JSON.parse(await readFile(new URL(`../lang/${lang}.json`, import.meta.url), "utf8")); game.i18n.localize = key => locale[key] ?? key;
    Handlebars.registerHelper("localize", key => locale[key] ?? key);
    const context = await variablePanel._prepareContext(); const html = Handlebars.compile(templates[0])(context);
    assert(!html.includes("JDRNINJA.")); assert(html.includes("&lt;script&gt;")); assert(!html.includes("<script>"));
    const macroHtml = Handlebars.compile(templates[1])({ selected: true, macros: [{ id: "m", name: authored.name }], arguments: [], sample: '<script>unsafe</script>' });
    assert(!macroHtml.includes("JDRNINJA.")); assert(macroHtml.includes("&lt;script&gt;"));
  }
  await variablePanel.close(); stored.personal.variables = [];
});
test("tab controls avoid Foundry's reserved ApplicationV2 action and current choices retain selected IDs", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  assert(!template.includes('data-action="tab"')); assert(template.includes('data-action="switchTab"'));
  stored.personal.lists = [{ id: "l", name: "List", type: "number", entries: [{ id: "a", label: "A", value: 1 }, { id: "b", label: "B", value: 1 }] }];
  stored.personal.variables = [{ id: "v", name: "V", type: "number", kind: "list", constraints: {}, list: { scope: "personal", id: "l" }, current: "b", default: "a", wrap: false }];
  const panel = new VariablePanel(); panel.draft = copy(stored.personal.variables[0]); panel.baseRevision = 0;
  const context = await panel._prepareContext(); assert.equal(context.editor.currentEntryChoices.find(c => c.selected).value, "b"); assert.equal(context.editor.entryChoices.find(c => c.selected).value, "a");
  await panel.close(); stored.personal.variables = []; stored.personal.lists = [];
});
test("live changes mark conflicts and refresh previews without rendering over unsaved fields or focus", async () => {
  const panel = new VariablePanel(); panel.draft = { id: "d" }; panel.baseRevision = 0; panel.rendered = true; let renders = 0, hidden;
  panel.render = async () => { renders++; };
  const stale = { toggleAttribute: (_name, value) => { hidden = value; } }, message = { textContent: "" };
  panel.element = { querySelector: selector => selector === "[data-stale]" ? stale : message, querySelectorAll: () => [] };
  stored.personal.revision = 1; await panel._refreshState(); assert.equal(hidden, false); assert.equal(renders, 0); assert.deepEqual(panel.draft, { id: "d" });
  stored.personal.revision = 0; await panel.close();
});
test("the variables and macro windows are singletons that listen only while shown", async () => {
  const service = subscriptions();
  try {
    const panel = VariablePanel.open(); await flush();
    assert.equal(VariablePanel.open(), panel); assert.equal(panel.renders, 1); assert.equal(panel.fronted, 1);
    assert.equal(service.active.size, 1);
    await panel.render(); assert.equal(service.active.size, 1);
    assert.equal(VariablePanel.instance, panel);
    await panel.close(); assert.equal(service.active.size, 0); assert.equal(VariablePanel.instance, null);
    const next = VariablePanel.open(); assert.notEqual(next, panel); await flush(); await next.close();
    const macro = MacroArgumentsPanel.open(); await flush();
    assert.equal(MacroArgumentsPanel.instance, macro);
    assert.equal(MacroArgumentsPanel.open(), macro); assert.equal(macro.renders, 1); assert.equal(macro.fronted, 1);
    await macro.close(); assert.equal(MacroArgumentsPanel.instance, null);
  } finally { service.restore(); }
});
test("the windows keep their widths, and unsaved changes keep a window open until the GM confirms", async () => {
  assert.equal(VariablePanel.DEFAULT_OPTIONS.position.width, 920); assert.equal(MacroArgumentsPanel.DEFAULT_OPTIONS.position.width, 760);
  const { DialogV2 } = foundry.applications.api, confirm = DialogV2.confirm, answers = [];
  try {
    for (const Panel of [VariablePanel, MacroArgumentsPanel]) {
      const panel = Panel.open(); await flush(); panel.dirty = true;
      DialogV2.confirm = async () => { answers.push(Panel.name); return false; };
      await panel.close(); assert.equal(panel.rendered, true, `${Panel.name} stays open`); assert.equal(Panel.instance, panel);
      DialogV2.confirm = async () => true;
      await panel.close(); assert.equal(panel.rendered, false); assert.equal(Panel.instance, null);
    }
    assert.deepEqual(answers, ["VariablePanel", "MacroArgumentsPanel"]);
  } finally { DialogV2.confirm = confirm; }
});
test("a store that cannot be read gives the window its message alone", async () => {
  const get = game.settings.get; game.settings.get = () => { throw new Error("unreadable"); };
  try {
    const context = await new VariablePanel()._prepareContext();
    assert.deepEqual(Object.keys(context).sort(), ["error", "layout"]); assert.equal(context.error, variableError(new Error("unreadable")));
  } finally { game.settings.get = get; }
});
test("with no draft, world changes rewrite values in place; only a definition change redraws, keeping the search, focus and caret", async () => {
  const service = subscriptions();
  const hp = { id: "hp", name: "HP", type: "number", kind: "stored", constraints: {}, current: 3, default: 0 };
  stored.personal.variables = [hp];
  const panel = new VariablePanel(), view = { renders: 0, prepares: 0, focused: null, controls: [], cells: [] };
  const prepare = panel._prepareContext.bind(panel);
  panel._prepareContext = async () => { view.prepares++; return prepare(); };
  panel.element = { ownerDocument: { get activeElement() { return view.focused; } }, querySelector: () => null, addEventListener() {}, removeEventListener() {},
    querySelectorAll: selector => selector === "[data-state-id]" ? view.cells : selector === "[name], [data-action]" ? view.controls : [] };
  // A fresh DOM per render, as Foundry replaces the window content: nothing in it is focused.
  const draw = context => {
    const search = { name: "search", tagName: "INPUT", dataset: {}, value: context.search, selectionStart: 0, selectionEnd: 0,
      focus() { view.focused = this; }, setSelectionRange(start, end) { Object.assign(this, { selectionStart: start, selectionEnd: end }); } };
    view.controls = [search, ...context.rows.map(row => ({ name: "", tagName: "BUTTON", dataset: { action: "select", id: row.id },
      focus() { view.focused = this; } }))];
    view.cells = context.rows.map(row => ({ dataset: { stateId: row.id }, textContent: row.value }));
    view.search = search; panel._onRender(context, {});
  };
  panel.rendered = true;
  panel.render = async () => { view.renders++; draw(await panel._prepareContext()); return panel; };
  try {
    draw(await panel._prepareContext());
    assert.equal(service.active.size, 1); assert.equal(view.cells[0].textContent, "3");
    panel.search = "h"; Object.assign(view.search, { value: "h", selectionStart: 1, selectionEnd: 1 }); view.focused = view.search;
    const typing = view.search;
    hp.current = 7; view.prepares = 0;
    for (let i = 0; i < 5; i++) service.notify();
    await panel._refreshing;
    assert.equal(view.prepares, 1); assert.equal(view.renders, 0);
    assert.equal(view.cells[0].textContent, "7"); assert.equal(view.focused, typing);
    stored.personal.variables = [hp, { id: "mp", name: "MP", type: "number", kind: "stored", constraints: {}, current: 2, default: 0 }];
    service.notify(); await panel._refreshing;
    assert.equal(view.renders, 1); assert.notEqual(view.search, typing);
    assert.equal(view.focused, view.search); assert.equal(view.search.value, "h");
    assert.deepEqual([view.search.selectionStart, view.search.selectionEnd], [1, 1]);
    assert.deepEqual(view.cells.map(cell => cell.textContent), ["7", "2"]);
    const rows = (await prepare()).rows; assert.deepEqual(rows.map(row => [row.id, row.hidden]), [["hp", false], ["mp", true]]);
  } finally { stored.personal.variables = []; await panel.close(); service.restore(); }
  assert.equal(service.active.size, 0);
});
test("dependency discovery is explicit about scope and limited to the current user's stores", () => {
  const stores = { world: emptyStore(), personal: emptyStore() };
  stores.personal.variables.push({ id: "use", name: "Use", kind: "list", list: { scope: "world", id: "list" } });
  stores.world.variables.push({ id: "use2", name: "Derived", expression: { op: "ref", scope: "world", id: "ref" } });
  assert.equal(dependencies(stores, "world", "lists", "list").length, 1); assert.equal(dependencies(stores, "world", "variables", "ref").length, 1);
  assert.equal(dependencies(stores, "personal", "lists", "list").length, 0);
});
test("dependency discovery counts a variable used as a part of a document path", () => {
  const stores = { world: emptyStore(), personal: emptyStore() };
  const hero = { op: "ref", scope: "world", id: "hero" }, ability = { op: "ref", scope: "personal", id: "ability" };
  const field = { op: "field", args: [hero], path: ["system", "abilities", ability, "value"] };
  stores.world.variables.push({ id: "plain", name: "Plain", expression: { op: "ref", scope: "world", id: "other" } });
  stores.world.variables.push({ id: "wrapped", name: "Wrapped", expression: { op: "add", args: [{ op: "literal", type: "number", value: 1 }, field] } });
  assert.deepEqual(dependencies(stores, "personal", "variables", "ability"), [`${VT("world")}: Wrapped`]);
  assert.deepEqual(dependencies(stores, "world", "variables", "hero"), [`${VT("world")}: Wrapped`]);
  assert.deepEqual(dependencies(stores, "world", "variables", "other"), [`${VT("world")}: Plain`]);
  assert.deepEqual(dependencies(stores, "world", "variables", "ability"), [], "a reference is matched by scope and id");
  assert.deepEqual(dependencies(stores, "personal", "lists", "ability"), [], "a path part is never a list dependency");
});

const numberVariable = (id, name) => ({ id, name, type: "number", kind: "stored", constraints: {}, current: 1, default: 1 });
const setVariables = (world, personal) => { stored.world.variables = world; stored.personal.variables = personal; };
/** A panel editing a new computed variable whose expression text is `text`, in the given scope. */
function expressionEditor(scope, text) {
  const panel = new VariablePanel(); panel.scope = scope; panel.stores = variableService.stores();
  panel.draft = { id: "calc", name: "Calc", type: "number", kind: "computed", constraints: {}, expression: { op: "literal", type: "number", value: 0 } };
  panel.expressionText = text; panel.baseRevision = 0; return panel;
}
const failsWith = code => error => error.code === code;
test("variables are written and listed by name alone, with no scope or identifier", async () => {
  const level = { op: "ref", scope: "world", id: "w1" };
  const computed = (id, name, expression) => ({ id, name, type: "number", kind: "computed", constraints: {}, expression });
  setVariables([numberVariable("w1", "Level")], [numberVariable("p1", "Mine"),
    computed("c1", "Alias", level), computed("c2", "Double", { op: "multiply", args: [level, { op: "literal", type: "number", value: 2 }] })]);
  try {
    const panel = new VariablePanel(); panel.stores = variableService.stores();
    assert.equal(panel.label("world", "w1"), "Level"); assert.equal(panel.label("personal", "p1"), "Mine");
    assert.equal(panel.label("world", "gone"), "gone", "the id only stands in for a variable that no longer exists");
    assert.equal(panel.label("personal", "w1"), "w1", "a reference is looked up in its own scope");
    // A stored reference reappears as the name the user typed.
    panel.scope = "personal"; panel.baseRevision = 0;
    const shown = async id => { panel.draft = copy(stored.personal.variables.find(v => v.id === id)); return (await panel._prepareContext()).editor.expressionText; };
    const alias = await shown("c1"); assert.equal(alias, "@{Level}"); assert(!/World|Personal|\[|w1/.test(alias));
    assert.equal(await shown("c2"), "@{Level} * 2");
  } finally { setVariables([], []); }
});
test("an expression name resolves to exactly one variable, trimmed and compared exactly", () => {
  setVariables([numberVariable("w1", "Level "), numberVariable("w2", "Tier")], [numberVariable("p1", "Mine")]);
  try {
    const ref = (scope, id) => ({ op: "ref", scope, id }), literal = value => ({ op: "literal", type: "number", value });
    assert.deepEqual(expressionEditor("personal", "@{Level} * 2").compiledDraft().expression, { op: "multiply", args: [ref("world", "w1"), literal(2)] });
    assert.deepEqual(expressionEditor("personal", "@{ Level  } + @{Mine}").compiledDraft().expression, { op: "add", args: [ref("world", "w1"), ref("personal", "p1")] });
    for (const text of ["@{Absent} + 1", "@{level} + 1", "@{World: Level} + 1", "@{w1} + 1"]) {
      assert.throws(() => expressionEditor("personal", text).compiledDraft(), failsWith("missingVariable"), text);
    }
  } finally { setVariables([], []); }
});
test("two variables sharing a name make the reference ambiguous, in the scopes the editor can read", () => {
  setVariables([numberVariable("w1", "Level"), numberVariable("w2", "Tier"), numberVariable("w3", "Tier")], [numberVariable("p1", "Level")]);
  try {
    // A personal variable hides nothing: the world one with the same name is a second match for a personal editor.
    assert.throws(() => expressionEditor("personal", "@{Level} + 1").compiledDraft(), failsWith("duplicateName"));
    assert.throws(() => expressionEditor("world", "@{Tier} + 1").compiledDraft(), failsWith("duplicateName"));
    assert.throws(() => expressionEditor("personal", "@{Tier} + 1").compiledDraft(), failsWith("duplicateName"));
    // The world editor never sees the personal "Level", so that name is not ambiguous there.
    assert.deepEqual(expressionEditor("world", "@{Level} + 1").compiledDraft().expression.args[0], { op: "ref", scope: "world", id: "w1" });
  } finally { setVariables([], []); }
});
test("the world editor cannot resolve a personal variable", () => {
  setVariables([numberVariable("w1", "Level")], [numberVariable("p1", "Mine")]);
  try {
    assert.throws(() => expressionEditor("world", "@{Mine} + 1").compiledDraft(), failsWith("missingVariable"));
    assert.deepEqual(expressionEditor("personal", "@{Mine} + 1").compiledDraft().expression.args[0], { op: "ref", scope: "personal", id: "p1" });
    assert.deepEqual(expressionEditor("world", "@{Level} + 1").compiledDraft().expression.args[0], { op: "ref", scope: "world", id: "w1" });
  } finally { setVariables([], []); }
});
test("the insert list groups names by scope, omits empty groups and the edited variable, and inserts @{Name}", async () => {
  setVariables([numberVariable("w1", "Level")], [numberVariable("p1", "Mine"), numberVariable("calc", "Calc")]);
  try {
    const personal = expressionEditor("personal", ""); personal.draft.id = "calc";
    const groups = (await personal._prepareContext()).editor.referenceGroups;
    assert.deepEqual(groups.map(group => [group.label, group.options.map(o => [o.value, o.label])]),
      [[VT("world"), [["world:w1", "Level"]]], [VT("personal"), [["personal:p1", "Mine"]]]]);
    const world = expressionEditor("world", ""); world.draft.id = "calc";
    assert.deepEqual((await world._prepareContext()).editor.referenceGroups.map(group => group.label), [VT("world")]);
    setVariables([], [numberVariable("p1", "Mine")]);
    assert.deepEqual((await expressionEditor("personal", "")._prepareContext()).editor.referenceGroups.map(group => group.label), [VT("personal")]);

    setVariables([numberVariable("w1", "Level")], []);
    const panel = expressionEditor("personal", "1 + "); panel.stores = variableService.stores();
    const input = { value: "1 + ", selectionStart: 4, selectionEnd: 4, focus() {},
      setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); } };
    panel.element = { querySelector: selector => selector === '[name="reference"]' ? { value: "world:w1" } : selector === '[data-field="expression"]' ? input : null, querySelectorAll: () => [] };
    await panel._action("insert", {});
    assert.equal(input.value, "1 + @{Level}"); assert.equal(panel.expressionText, "1 + @{Level}"); assert(panel.dirty);
    assert.equal(panel.compiledDraft().expression.args[1].id, "w1");
  } finally { setVariables([], []); }
});
test("the variables template renders the grouped insert list and the path hint in all five locales", async () => {
  const template = Handlebars.compile(await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8"));
  setVariables([numberVariable("w1", "Level")], [numberVariable("p1", "<b>Mine</b>")]);
  const panel = expressionEditor("personal", "@{Level} * 2"); const previous = game.i18n.localize;
  try {
    for (const lang of ["fr", "en", "de", "es", "it"]) {
      const locale = JSON.parse(await readFile(new URL(`../lang/${lang}.json`, import.meta.url), "utf8"));
      game.i18n.localize = key => locale[key] ?? key; Handlebars.registerHelper("localize", key => locale[key] ?? key);
      const html = template(await panel._prepareContext());
      assert(!html.includes("JDRNINJA."), lang);
      const escaped = key => Handlebars.escapeExpression(locale[key]);
      assert(html.includes(`<optgroup label="${escaped("JDRNINJA.variables.world")}"><option value="world:w1">Level</option></optgroup>`), lang);
      assert(html.includes(`<optgroup label="${escaped("JDRNINJA.variables.personal")}"><option value="personal:p1">&lt;b&gt;Mine&lt;/b&gt;</option></optgroup>`), lang);
      assert(html.indexOf("<optgroup") < html.indexOf("data-action=\"insert\"") && html.includes("@{Level} * 2"), lang);
      const hint = locale["JDRNINJA.variables.expressionHint"];
      assert(html.includes(escaped("JDRNINJA.variables.expressionHint")), lang); assert(hint.includes("@{") && hint.includes(".system.attributes.inspiration"), lang);
      // The syntax help folds behind its own button, closed by default; it is not a tooltip.
      assert(html.includes(`<p class="hint" id="jn-variable-expression-hint" hidden>${escaped("JDRNINJA.variables.expressionHint")}</p>`), lang);
      assert(html.includes(`aria-controls="jn-variable-expression-hint" aria-expanded="false">${escaped("JDRNINJA.variables.syntaxHelp")}`), lang);
      assert(html.includes('aria-describedby="jn-variable-expression-hint"'), lang);
      assert(!/documentName|documentUuid/.test(hint), lang);
      for (const name of ["min", "max", "clamp", "round", "floor", "ceil", "abs", "if", "concat", "true", "false"]) assert(hint.includes(name), `${lang} ${name}`);
      const duplicate = locale["JDRNINJA.variables.error.duplicateName"];
      assert(duplicate, lang); assert.equal(variableError({ code: "duplicateName" }), duplicate, lang);
    }
  } finally { game.i18n.localize = previous; setVariables([], []); }
});
test("typed editor accepts false/zero without truthiness coercion and recipes stay explicit", () => {
  assert.equal(typedValue("number", "0"), 0); assert.equal(typedValue("boolean", "false"), false); assert.throws(() => typedValue("number", ""));
  assert.deepEqual(typedValue("Actor", "", "userCharacter", "user"), { source: "userCharacter", userId: "user" });
  assert.deepEqual(typedValue("Token", "", "selectedToken"), { source: "selectedToken" });
});

// Window structure: native V14 form groups, segmented tabs, state pills and a fixed footer, with every hook the code, the tools and the screenshots use.
const PILL = /<span class="jn-pill jn-pill--(\w+)"><i class="fa-solid ([\w-]+)" aria-hidden="true"><\/i>([^<]*)<\/span>/g;
const countOf = (html, pattern) => (html.match(pattern) ?? []).length;
const actions = html => new Set([...html.matchAll(/data-action="(\w+)"/g)].map(match => match[1]));
async function renderEnglish(template, context) {
  const locale = JSON.parse(await readFile(new URL("../lang/en.json", import.meta.url), "utf8"));
  game.i18n.localize = key => locale[key] ?? key; Handlebars.registerHelper("localize", key => locale[key] ?? key);
  return { html: Handlebars.compile(template)(context), locale };
}
const heroInspiration = { id: "hero-inspiration", name: "Hero inspiration", type: "boolean", kind: "computed", constraints: {}, expression: { op: "literal", type: "boolean", value: true } };

test("the variables window has one bar of tabs, rows with a rule, and a footer with one primary action and a menu", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  setVariables([heroInspiration, numberVariable("ritual", "Ritual countdown")], []);
  try {
    const panel = new VariablePanel(); panel.scope = "world"; panel.draft = copy(heroInspiration); panel.baseRevision = 0;
    const { html } = await renderEnglish(template, await panel._prepareContext());
    assert(!/<fieldset|<legend/.test(html), "sections replace fieldsets");
    // Scope and kind tabs are real tabs in one bar: the scope first, the write state, then the kind.
    assert.equal(countOf(html, /role="tablist"/g), 2); assert.equal(countOf(html, /role="tab"/g), 4);
    assert.equal(countOf(html, /class="jn-tabs" role="tablist"/g), 2); assert.equal(countOf(html, /class="jn-toolbar jn-variable-bar"/g), 1);
    assert(html.includes('role="tab" data-action="scope" data-value="world" aria-selected="true"'));
    assert(html.includes('role="tab" data-action="scope" data-value="personal" aria-selected="false"'));
    assert(html.includes('role="tab" data-action="switchTab" data-value="variables" aria-selected="true"'));
    assert(!/role="tab"[^>]*aria-pressed/.test(html));
    const bar = html.slice(html.indexOf("jn-variable-bar"), html.indexOf("jn-variable-columns"));
    assert(bar.indexOf('data-action="scope"') < bar.indexOf("jn-pill") && bar.indexOf("jn-pill") < bar.indexOf('data-action="switchTab"'));
    assert(!html.includes("jn-variable-controller"), "the controller left the top of the window");
    // The list is rows with a rule between them and a fill on the selected one: no card, and the hooks the live refresh patches stay.
    assert(html.includes('<ul class="jn-rows jn-variable-list">')); assert(!html.includes("jn-card jn-variable-row"));
    assert(/<li class="jn-row jn-variable-row is-selected" data-row-name="Hero inspiration"/.test(html));
    assert(/<li class="jn-row jn-variable-row" data-row-name="Ritual countdown"/.test(html));
    assert(/data-action="select" data-id="hero-inspiration" aria-pressed="true"/.test(html) && /data-action="select" data-id="ritual" aria-pressed="false"/.test(html));
    assert(html.includes('data-state-id="hero-inspiration"') && html.includes('data-state-id="ritual"'));
    // The footer: the one primary button first, the preview next, then the menu, which holds the quiet and destructive actions.
    const footer = html.slice(html.indexOf('<footer class="form-footer jn-footer">')); assert(footer.includes("</footer>"));
    assert.equal(countOf(html, /class="bright"/g), 1); assert(footer.includes('class="bright" data-action="save"'));
    const order = ['data-action="save"', 'data-action="preview"', "data-jn-menu"].map(token => footer.indexOf(token));
    assert(order.every(position => position > 0) && order.every((position, index) => index === 0 || position > order[index - 1]), "footer order");
    assert(!/class="jn-danger"/.test(html), "no destructive control is red at rest");
    const menu = footer.slice(footer.indexOf("data-jn-menu"));
    for (const name of ["duplicate", "reload", "remove"]) assert(menu.includes(`data-action="${name}"`), name);
    assert(/class="jn-menu-item jn-quiet" data-action="remove"/.test(menu), "Delete is the quiet entry of the menu");
    assert(!/data-action="(duplicate|reload|remove)"/.test(footer.slice(0, footer.indexOf("data-jn-menu"))));
    assert(!html.slice(0, html.indexOf("<footer")).includes('data-action="save"') && !html.slice(0, html.indexOf("<footer")).includes('data-action="remove"'));
    for (const hook of ["scope", "switchTab", "select", "create", "save", "preview", "duplicate", "reload", "remove", "insert"]) assert(actions(html).has(hook), hook);
    for (const hook of ['data-field="name"', 'data-field="type"', 'data-field="kind"', 'data-field="expression"', 'name="reference"', 'name="search"']) assert(html.includes(hook), hook);
    assert(html.includes('class="jn-variable-columns"')); assert(html.includes("data-stale") && html.includes('data-message role="status"'));
    // Every field keeps an associated label.
    for (const id of ["jn-variable-name", "jn-variable-type", "jn-variable-kind", "jn-variable-expression"]) assert(html.includes(`for="${id}"`) && html.includes(`id="${id}"`), id);
    // A new definition has nothing to delete, and a window with no draft keeps only the menu of the footer.
    panel.draft = { id: "new", name: "", type: "number", kind: "stored", current: 0, default: 0, constraints: {} };
    const created = (await renderEnglish(template, await panel._prepareContext())).html;
    assert(!created.includes('data-action="remove"')); assert.equal(countOf(created, /class="bright"/g), 1);
    panel.draft = null;
    const idle = (await renderEnglish(template, await panel._prepareContext())).html;
    assert(idle.includes('<footer class="form-footer jn-footer">') && !idle.includes('class="bright"') && !idle.includes('data-action="preview"'));
    assert(!/data-action="(duplicate|reload|remove|save)"/.test(idle)); assert(idle.includes("JDRNINJA") === false);
  } finally { setVariables([], []); }
});
test("the value and the other uses of a definition share one line that is always shown", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  const user = { id: "use", name: "Use", type: "number", kind: "computed", constraints: {}, expression: { op: "ref", scope: "personal", id: "ritual" } };
  setVariables([], [numberVariable("ritual", "Ritual countdown"), user]);
  try {
    const panel = new VariablePanel(); panel.baseRevision = 0;
    const line = async id => { panel.draft = copy(stored.personal.variables.find(v => v.id === id)); const { html, locale } = await renderEnglish(template, await panel._prepareContext());
      const at = html.indexOf('<p class="jn-muted jn-variable-deps">'); return { html, locale, text: html.slice(at, html.indexOf("</p>", at)) }; };
    const used = await line("ritual");
    assert(/<strong class="jn-variable-current" data-state-id="ritual">1<\/strong>/.test(used.text), "the value is patched live, like the list's");
    assert(used.text.includes(`${used.locale["JDRNINJA.variables.dependencies"]}: Personal: Use`), used.text);
    const alone = await line("use");
    assert(alone.text.includes(alone.locale["JDRNINJA.variables.noOtherUse"]) && !alone.text.includes(alone.locale["JDRNINJA.variables.dependencies"]));
    // A list has no value, and keeps the plain line.
    stored.personal.lists = [{ id: "l", name: "List", type: "number", entries: [] }]; panel.collection = "lists"; panel.draft = copy(stored.personal.lists[0]);
    const list = (await renderEnglish(template, await panel._prepareContext())).html;
    assert(!list.includes("jn-variable-current") && list.includes("JDRNINJA") === false);
  } finally { stored.personal.lists = []; setVariables([], []); }
});
test("the syntax help folds closed by default, is remembered, and is toggled by its button", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  const panel = expressionEditor("personal", "1 + 1");
  assert.equal(foldOpen("syntax"), false);
  const closed = (await renderEnglish(template, await panel._prepareContext())).html;
  assert(closed.includes('aria-expanded="false"') && /id="jn-variable-expression-hint" hidden>/.test(closed));
  // A fake DOM: the toggle and the paragraph it controls.
  const target = { hidden: true }, attributes = { "aria-expanded": "false", "aria-controls": "jn-variable-expression-hint" };
  let click; const toggle = { dataset: { foldToggle: "syntax" }, getAttribute: name => attributes[name], setAttribute: (name, value) => { attributes[name] = value; }, addEventListener: (_event, handler) => { click = handler; } };
  const root = { querySelectorAll: selector => selector === "[data-fold-toggle]" ? [toggle] : [], querySelector: selector => selector === "#jn-variable-expression-hint" ? target : null };
  bindFolds(root); click();
  assert.equal(target.hidden, false); assert.equal(attributes["aria-expanded"], "true"); assert.equal(foldOpen("syntax"), true);
  const open = (await renderEnglish(template, await panel._prepareContext())).html;
  assert(open.includes('aria-expanded="true"') && !/id="jn-variable-expression-hint" hidden>/.test(open), "a new render keeps it open");
  click(); assert.equal(target.hidden, true); assert.equal(foldOpen("syntax"), false);
});
test("the footer menu holds the draft's quiet actions and who holds the world's variables, with Me désigner only when it applies", async () => {
  const second = { id: "gm2", name: "Second", isGM: true, role: 4, active: true, can: () => true };
  const users = game.users, localize = game.i18n.localize; game.users = { contents: [user, second], get: id => [user, second].find(u => u.id === id) ?? null };
  game.i18n.localize = key => key; user.name = "Alice";
  const panel = new VariablePanel(); panel.scope = "world"; setVariables([numberVariable("w1", "Level")], []);
  try {
    panel.draft = copy(stored.world.variables[0]); panel.baseRevision = 0;
    const labels = menu => menu.items.map(item => [item.action, item.label, item.disabled, item.destructive, item.id]);
    // The controller opens the window: its own state is told, it may hand the world over to another GM, and Delete is last and quiet.
    let context = await panel._prepareContext();
    assert.deepEqual(labels(context.menu), [["duplicate", "JDRNINJA.variables.duplicate", false, false, ""], ["reload", "JDRNINJA.variables.reload", false, false, ""],
      ["info", "JDRNINJA.variables.controller", true, false, ""], ["info", "Alice", true, false, ""], ["info", "JDRNINJA.variables.online", true, false, ""],
      ["info", "JDRNINJA.variables.assign", true, false, ""], ["controller", "Second", false, false, "gm2"], ["remove", "JDRNINJA.variables.remove", false, true, ""]]);
    assert(!context.menu.items.some(item => item.label === "JDRNINJA.variables.assignMe"), "the controller is already the one");
    // The controller left: the GM who may take over is offered « Me désigner ».
    user.active = false; stored.world.controller = "gone"; game.user = second;
    context = await panel._prepareContext();
    assert.equal(context.canAssign, true);
    assert.deepEqual(context.menu.items.filter(item => item.action === "controller").map(item => [item.label, item.id]), [["JDRNINJA.variables.assignMe", "gm2"]]);
  } finally { game.user = user; user.active = true; stored.world.controller = "gm"; game.users = users; game.i18n.localize = localize; delete user.name; setVariables([], []); }
});
test("the controller menu entry assigns the GM it names", async () => {
  const assigned = [], assign = variableService.assignController, reconcile = variableService.reconcile;
  variableService.assignController = async (id, revision) => { assigned.push([id, revision]); }; variableService.reconcile = async () => {};
  try {
    const panel = new VariablePanel(); panel.rendered = true; panel.render = async () => {};
    await panel._action("controller", { dataset: { id: "gm2" } });
    assert.deepEqual(assigned, [["gm2", stored.world.revision]]);
  } finally { variableService.assignController = assign; variableService.reconcile = reconcile; }
});
test("the world controller and the write state show as pills whose colour, icon and text agree", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  assert.deepEqual(Object.keys(PILLS).sort(), ["offline", "online", "readOnly", "writable"]);
  assert.deepEqual([PILLS.online.level, PILLS.offline.level, PILLS.writable.level, PILLS.readOnly.level], ["success", "warning", "success", "neutral"]);
  assert.equal(new Set(Object.values(PILLS).map(pill => pill.icon)).size, 4, "each state has its own icon");
  const panel = new VariablePanel(); panel.scope = "world";
  const pills = async () => { const { html, locale } = await renderEnglish(template, await panel._prepareContext());
    return { locale, found: [...html.matchAll(PILL)].map(([, level, icon, text]) => ({ level, icon, text })) }; };
  try {
    // The window shows its write state as a pill beside the scope; the controller's state lives in the footer menu.
    let { locale, found } = await pills();
    assert.deepEqual(found, [{ level: "success", icon: PILLS.writable.icon, text: locale["JDRNINJA.variables.writable"] }]);
    // The controller goes offline: the window turns read-only and says so, and the menu says why with a warning icon.
    user.active = false;
    ({ found } = await pills());
    assert.deepEqual(found, [{ level: "neutral", icon: PILLS.readOnly.icon, text: locale["JDRNINJA.variables.readOnly"] }]);
    const context = await panel._prepareContext(); assert.equal(context.controllerPill, PILLS.offline); assert.equal(context.statusPill, PILLS.readOnly);
    assert(context.menu.items.some(item => item.label === locale["JDRNINJA.variables.offline"] && item.icon === PILLS.offline.icon && item.disabled));
    // With no assigned GM the controller reads as offline too.
    stored.world.controller = "gone";
    assert.equal((await panel._prepareContext()).controllerPill, PILLS.offline);
  } finally { user.active = true; stored.world.controller = "gm"; }
});
test("a read-only editor disables its controls and offers no write action", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  const list = { id: "l", name: "List", type: "number", entries: [{ id: "a", label: "A", value: 1 }, { id: "b", label: "B", value: 2 }] };
  stored.world.lists = [list]; setVariables([numberVariable("w1", "Level")], []); user.active = false;
  try {
    const panel = new VariablePanel(); panel.scope = "world"; panel.baseRevision = 0;
    const open = async (collection, record) => { panel.collection = collection; panel.draft = copy(record); return (await renderEnglish(template, await panel._prepareContext())).html; };
    const variable = await open("variables", stored.world.variables[0]);
    assert(/<input id="jn-variable-name"[^>]*disabled/.test(variable)); assert(/<select id="jn-variable-kind"[^>]*disabled/.test(variable));
    assert(/<input id="jn-value-default-value"[^>]*disabled/.test(variable)); assert(/name="operation"[^>]*disabled/.test(variable) && /data-action="mutate" disabled/.test(variable));
    for (const hidden of ["save", "duplicate", "remove", "create"]) assert(!actions(variable).has(hidden), hidden);
    assert(actions(variable).has("preview") && actions(variable).has("reload")); assert.equal(countOf(variable, /class="bright"/g), 0);
    const entries = await open("lists", list);
    assert(/data-action="entryAdd" disabled/.test(entries)); assert(/data-action="entryRemove"[^>]*disabled/.test(entries));
    assert(/data-action="entryUp" data-id="a"[^>]*disabled/.test(entries) && /data-action="entryDown" data-id="b"[^>]*disabled/.test(entries));
  } finally { user.active = true; stored.world.lists = []; setVariables([], []); }
});
test("list entries and value cards keep their value hooks, labels and move controls", async () => {
  const template = await readFile(new URL("../templates/variables.hbs", import.meta.url), "utf8");
  const list = { id: "l", name: "List", type: "number", entries: [{ id: "a", label: "A", value: 1 }, { id: "b", label: "B", value: 2 }] };
  stored.personal.lists = [list];
  try {
    const panel = new VariablePanel(); panel.collection = "lists"; panel.draft = copy(list); panel.baseRevision = 0;
    const { html, locale } = await renderEnglish(template, await panel._prepareContext());
    assert.equal(countOf(html, /data-value-key="/g), 2); assert(html.includes('data-value-key="a"') && html.includes('data-value-key="b"'));
    for (const key of ["a", "b"]) for (const field of ["label", "value"]) assert(html.includes(`id="jn-value-${key}-${field}"`) && html.includes(`for="jn-value-${key}-${field}"`) && html.includes(`data-value-field="${field}"`));
    // Icon-only controls carry their name and tooltip; the first entry cannot move up, the last cannot move down.
    for (const [action, key] of [["entryUp", "up"], ["entryDown", "down"], ["entryRemove", "remove"]]) {
      const text = Handlebars.escapeExpression(locale[`JDRNINJA.variables.${key}`]);
      assert.equal(countOf(html, new RegExp(`data-action="${action}" data-id="[ab]" aria-label="${text}" data-tooltip="${text}"`, "g")), 2, action);
    }
    assert(/data-action="entryUp" data-id="a"[^>]*disabled/.test(html) && !/data-action="entryUp" data-id="b"[^>]*disabled/.test(html));
    assert(/data-action="entryDown" data-id="b"[^>]*disabled/.test(html) && !/data-action="entryDown" data-id="a"[^>]*disabled/.test(html));
    assert(/class="jn-icon-button jn-quiet" data-action="entryRemove"/.test(html) && !html.includes("jn-danger"));
    assert(actions(html).has("entryAdd") && html.indexOf('data-value-key="b"') < html.indexOf('data-action="entryAdd"'));
    assert(!/<fieldset|<legend/.test(html));
  } finally { stored.personal.lists = []; }
});
const macroFixture = () => {
  const declaration = { version: 1, arguments: [{ name: "target", type: "Token", required: true }, { name: "amount", type: "number", required: true, default: 5 },
    { name: "damageType", type: "text", required: false, default: "fire" }] };
  const macro = { id: "m", name: "Deal damage", type: "script", canExecute: true, testUserPermission: () => true, getFlag: () => declaration };
  return { declaration, macro };
};
test("the macro window shows its arguments as a table with a quiet remove, a folded sample and a footer with a menu", async () => {
  const template = await readFile(new URL("../templates/macro-arguments.hbs", import.meta.url), "utf8");
  const { declaration, macro } = macroFixture();
  const previous = game.macros; game.macros = { contents: [macro], get: id => id === "m" ? macro : undefined };
  try {
    const panel = new MacroArgumentsPanel(); panel.macroId = "m"; panel.draft = copy(declaration); panel.base = JSON.stringify(declaration);
    const { html, locale } = await renderEnglish(template, await panel._prepareContext());
    assert(!/<fieldset|<legend/.test(html), "no fieldset per argument");
    assert(html.includes('<table class="jn-arguments">')); assert.equal(countOf(html, /<th scope="col"/g), 5);
    assert.equal(countOf(html, /<tr data-argument="\d">/g), 3); for (const index of [0, 1, 2]) assert(html.includes(`<tr data-argument="${index}">`));
    for (const field of ["name", "type", "required", "default"]) assert.equal(countOf(html, new RegExp(`data-arg-field="${field}"`, "g")), 3, field);
    assert(!html.includes("hasDefault"), "the unlabelled box before the default is gone");
    assert.equal(countOf(html, /type="checkbox"/g), 3, "only the required boxes remain");
    assert(html.includes('value="fire"') && html.includes('value="5"'));
    // An empty default field says « no default » in its placeholder.
    const none = Handlebars.escapeExpression(locale["JDRNINJA.macros.noDefault"]);
    assert.equal(countOf(html, new RegExp(`data-arg-field="default" value="[^"]*" placeholder="${none}"`, "g")), 3);
    // Removing is a quiet icon button, named and with a hint, one per row, keeping the index it removes.
    const remove = Handlebars.escapeExpression(locale["JDRNINJA.macros.removeArgument"]);
    for (const index of [0, 1, 2]) assert(html.includes(`class="jn-icon-button jn-quiet" data-action="remove" data-index="${index}" aria-label="${remove}" data-tooltip="${remove}"`), `remove ${index}`);
    assert(!html.includes("jn-danger"));
    // Every table control is named, since the column headers are not labels.
    assert.equal(countOf(html, /<input type="text" maxlength="64" data-arg-field="name"[^>]*aria-label="[^"]+"/g), 3);
    assert.equal(countOf(html, /<select data-arg-field="type" aria-label="[^"]+"/g), 3);
    // The picker sits in a toolbar, "Add argument" under the table, the window actions in the footer.
    assert(/<div class="jn-toolbar jn-macro-picker">\s*<select name="macro"/.test(html) && html.includes('data-action="load"'));
    const footerAt = html.indexOf('<footer class="form-footer jn-footer">'); assert(footerAt > 0);
    assert(html.indexOf("</table>") < html.indexOf('data-action="add"') && html.indexOf('data-action="add"') < footerAt);
    // The sample folds, closed by default, next to the help that explains it.
    const sample = Handlebars.escapeExpression(locale["JDRNINJA.macros.sample"]);
    assert(html.includes(`aria-controls="jn-macro-sample" aria-expanded="false">${sample}`) && /id="jn-macro-sample" hidden>/.test(html));
    assert(html.includes(`<pre class="jn-code"><code>${Handlebars.escapeExpression("const args = scope.jdrNinja.arguments;")}`));
    // One primary button, then the menu whose only entry is the quiet, confirmed removal of the declaration.
    const footer = html.slice(footerAt);
    assert.equal(countOf(html, /class="bright"/g), 1); assert(footer.includes('class="bright" data-action="save"'));
    assert(footer.indexOf('data-action="save"') < footer.indexOf("data-jn-menu") && footer.indexOf("data-jn-menu") < footer.indexOf('data-action="disable"'));
    assert(/class="jn-menu-item jn-quiet" data-action="disable"/.test(footer)); assert.equal(countOf(html, /data-action="disable"/g), 1);
    assert(!html.slice(0, footerAt).includes('data-action="disable"'));
    assert(html.includes('data-argument') && html.includes('role="status"'));
    // Without an argument there is no table, only the add button; without a macro there is nothing to save.
    panel.draft = { version: 1, arguments: [] };
    const bare = (await renderEnglish(template, await panel._prepareContext())).html;
    assert(!bare.includes("<table") && actions(bare).has("add") && actions(bare).has("save"));
    panel.macroId = "";
    const idle = (await renderEnglish(template, await panel._prepareContext())).html;
    assert(!idle.includes("<footer") && !idle.includes("<table") && !actions(idle).has("add") && actions(idle).has("load"));
  } finally { game.macros = previous; }
});
test("a declared default is read from its field alone: empty means none, anything else is typed", () => {
  const { declaration, macro } = macroFixture(); const previous = game.macros; game.macros = { contents: [macro], get: () => macro };
  try {
    const panel = new MacroArgumentsPanel(); panel.macroId = "m"; panel.draft = copy(declaration);
    const defaults = ["", "7", "  "];
    const rows = declaration.arguments.map((arg, index) => { const fields = { name: { value: arg.name }, type: { value: arg.type }, required: { checked: arg.required }, default: { value: defaults[index] } };
      return { dataset: { argument: String(index) }, querySelector: selector => fields[selector.match(/"(\w+)"/)[1]], fields }; });
    panel.element = { querySelectorAll: selector => selector === "[data-argument]" ? rows : [] };
    panel.capture();
    assert.equal("default" in panel.draft.arguments[0], false); assert.equal(panel.draft.arguments[1].default, 7); assert.equal("default" in panel.draft.arguments[2], false);
    rows[1].fields.default.value = "zero"; assert.throws(() => panel.capture());
  } finally { game.macros = previous; }
});
test("removing the declared arguments from the menu keeps its confirmation, and a refusal changes nothing", async () => {
  const { declaration, macro } = macroFixture(); let flag = declaration; const previous = game.macros, runs = [];
  macro.getFlag = () => flag; macro.unsetFlag = async () => { flag = undefined; };
  game.macros = { contents: [macro], get: () => macro };
  const run = variableService.run; variableService.run = async fn => { runs.push(1); return fn({ guard() {} }); };
  const { DialogV2 } = foundry.applications.api, confirm = DialogV2.confirm; let asked = 0;
  try {
    const panel = new MacroArgumentsPanel(); panel.macroId = "m"; panel.draft = copy(declaration); panel.base = JSON.stringify(declaration); panel.rendered = true; panel.render = async () => {}; panel.element = { querySelectorAll: () => [] };
    DialogV2.confirm = async () => { asked++; return false; };
    await panel.action("disable", {}); assert.equal(asked, 1); assert.equal(runs.length, 0); assert.deepEqual(flag, declaration);
    DialogV2.confirm = async () => { asked++; return true; };
    await panel.action("disable", {}); assert.equal(asked, 2); assert.equal(flag, undefined);
  } finally { DialogV2.confirm = confirm; variableService.run = run; game.macros = previous; }
});
test("the window strings exist in every language and the old argument legend is gone", async () => {
  for (const lang of ["fr", "en", "de", "es", "it"]) {
    const locale = JSON.parse(await readFile(new URL(`../lang/${lang}.json`, import.meta.url), "utf8"));
    for (const key of ["values", "arguments", "online", "offline", "writable", "readOnly", "up", "down", "remove", "openDocument"]) assert(locale[`JDRNINJA.variables.${key}`], `${lang} ${key}`);
    assert(!("JDRNINJA.variables.argument" in locale), lang);
  }
});
