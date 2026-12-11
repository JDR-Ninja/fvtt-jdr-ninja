import { MODULE_ID, LEGACY_MODULE_ID, FLAG_LINK } from "./constants.js";

/** Prefer unified metadata; old actor links remain readable even when the old module is uninstalled. */
export function getLink(actor) {
  return actor?.getFlag(MODULE_ID, FLAG_LINK) ?? actor?.flags?.[LEGACY_MODULE_ID]?.link ?? null;
}
export function isLinked(actor) { return Boolean(getLink(actor)?.atlasCharacterId); }
export function setLink(actor, atlasCharacterId) {
  // `sheetHash` is the fingerprint of the sheet at the last successful push; a new link has none (null, since a flag object merges).
  // `fullSheetRequired` is true while the site waits for a full sheet (`FULL_SHEET_REQUIRED`).
  return actor.setFlag(MODULE_ID, FLAG_LINK, { atlasCharacterId, syncedAtUtc: null, portraitHash: null, sheetHash: null, fullSheetRequired: false });
}
export function markSynced(actor, { syncedAtUtc, portraitHash, sheetHash, fullSheetRequired } = {}) {
  const next = { ...getLink(actor) };
  if (syncedAtUtc !== undefined) next.syncedAtUtc = syncedAtUtc;
  if (portraitHash !== undefined) next.portraitHash = portraitHash;
  if (sheetHash !== undefined) next.sheetHash = sheetHash;
  if (fullSheetRequired !== undefined) next.fullSheetRequired = fullSheetRequired;
  return actor.setFlag(MODULE_ID, FLAG_LINK, next);
}
export function clearLink(actor) {
  // Clear both bags so unlinking cannot reveal the legacy fallback again. V14's forced-deletion
  // operator, the form Document#unsetFlag uses; the `-=key` syntax is deprecated since 14. Not
  // unsetFlag itself: it throws for a scope whose module is not active, as the legacy one is not.
  const { ForcedDeletion } = foundry.data.operators;
  return actor.update({ flags: {
    [MODULE_ID]: { [FLAG_LINK]: new ForcedDeletion() },
    [LEGACY_MODULE_ID]: { link: new ForcedDeletion() },
  } });
}

// ── Articles: the flags of the article sync (lot M3). Journals, the folders and the sync state carry their own bag.

/** The flag of a journal linked to an Atlas article: `{ atlasEntryId, atlasWorldId, baseRowVersion, baseHash, syncedAtUtc, ... }`. */
export const FLAG_ARTICLE = "atlasArticle";
/** A journal the GM marked « Envoyer vers Atlas » (a journal stored anywhere can be sent). */
export const FLAG_SEND = "atlasSend";
/** The flag of an Atlas folder: `{ atlasWorldId, role: "root" | "type", entryType? }`, so folders are found by flag, never by name. */
export const FLAG_FOLDER = "atlasFolder";
/** The sync state of an Atlas world, kept on its root folder (the Foundry world's own data, no setting). */
export const FLAG_SYNC_STATE = "atlasSyncState";

/** The article link of a journal document, or null. */
export function getArticleLink(journal) {
  const link = journal?.getFlag?.(MODULE_ID, FLAG_ARTICLE);
  return link && typeof link === "object" && link.atlasEntryId ? link : null;
}
/** Writes the whole link (every key, nulls included, so a merge of the flag object never keeps a stale key). */
export function setArticleLink(journal, link) { return journal.setFlag(MODULE_ID, FLAG_ARTICLE, link); }
export function clearArticleLink(journal) {
  const { ForcedDeletion } = foundry.data.operators;
  return journal.update({ flags: { [MODULE_ID]: { [FLAG_ARTICLE]: new ForcedDeletion() } } });
}
