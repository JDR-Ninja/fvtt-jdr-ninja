// The real Foundry adapter of the sync engine against fake Foundry globals: a smoke test of what Node can check; the
// rest is for the native acceptance (lot C1). Plain Node.
//   node --test tests/article-sync-adapter.test.mjs

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

class ForcedDeletion {}
let folders, journals, created, idCounter;

function makeDoc(collection, data) {
  const doc = {
    id: data._id ?? `id${++idCounter}`, name: data.name, type: data.type, folder: data.folder ? folders.find(f => f.id === data.folder) ?? { id: data.folder } : null,
    flags: structuredClone(data.flags ?? {}), ownership: { default: data.ownership?.default ?? 0 }, _stats: { modifiedTime: 5 },
    pages: { contents: (data.pages ?? []).map((p, i) => ({ id: `${data._id ?? "x"}-p${i}`, name: p.name, type: p.type, sort: 100 * (i + 1), text: { ...p.text } })) },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = value; },
    async update(change) {
      if (change.name) this.name = change.name;
      for (const [scope, keys] of Object.entries(change.flags ?? {})) for (const [k, v] of Object.entries(keys)) { if (v instanceof ForcedDeletion) delete this.flags[scope]?.[k]; else (this.flags[scope] ??= {})[k] = v; }
    },
    async updateEmbeddedDocuments(_t, updates) { for (const u of updates) { const page = this.pages.contents.find(p => p.id === u._id); page.name = u.name; page.text.content = u["text.content"]; page.text.format = u["text.format"]; } },
    async deleteEmbeddedDocuments(_t, ids) { this.pages.contents = this.pages.contents.filter(p => !ids.includes(p.id)); },
    async createEmbeddedDocuments(_t, list) { this.pages.contents.push(...list.map((p, i) => ({ id: `n${i}`, ...p }))); },
    async delete() { journals.splice(journals.indexOf(this), 1); }
  };
  return doc;
}

beforeEach(() => {
  folders = []; journals = []; created = []; idCounter = 0;
  const values = new Map([["accountOrigin", "https://www.jdr.ninja"], ["accountToken", "tok"], ["atlasEnabled", true]]);
  globalThis.foundry = { data: { operators: { ForcedDeletion } } };
  globalThis.game = {
    folders: { filter: fn => folders.filter(fn) }, journal: { contents: journals, get: id => journals.find(j => j.id === id) },
    settings: { get: (_m, key) => values.get(key), set: async (_m, key, v) => { values.set(key, v); } },
    modules: { get: () => ({ version: "0.7.0" }) }, version: "14.371", system: { id: "dnd5e", version: "6.0.6" },
    actors: { filter: () => [] }, clipboard: { copyPlainText: async text => { created.push(text); } },
    i18n: { localize: key => key, format: key => key }
  };
  globalThis.Folder = { create: async data => { const f = { id: `f${folders.length + 1}`, name: data.name, type: data.type, folder: data.folder ? { id: data.folder } : null, flags: structuredClone(data.flags), getFlag() {}, async setFlag(s, k, v) { (this.flags[s] ??= {})[k] = v; } }; folders.push(f); return f; } };
  globalThis.JournalEntry = {
    createDocuments: async (list, opts) => { assert.equal(opts.keepId, true); return list.map(d => { const doc = makeDoc(journals, d); journals.push(doc); return doc; }); },
    updateDocuments: async updates => { for (const u of updates) journals.find(j => j.id === u._id).ownership.default = u["ownership.default"]; }
  };
});

const { createFoundryAdapter, entryTypeLabel } = await import("../scripts/atlas/sync/foundry-adapter.js");

test("one root folder and one subfolder per type are made, found by flag, even when asked together", async () => {
  const adapter = createFoundryAdapter();
  const ids = await Promise.all([adapter.folders.ensureType("w", "Place"), adapter.folders.ensureType("w", "Place"), adapter.folders.ensureType("w", "Faction")]);
  assert.equal(ids[0], ids[1]);
  assert.equal(folders.length, 3, "a root and two type folders");
  assert.deepEqual(adapter.folders.list("w").map(f => [f.role, f.entryType]), [["root", null], ["type", "Place"], ["type", "Faction"]]);
  assert.equal(folders.find(f => f.flags["jdr-ninja"].atlasFolder.entryType === "Place").name, "Lieux");
  assert.equal(adapter.folders.list("other").length, 0);
  assert.equal(adapter.folders.rootName("Althar"), "Atlas : Althar");
  assert.equal(entryTypeLabel("Place"), "Lieu");
  assert.equal(entryTypeLabel("Unknown"), "Unknown");
});

