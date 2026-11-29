import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import Handlebars from "handlebars";
import { sha256Hex, sha256HexSync, hashText } from "../scripts/util/hash.js";
import { guid, uuid7, randomHex, randomBytes } from "../scripts/util/ids.js";
import { PairingFlow, PAIRING_TEMPLATE, defaultDeviceName } from "../scripts/ui/pairing.js";
import { bindMenus, closeMenus, menuContext, MENU_TEMPLATE } from "../scripts/ui/menu.js";

const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
const reference = data => createHash("sha256").update(data).digest("hex");
/** A page served over plain http on a LAN address: random bytes, but no Web Crypto digest, no randomUUID. */
const plainHttpCrypto = { getRandomValues: array => webcrypto.getRandomValues(array) };
const withCrypto = async (value, callback) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value, configurable: true, writable: true });
  try { return await callback(); } finally { Object.defineProperty(globalThis, "crypto", saved); }
};

// ── hashes and ids, on a page without crypto.subtle ─────────────────────────

test("SHA-256 in plain JavaScript gives the digest of Web Crypto, at every padding boundary and for any text", async () => {
  const samples = ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(65), "é".repeat(100),
    "Éowyn « l'intrépide » \u{1F409}", "x".repeat(10000)];
  for (const sample of samples) {
    assert.equal(sha256HexSync(new TextEncoder().encode(sample)), reference(sample), sample.slice(0, 12));
    assert.equal(await sha256Hex(sample, plainHttpCrypto), reference(sample), "without crypto.subtle");
    assert.equal(await sha256Hex(sample, webcrypto), reference(sample), "with crypto.subtle");
  }
  const bytes = webcrypto.getRandomValues(new Uint8Array(5000));
  assert.equal(await sha256Hex(bytes.buffer, plainHttpCrypto), reference(bytes));
  assert.equal(await sha256Hex(bytes, null), reference(bytes));
  // A context that exposes `subtle` but refuses to digest falls back to the same answer.
  const refusing = { subtle: { digest: async () => { throw new TypeError("not allowed"); } } };
  assert.equal(await sha256Hex("abc", refusing), reference("abc"));
});

test("the non-cryptographic text hash is stable, 128 bits wide and sensitive to every character", () => {
  assert.equal(hashText("Atlas"), hashText("Atlas"));
  assert.match(hashText("Atlas"), /^[0-9a-f]{32}$/);
  assert.notEqual(hashText("Atlas"), hashText("atlas"));
  assert.notEqual(hashText("ab"), hashText("ba"));
});

test("ids are built from getRandomValues alone: no randomUUID, and a page without any Web Crypto still gets one", () => {
  assert.equal(plainHttpCrypto.randomUUID, undefined);
  for (const make of [guid, uuid7]) {
    const id = make(plainHttpCrypto);
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, make.name);
    assert.notEqual(id, make(plainHttpCrypto));
    assert.match(make(null), /^[0-9a-f]{8}-/, `${make.name} without any crypto`);
  }
  assert.match(guid(plainHttpCrypto), /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
  assert.match(uuid7(plainHttpCrypto, 1700000000000), /^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  // A version 7 id sorts by its millisecond.
  assert(uuid7(plainHttpCrypto, 1700000000000) < uuid7(plainHttpCrypto, 1700000000001));
  assert.throws(() => uuid7(plainHttpCrypto, -1), RangeError);
  assert.equal(randomHex(8, plainHttpCrypto).length, 16);
  assert.equal(randomBytes(4, null).length, 4);
});

test("the portrait hash and the creature's actor id are the same on a page without crypto.subtle", async () => {
  const image = Buffer.from("not really a png, but bytes all the same");
  await withCrypto(plainHttpCrypto, async () => {
    const { buildPortrait } = await import("../scripts/atlas/converter.js");
    const { actorId } = await import("../scripts/creatures/import.js");
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(image);
    try {
      const portrait = await buildPortrait({ img: "worlds/w/portrait.png", name: "Aldric" });
      assert.deepEqual([portrait?.hash, portrait?.mime], [reference(image), "image/png"]);
    } finally { globalThis.fetch = previousFetch; }
    assert.equal(await actorId("result-1"), reference("result-1").slice(0, 16));
    assert.equal(await actorId("result-1", webcrypto), reference("result-1").slice(0, 16));
    assert.equal(await actorId("result-1", plainHttpCrypto), reference("result-1").slice(0, 16));
  });
});

test("no module file reads crypto.subtle, randomUUID or the clipboard API, except the guarded Stream Deck proof and the hash fast path", async () => {
  async function walk(dir) {
    return (await Promise.all((await readdir(dir, { withFileTypes: true })).map(async entry => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "generated" ? [] : walk(path);
      return entry.name.endsWith(".js") ? [path] : [];
    }))).flat();
  }
  const allowed = new Map([["util/hash.js", /crypto\??\.subtle/], ["stream-deck/protocol.js", /crypto\.subtle/], ["stream-deck/bridge.js", /crypto\?\.subtle/]]);
  const root = new URL("../scripts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  for (const file of await walk(root)) {
    const name = file.slice(root.length + 1).replaceAll("\\", "/"), source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /randomUUID|navigator\.clipboard/, name);
    const subtle = source.split("\n").filter(line => /\.subtle/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line));
    if (!subtle.length) continue;
    assert(allowed.has(name), `${name} reads crypto.subtle`);
    for (const line of subtle) assert.match(line, allowed.get(name), `${name}: ${line}`);
  }
});

