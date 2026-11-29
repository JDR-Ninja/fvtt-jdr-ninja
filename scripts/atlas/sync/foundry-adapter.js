// The real adapter of the sync engine: the only file of the engine that touches Foundry (see adapter.js for its shape).
// Not exercised by the Node tests beyond a fake-global smoke test: lot C1 checks it in a throwaway Foundry.

import { MODULE_ID, SETTINGS as ROOT_SETTINGS, DEFAULT_ORIGIN } from "../../constants.js";
import { isSyncableActor } from "../constants.js";
import {
  FLAG_ARTICLE, FLAG_FOLDER, FLAG_SEND, FLAG_SYNC_STATE, clearArticleLink, isLinked, setArticleLink
} from "../flags.js";
import { localizedReportLabels } from "./report.js";

const HTML_FORMAT = 1; // CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML

/**
 * The names of the article types for the subfolders (plural) and the rows (singular). A string of the language
 * files wins (`JDRNINJA.sync.entryType.<Type>` and `.<Type>Plural`); these French words, the site's own, are the fallback.
 */
export const ENTRY_TYPE_LABELS = Object.freeze({
  Place: ["Lieu", "Lieux"], Character: ["Personnage", "Personnages"], Faction: ["Faction", "Factions"],
  Culture: ["Culture", "Cultures"], Species: ["Espèce", "Espèces"], Item: ["Objet", "Objets"], Event: ["Événement", "Événements"],
  Timeline: ["Chronologie", "Chronologies"], Map: ["Carte", "Cartes"], ImageGallery: ["Galerie", "Galeries"],
  Document: ["Document", "Documents"], Rule: ["Règle", "Règles"], Note: ["Note", "Notes"], Language: ["Langue", "Langues"],
  Profession: ["Profession", "Professions"], Era: ["Ère", "Ères"], Generic: ["Générique", "Divers"]
});

export function entryTypeLabel(entryType, plural = false) {
  const key = `JDRNINJA.sync.entryType.${entryType}${plural ? "Plural" : ""}`;
  const translated = globalThis.game?.i18n?.localize?.(key);
  if (translated && translated !== key) return translated;
  const pair = ENTRY_TYPE_LABELS[entryType];
  return pair ? pair[plural ? 1 : 0] : String(entryType);
}

const bag = doc => doc?.flags?.[MODULE_ID] ?? {};

function snapshot(doc) {
  return {
    id: doc.id, name: doc.name, folderId: doc.folder?.id ?? null, folderName: doc.folder?.name ?? null,
    pages: doc.pages.contents.map(page => ({ id: page.id, name: page.name, type: page.type, sort: page.sort,
      text: { format: page.text?.format, content: page.text?.content ?? "" } })),
    link: bag(doc)[FLAG_ARTICLE] ?? null, send: bag(doc)[FLAG_SEND] === true,
    ownership: doc.ownership?.default ?? 0, modifiedTime: doc._stats?.modifiedTime ?? null
  };
}

const journalFolders = () => game.folders.filter(folder => folder.type === "JournalEntry");
const atlasFolder = (folder, worldId) => bag(folder)[FLAG_FOLDER]?.atlasWorldId === worldId;

/** A text page the converter reads: HTML. Other text formats are « pages that are not text » for it and are left alone. */
const isHtmlTextPage = page => page.type === "text" && (page.text?.format === undefined || page.text.format === HTML_FORMAT);

/** The package's text in chunks. The browser undoes the gzip by itself (the object is served with its encoding). */
async function* fetchPackage(url, { signal } = {}) {
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal });
  if (!response.ok || !response.body) throw new Error(`package ${response.status}`);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
    const rest = decoder.decode();
    if (rest) yield rest;
  } finally { reader.releaseLock(); }
}

