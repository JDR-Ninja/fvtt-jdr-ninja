/**
 * What the entry points do (lot M6): the sidebar rows, the context menus, the sheets' header menus and the editor's menu
 * all call these. An entry point never syncs silently: « Synchroniser avec Atlas » opens the sync window on the row, and the
 * only calls made from here are the small ones the mocks name (mark a journal to send, link it, unlink it, look a character up).
 *
 * The window is opened through a late import, never a static one: the window imports the engine and the engine's
 * adapter, and the module's `init` hook must not wait for either to register a hook.
 */

import { MODULE_ID, I18N, SETTINGS, DEFAULT_ORIGIN } from "../constants.js";
import { atlasAccess } from "./availability.js";
import { AtlasApi, atlasWorldId } from "./api.js";
import { STATUS, localizeStatus, isSyncableActor } from "./constants.js";
import { getLink, getArticleLink } from "./flags.js";
import { notify } from "./sync.js";
import { targetFromLookup, idKey } from "./row-filter.js";
import { getSyncEngine, refusalKey, SITE_STATUS } from "./sync/index.js";

const text = key => game.i18n.localize(`${I18N}.${key}`);

/** The engine the entry points call. A seam for the tests, which give a fake one; the module never changes it. */
let engineOf = () => getSyncEngine();
export function useSyncEngine(factory) { engineOf = factory ?? (() => getSyncEngine()); }

/**
 * Every entry point exists only for a GM who can sync now, while Atlas is on and an account is connected; Connections
 * and the sync window explain every other state. One check for all of them (it is the one the Actors shortcut always used).
 */
export function atlasReady() { return atlasAccess().ok && AtlasApi.hasAccount(); }

/**
 * Opens the sync window: `{ section: "todo" | "characters" | "articles" | "queue" | "options", journalId?, actorId?,
 * entryId? }`. A late import of the window's module (see the header).
 */
export async function openSyncWindow(options = {}) {
  try {
    const { AtlasSyncApp } = await import("./sync-app.js");
    return AtlasSyncApp.open(options);
  } catch (error) {
    console.error("jdr-ninja | Atlas sync window failed to open", error);
    ui.notifications.warn(localizeStatus(STATUS.UNKNOWN));
    return null;
  }
}

/** The element a directory's render hook or context menu hands over, as a DOM node (V14 gives the node; older code gave jQuery). */
export function nodeOf(value) { return value instanceof HTMLElement ? value : value?.[0] ?? null; }

function entryId(li) {
  const el = nodeOf(li);
  return el?.dataset?.entryId ?? el?.dataset?.documentId ?? null;
}
export function actorFromEntry(li) { const id = entryId(li); return id ? game.actors.get(id) : null; }
export function journalFromEntry(li) { const id = entryId(li); return id ? game.journal.get(id) : null; }

/** True when a journal is a journal of the current Atlas world's article sync (linked to an article of the chosen world). */
export function linkedArticle(journal) {
  const link = getArticleLink(journal);
  return link && link.atlasWorldId === atlasWorldId() ? link : null;
}

/** The sentence of a refusal or a failed status of the engine's small calls. */
function refusalText(result) {
  if (result?.status === SITE_STATUS.FIRST_SYNC_REQUIRED) return text("sync.refusal.firstSyncRequired");
  const key = refusalKey({ code: result?.status, status: result?.status, kind: "site" });
  return key ? game.i18n.localize(key) : localizeStatus(result?.status ?? STATUS.UNKNOWN);
}

// ── characters ───────────────────────────────────────────────────────────────────────────────

/** « Synchroniser avec Atlas » on a character: the window on « Personnages », on that character's row. Never a push. */
export const syncActor = actor => openSyncWindow({ section: "characters", actorId: actor.id });

export const isLinkedActor = actor => Boolean(getLink(actor)?.atlasCharacterId);
export const isEntryActor = actor => isSyncableActor(actor);

/**
 * « Ouvrir dans Atlas » on a linked character: one lookup of that character gives its workshop address (the public one
 * when the workshop has none), opened in a new tab. A character the site no longer finds says so.
 */