// ── the shared pairing component ────────────────────────────────────────────

const installGame = () => {
  globalThis.game = { i18n: { localize: key => copy[key] ?? key }, world: { title: "Althar" }, user: { name: "Miguel" } };
};
const challenge = { userCode: "KTRW-4829", verificationUrl: "https://www.jdr.ninja/vtt-overlay/lier?code=KTRW-4829" };

test("the pairing component shows the code while the site waits, and settles with the credential saved by the connection", async () => {
  installGame();
  const seen = [];
  const connections = { pairAccount: async options => { await options.onChallenge(challenge); return { ok: true, label: "Miguel", allowed: true }; } };
  const flow = new PairingFlow({ connections, onChange: () => seen.push([flow.active, flow.challenge?.userCode ?? null]) });
  assert.deepEqual(flow.context(), { active: false, challenge: null, error: "", instruction: copy["JDRNINJA.pairing.instruction"], grants: false });
  const result = await flow.start({ origin: "https://www.jdr.ninja", deviceName: "Table" });
  assert.equal(result.ok, true);
  assert.deepEqual(seen, [[true, null], [true, "KTRW-4829"], [false, null]]);
  assert.deepEqual([flow.active, flow.challenge, flow.error], [false, null, ""]);
  // Each window brings its own sentence, and the one that lists what an approval grants.
  assert.deepEqual([flow.context({ instruction: "sync.connect.instruction", grants: true }).instruction, flow.context({ grants: true }).grants],
    [copy["JDRNINJA.sync.connect.instruction"], true]);
});