/** Foundry's own clipboard helper (it falls back where the browser API is missing, as on a plain-http address), then a last fallback. */
async function copyText(text) {
  try {
    if (typeof game.clipboard?.copyPlainText === "function") { await game.clipboard.copyPlainText(text); return true; }
  } catch { /* try the fallback */ }
  try {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.append(area); area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch { return false; }
}

/**
 * @param {object} [options]
 * @param {(summary) => void} [options.notifyJobEnded]  shows the end-of-import notification (the window passes one with its « Ouvrir » button)
 * @param {() => boolean} [options.windowOpen]          true while the sync window is open (no notification then)
 */
export function createFoundryAdapter({ notifyJobEnded, windowOpen } = {}) {
  const rootOf = worldId => journalFolders().find(folder => bag(folder)[FLAG_FOLDER]?.role === "root" && atlasFolder(folder, worldId)) ?? null;
  const inFlight = new Map();
  const once = (key, make) => { if (!inFlight.has(key)) inFlight.set(key, make().finally(() => inFlight.delete(key))); return inFlight.get(key); };
  // `JDRNINJA.sync.folderName` (« Atlas : {name} »); the same shape when there is no `game` (Node tests).
  const rootName = name => {
    const key = "JDRNINJA.sync.folderName";
    const text = globalThis.game?.i18n?.format?.(key, { name });
    return text && text !== key ? text : `Atlas : ${name}`;
  };

  async function ensureRoot(worldId, title) {
    return once(`root:${worldId}`, async () => {
      const existing = rootOf(worldId);
      if (existing) return existing.id;
      const folder = await Folder.create({ name: rootName(title || worldId), type: "JournalEntry",
        flags: { [MODULE_ID]: { [FLAG_FOLDER]: { atlasWorldId: worldId, role: "root" } } } });
      return folder.id;
    });
  }

  async function ensureType(worldId, entryType) {
    return once(`type:${worldId}:${entryType}`, async () => {
      const existing = journalFolders().find(folder => atlasFolder(folder, worldId) && bag(folder)[FLAG_FOLDER]?.role === "type" && bag(folder)[FLAG_FOLDER]?.entryType === entryType);
      if (existing) return existing.id;
      const rootId = await ensureRoot(worldId, worldId);
      const folder = await Folder.create({ name: entryTypeLabel(entryType, true), type: "JournalEntry", folder: rootId,
        flags: { [MODULE_ID]: { [FLAG_FOLDER]: { atlasWorldId: worldId, role: "type", entryType } } } });
      return folder.id;
    });
  }

  const page = page => ({ name: page.name, type: "text", text: { format: HTML_FORMAT, content: page.text.content } });

  return {
    settings: {
      get: key => game.settings.get(MODULE_ID, key),
      set: (key, value) => game.settings.set(MODULE_ID, key, value)
    },
    syncState: {
      // A string, so a key removed from the state (a settled duplicate link) is gone for good: a flag object would be merged.
      load(worldId) {
        const root = rootOf(worldId);
        try { return root ? JSON.parse(bag(root)[FLAG_SYNC_STATE] ?? "null") : null; } catch { return null; }
      },
      async save(worldId, state) {
        const root = rootOf(worldId);
        if (!root) return false;
        await root.setFlag(MODULE_ID, FLAG_SYNC_STATE, JSON.stringify(state));
        return true;
      }
    },
    folders: {
      list: worldId => journalFolders().filter(folder => atlasFolder(folder, worldId)).map(folder => ({
        id: folder.id, role: bag(folder)[FLAG_FOLDER].role, entryType: bag(folder)[FLAG_FOLDER].entryType ?? null })),
      rootName, ensureRoot, ensureType
    },
    journals: {
      list: () => game.journal.contents.map(snapshot),
      get: id => snapshot(game.journal.get(id)),
      async createMany(dataList) {
        const docs = await JournalEntry.createDocuments(dataList.map(data => ({
          _id: data.id, name: data.name, folder: data.folderId ?? null, pages: data.pages.map(page),
          ownership: { default: data.ownership }, flags: { [MODULE_ID]: { [FLAG_ARTICLE]: data.link } }
        })), { keepId: true });
        return docs.map(snapshot);
      },
      async writeArticle(id, { name, pages }) {
        const doc = game.journal.get(id), next = page(pages[0]);
        const current = doc.pages.contents.filter(isHtmlTextPage);
        if (current.length) {
          await doc.updateEmbeddedDocuments("JournalEntryPage", [{ _id: current[0].id, name: next.name, "text.format": HTML_FORMAT, "text.content": next.text.content }]);
          if (current.length > 1) await doc.deleteEmbeddedDocuments("JournalEntryPage", current.slice(1).map(p => p.id));
        } else await doc.createEmbeddedDocuments("JournalEntryPage", [next]);
        if (doc.name !== name) await doc.update({ name });
      },
      async setLink(id, link) {
        const doc = game.journal.get(id);
        if (link === null) { if (bag(doc)[FLAG_ARTICLE]) await clearArticleLink(doc); }
        else await setArticleLink(doc, link);
      },
      async setSend(id, value) {
        const doc = game.journal.get(id);
        if (value) await doc.setFlag(MODULE_ID, FLAG_SEND, true);
        else if (bag(doc)[FLAG_SEND] !== undefined) {
          const { ForcedDeletion } = foundry.data.operators;
          await doc.update({ flags: { [MODULE_ID]: { [FLAG_SEND]: new ForcedDeletion() } } });
        }
      },
      setOwnership: updates => JournalEntry.updateDocuments(updates.map(u => ({ _id: u.id, "ownership.default": u.ownership }))),
      delete: id => game.journal.get(id)?.delete()
    },
    fetchPackage,
    clipboard: { copy: copyText },
    reportLabels: () => localizedReportLabels(key => game.i18n.localize(key)),
    notify: {
      jobEnded(summary) {
        if (notifyJobEnded) return notifyJobEnded(summary);
        const key = summary.state === "done" ? "JDRNINJA.sync.job.done" : "JDRNINJA.sync.job.stopped";
        ui.notifications.info(game.i18n.format(key, { name: summary.worldName, count: summary.count, done: summary.done, total: summary.total }), { permanent: true });
        return undefined;
      }
    },
    windowOpen,
    environment: () => ({
      moduleVersion: game.modules.get(MODULE_ID)?.version, foundryVersion: game.version, systemId: game.system?.id,
      systemVersion: game.system?.version, origin: game.settings.get(MODULE_ID, ROOT_SETTINGS.accountOrigin) || DEFAULT_ORIGIN
    }),
    account: () => ({ connected: Boolean(String(game.settings.get(MODULE_ID, ROOT_SETTINGS.accountToken) ?? "").trim()),
      atlasEnabled: game.settings.get(MODULE_ID, ROOT_SETTINGS.atlasEnabled) === true }),
    characterCounts: () => {
      const actors = game.actors.filter(actor => isSyncableActor(actor));
      return { total: actors.length, linked: actors.filter(isLinked).length };
    }
  };
}