export async function openActorInAtlas(actor) {
  const id = getLink(actor)?.atlasCharacterId;
  if (!id) return;
  const result = await AtlasApi.lookup([id]);
  if (!result.ok) { notify(result); return; }
  const item = (result.body?.items ?? []).map(targetFromLookup).find(target => target && target.id === idKey(id));
  const address = item?.workshopUrl ?? item?.publicUrl;
  if (!address) { ui.notifications.warn(text("atlas.target.missing")); return; }
  window.open(address, "_blank", "noopener,noreferrer");
}

// ── journals ─────────────────────────────────────────────────────────────────────────────────

export const syncJournal = journal => openSyncWindow({ section: "todo", journalId: journal.id });

/** « Envoyer vers Atlas »: the journal is ticked as new in « À traiter ». Off until the first import is done (the engine says so). */
export async function sendJournal(journal) {
  const result = await engineOf().markToSend(journal.id);
  if (result.ok) ui.notifications.info(text("sync.notify.markedToSend"));
  else ui.notifications.warn(refusalText(result));
  return result;
}

/**
 * « Ouvrir dans Atlas » on a linked journal: the article's address on the site, `/atlas/monde/{world}/{article}`, from the
 * slugs the engine has read. When one is not known yet (the manifest was never read in this session) the window opens on
 * the journal's row instead, whose menu holds the same entry.
 */
export async function openJournalInAtlas(journal) {
  const link = linkedArticle(journal);
  if (!link) return;
  const engine = engineOf();
  const world = engine.view().header.worldSlug;
  const article = engine.articleChoices().find(choice => choice.id === link.atlasEntryId);
  if (!world || !article?.slug) { await syncJournal(journal); return; }
  const origin = (game.settings.get(MODULE_ID, SETTINGS.accountOrigin) || DEFAULT_ORIGIN).replace(/\/+$/, "");
  window.open(`${origin}/atlas/monde/${encodeURIComponent(world)}/${encodeURIComponent(article.slug)}`, "_blank", "noopener,noreferrer");
}

/** « Retirer le lien »: the journal keeps its text and is no longer synced. Reversible by linking it again. */
export async function unlinkJournal(journal) {
  const result = await engineOf().unlink(journal.id);
  if (result.ok) ui.notifications.info(text("sync.result.unlinked"));
  else ui.notifications.warn(refusalText(result));
  return result;
}

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char]));

/**
 * « Lier à un article existant »: reads the world's manifest, offers its articles by title in Foundry's dialog, links the
 * journal to the one chosen, then opens the window on that journal's row (it reads « Modifié des deux côtés »: the GM
 * picks the text to keep there).
 */
export async function linkJournalToArticle(journal) {
  const engine = engineOf();
  const loaded = await engine.loadFullManifest();
  if (!loaded.ok) { ui.notifications.warn(refusalText(loaded)); return null; }
  const taken = new Set(game.journal.contents.map(other => other.id === journal.id ? null : linkedArticle(other)?.atlasEntryId).filter(Boolean));
  const choices = engine.articleChoices().filter(choice => !taken.has(choice.id));
  if (!choices.length) { ui.notifications.info(text("sync.link.noArticle")); return null; }
  const options = choices.map(choice => `<option value="${escape(choice.id)}">${escape(choice.title)}</option>`).join("");
  const chosen = await foundry.applications.api.DialogV2.prompt({
    window: { title: text("menu.linkToArticle") },
    content: `<div class="form-group"><label>${escape(text("sync.link.article"))}</label><select name="article">${options}</select></div>`,
    ok: { label: text("atlas.dialog.linkConfirm"), callback: (_event, button) => button.form.elements.article.value },
    rejectClose: false
  });
  if (!chosen || !choices.some(choice => choice.id === chosen)) return null;
  const result = await engine.linkJournal(journal.id, chosen);
  if (!result.ok) { ui.notifications.warn(refusalText(result)); return result; }
  await openSyncWindow({ section: "todo", journalId: journal.id, entryId: chosen });
  return result;
}