test("the sync state is kept on the root folder as a string, so a removed key is gone for good", async () => {
  const adapter = createFoundryAdapter();
  assert.equal(await adapter.syncState.save("w", { a: 1 }), false, "no root yet: nothing saved");
  await adapter.folders.ensureRoot("w", "Althar");
  await adapter.syncState.save("w", { pendingLinks: { x: "j" }, cursor: "c" });
  await adapter.syncState.save("w", { cursor: "d" });
  assert.deepEqual(adapter.syncState.load("w"), { cursor: "d" });
  assert.equal(adapter.syncState.load("nope"), null);
});

test("journals are created with their ids kept, their flag and ownership, and snapshots carry what the engine reads", async () => {
  const adapter = createFoundryAdapter();
  const [snap] = await adapter.journals.createMany([{ id: "AbCdEf0123456789", name: "Cité", folderId: null, ownership: 2,
    link: { atlasEntryId: "e1", atlasWorldId: "w" }, pages: [{ name: "Cité", type: "text", text: { format: 1, content: "<p>x</p>" } }] }]);
  assert.equal(snap.id, "AbCdEf0123456789");
  assert.equal(snap.ownership, 2);
  assert.equal(snap.link.atlasEntryId, "e1");
  assert.deepEqual(snap.pages[0].text, { format: 1, content: "<p>x</p>" });
  assert.equal(adapter.journals.list().length, 1);
  await adapter.journals.setOwnership([{ id: snap.id, ownership: 0 }]);
  assert.equal(adapter.journals.get(snap.id).ownership, 0);
});

test("writing an article keeps one HTML text page, leaves the other pages alone, and removing a link clears the flag", async () => {
  const adapter = createFoundryAdapter();
  const [snap] = await adapter.journals.createMany([{ id: "AbCdEf0123456789", name: "Old", ownership: 0, link: { atlasEntryId: "e1", atlasWorldId: "w" },
    pages: [{ name: "One", type: "text", text: { format: 1, content: "<p>1</p>" } }] }]);
  const doc = journals[0];
  doc.pages.contents.push({ id: "p2", name: "Two", type: "text", sort: 200, text: { format: 1, content: "<p>2</p>" } },
    { id: "p3", name: "Image", type: "image", sort: 300, text: {} }, { id: "p4", name: "Md", type: "text", sort: 400, text: { format: 2, content: "# md" } });
  await adapter.journals.writeArticle(snap.id, { name: "New", pages: [{ name: "New", type: "text", text: { format: 1, content: "<p>merged</p>" } }] });
  assert.deepEqual(doc.pages.contents.map(p => p.id), [`${snap.id}-p0`, "p3", "p4"]);
  assert.equal(doc.pages.contents[0].text.content, "<p>merged</p>");
  assert.equal(doc.name, "New");
  await adapter.journals.setLink(snap.id, null);
  assert.equal(adapter.journals.get(snap.id).link, null);
  await adapter.journals.setSend(snap.id, true);
  assert.equal(adapter.journals.get(snap.id).send, true);
  await adapter.journals.setSend(snap.id, false);
  assert.equal(adapter.journals.get(snap.id).send, false);
  await adapter.journals.delete(snap.id);
  assert.equal(journals.length, 0);
});

test("the report is copied through Foundry's own helper, never the browser's clipboard API", async () => {
  const adapter = createFoundryAdapter();
  assert.equal(await adapter.clipboard.copy("rapport"), true);
  assert.deepEqual(created, ["rapport"]);
});

test("the package is read from the network in chunks, without credentials", async () => {
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push({ url, options });
    const parts = ["{\"a\":1}\n{\"b\"", ":2}\n"].map(t => new TextEncoder().encode(t));
    return { ok: true, body: { getReader: () => { let i = 0; return { read: async () => (i < parts.length ? { done: false, value: parts[i++] } : { done: true }), releaseLock() {} }; } } };
  };
  const adapter = createFoundryAdapter();
  let text = "";
  for await (const chunk of adapter.fetchPackage("https://storage.example/p", {})) text += chunk;
  assert.equal(text, "{\"a\":1}\n{\"b\":2}\n");
  assert.equal(seen[0].options.credentials, "omit");
});

test("the environment and the account facts the report needs come from Foundry and the settings", () => {
  const adapter = createFoundryAdapter();
  assert.deepEqual(adapter.environment(), { moduleVersion: "0.7.0", foundryVersion: "14.371", systemId: "dnd5e", systemVersion: "6.0.6", origin: "https://www.jdr.ninja" });
  assert.deepEqual(adapter.account(), { connected: true, atlasEnabled: true });
});