test("a failed pairing keeps its sentence, a cancelled one none, a second start is refused while one runs, and closing cancels", async () => {
  installGame();
  const failing = new PairingFlow({ connections: { pairAccount: async () => ({ ok: false, reason: "denied" }) } });
  assert.equal((await failing.start({ origin: "https://www.jdr.ninja" })).reason, "denied");
  assert.equal(failing.error, copy["JDRNINJA.error.denied"]);
  const outdated = new PairingFlow({ connections: { pairAccount: async () => ({ ok: false, reason: "moduleOutdated" }) } });
  await outdated.start({});
  assert.equal(outdated.error, copy["JDRNINJA.status.moduleOutdated"]);
  const throwing = new PairingFlow({ connections: { pairAccount: async () => { throw new Error("disk"); } } });
  await throwing.start({});
  assert.equal(throwing.error, copy["JDRNINJA.error.saveFailed"]);

  let release;
  const waiting = new PairingFlow({ connections: { pairAccount: options => new Promise(resolve => {
    release = () => resolve({ ok: false, reason: "cancelled" });
    options.signal.addEventListener("abort", release, { once: true });
  }) } });
  const running = waiting.start({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(waiting.active, true);
  assert.equal((await waiting.start({})).reason, "busy");
  waiting.cancel();
  assert.equal((await running).reason, "cancelled");
  assert.deepEqual([waiting.active, waiting.error], [false, ""]);
});

test("run() leaves the controller to the window: it forwards the challenge and clears it at the end", async () => {
  installGame();
  const controller = new AbortController();
  const changes = [];
  const flow = new PairingFlow({ connections: { pairAccount: async options => {
    assert.equal(options.signal, controller.signal);
    await options.onChallenge(challenge);
    assert.equal(flow.challenge, challenge);
    controller.abort();
    await options.onChallenge({ userCode: "LATE", verificationUrl: challenge.verificationUrl });
    return { ok: false, reason: "cancelled" };
  } }, onChange: () => changes.push(flow.challenge?.userCode ?? null) });
  assert.equal((await flow.run({ origin: "https://www.jdr.ninja", signal: controller.signal })).reason, "cancelled");
  assert.deepEqual([flow.challenge, flow.active, changes], [null, false, ["KTRW-4829"]], "an aborted operation shows nothing late");
  assert.equal(defaultDeviceName(), "Althar / Miguel");
  game.world.title = ""; game.user.name = "x".repeat(200);
  assert.equal(defaultDeviceName().length, 100);
});

test("the pairing partial renders the failure, then the code, the link and the waiting line, in every language, escaped", async () => {
  const source = await readFile(new URL("../templates/pairing.hbs", import.meta.url), "utf8");
  for (const locale of ["fr", "en", "es", "de", "it"]) {
    const strings = JSON.parse(await readFile(new URL(`../lang/${locale}.json`, import.meta.url), "utf8"));
    const renderer = Handlebars.create();
    renderer.registerHelper("localize", key => strings[key] ?? key);
    const render = renderer.compile(source);
    const idle = render({ pairing: { active: false, challenge: null, error: "", instruction: "x", grants: false } });
    assert(idle.includes('data-pairing="idle"') && !idle.includes("jn-pairing-code"), locale);
    const code = render({ pairing: { active: true, error: "", instruction: "Instruction <b>", grants: true, challenge } });
    assert(code.includes('data-pairing="code"') && code.includes('<strong class="jn-pairing-code">KTRW-4829</strong>'), locale);
    assert(code.includes(`href="${Handlebars.escapeExpression(challenge.verificationUrl)}" target="_blank" rel="noopener noreferrer"`), locale);
    assert(code.includes(Handlebars.escapeExpression(strings["JDRNINJA.pairing.waiting"])) && code.includes("Instruction &lt;b&gt;"), locale);
    assert(code.includes(Handlebars.escapeExpression(strings["JDRNINJA.sync.connect.grants"])), locale);
    assert(!code.includes("JDRNINJA."), `${locale}: unresolved key`);
    const failed = render({ pairing: { active: false, challenge: null, error: "Refused <i>", instruction: "x" } });
    assert(failed.includes('role="alert"') && failed.includes("Refused &lt;i&gt;"), locale);
  }
  assert.equal(PAIRING_TEMPLATE, "modules/jdr-ninja/templates/pairing.hbs");
});

// ── the « ⋮ » menu ──────────────────────────────────────────────────────────

/** The few DOM members the menu reads: a wrapper, its toggle, its list and two entries, with closest() and focus(). */
function fakeMenu() {
  const focused = [], listeners = new Map(), documentListeners = new Map();
  const attributes = new Map();
  const wrap = { querySelector: selector => selector === ".jn-menu" ? menu : selector === "[data-jn-menu-toggle]" ? toggle : null };
  const toggle = { focus: () => focused.push("toggle"), setAttribute: (name, value) => attributes.set(name, value),
    closest: selector => selector === "[data-jn-menu-toggle]" ? toggle : selector === "[data-jn-menu]" ? wrap : null };
  const item = name => { const node = { name, focus: () => focused.push(name),
    closest: selector => selector === '[role="menuitem"]' ? node : selector === ".jn-menu" ? menu : selector === "[data-jn-menu]" ? wrap : null }; return node; };
  const first = item("first"), second = item("second");
  const menu = { hidden: true, parentElement: wrap,
    querySelector: () => first, querySelectorAll: () => [first, second] };
  const root = { addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type),
    querySelectorAll: () => menu.hidden ? [] : [menu], querySelector: () => menu.hidden ? null : menu };
  const doc = { addEventListener: (type, fn) => documentListeners.set(type, fn), removeEventListener: type => documentListeners.delete(type) };
  return { wrap, toggle, first, second, menu, root, doc, focused, attributes, listeners, documentListeners };
}

test("the menu opens on its button, focuses its first entry, moves with the arrows and closes on Escape, a choice or an outside press", () => {
  const m = fakeMenu();
  const stop = bindMenus(m.root, { document: m.doc });
  m.listeners.get("click")({ target: m.toggle });
  assert.deepEqual([m.menu.hidden, m.attributes.get("aria-expanded"), m.focused], [false, "true", ["first"]]);
  const key = (name, target, extra = {}) => { let prevented = false; m.listeners.get("keydown")({ key: name, target, preventDefault: () => { prevented = true; }, stopPropagation() {}, ...extra }); return prevented; };
  assert.equal(key("ArrowDown", m.first), true);
  assert.equal(key("ArrowDown", m.second), true);
  assert.equal(key("ArrowUp", m.first), true);
  assert.equal(key("End", m.first), true);
  assert.equal(key("Home", m.second), true);
  assert.deepEqual(m.focused, ["first", "second", "first", "second", "second", "first"], "the arrows wrap, Home and End jump");
  assert.equal(key("a", m.first), false);
  key("Escape", m.first);
  assert.deepEqual([m.menu.hidden, m.attributes.get("aria-expanded"), m.focused.at(-1)], [true, "false", "toggle"], "Escape gives the focus back to the button");
  // The button toggles; a choice closes; a press elsewhere closes; a press inside does not.
  m.listeners.get("click")({ target: m.toggle }); assert.equal(m.menu.hidden, false);
  m.listeners.get("click")({ target: m.toggle }); assert.equal(m.menu.hidden, true);
  m.listeners.get("click")({ target: m.toggle });
  m.listeners.get("click")({ target: m.second }); assert.equal(m.menu.hidden, true, "a choice closes the menu");
  m.listeners.get("click")({ target: m.toggle });
  m.documentListeners.get("pointerdown")({ target: { closest: () => m.wrap } }); assert.equal(m.menu.hidden, false);
  m.documentListeners.get("pointerdown")({ target: { closest: () => null } }); assert.equal(m.menu.hidden, true);
  closeMenus(m.root);
  stop();
  assert.deepEqual([m.listeners.size, m.documentListeners.size], [0, 0], "nothing is left behind");
});

test("the menu partial renders its entries as data-action buttons, a destructive one quiet, and a label for assistive technology", async () => {
  const source = await readFile(new URL("../templates/menu.hbs", import.meta.url), "utf8");
  installGame();
  const renderer = Handlebars.create();
  const render = renderer.compile(source);
  const menu = menuContext([{ action: "openJournal", label: "Ouvrir le journal", icon: "fa-book-open", id: "a<b" },
    null, { action: "unlink", label: "Retirer le lien", icon: "fa-link-slash", destructive: true }, { action: "x", label: "Off", disabled: true }]);
  assert.equal(menu.label, copy["JDRNINJA.menu.otherActions"]);
  assert.equal(menu.items.length, 3, "a falsy entry is dropped");
  const html = render({ menu });
  assert(html.includes(`aria-label="${copy["JDRNINJA.menu.otherActions"]}" data-tooltip="${copy["JDRNINJA.menu.otherActions"]}"`));
  assert(html.includes('aria-haspopup="menu" aria-expanded="false"') && html.includes('<ul class="jn-menu" role="menu" hidden>'));
  assert(html.includes('class="jn-menu-item" data-action="openJournal" data-id="a&lt;b"'));
  assert(html.includes('class="jn-menu-item jn-quiet" data-action="unlink"'), "no red at rest");
  assert(/data-action="x" disabled>/.test(html));
  assert.equal(MENU_TEMPLATE, "modules/jdr-ninja/templates/menu.hbs");
  assert.equal(menuContext([], { label: "Plus" }).label, "Plus");
});
