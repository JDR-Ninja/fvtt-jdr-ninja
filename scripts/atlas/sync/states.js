// The state table of the article sync, as pure functions (lot M3). A row is the plain object the window renders;
// nothing here reads Foundry or the network. The table is the lore brief's § The link and the states, with the mocks'
// extra states (« Exclu », « Non inclus », « Envoi impossible »).
//
// Row shape (every key always present):
//   id, kind: "article", entryId, journalId, title, entryType, access,
//   state, action (what is proposed now), actions (what the GM may pick), ticked, order,
//   warnings: [{ code, count? }], refusal: { code, kind } | null, reason: string | null,
//   site: { rowVersion, updatedAtUtc, lastEditedBy, slug } | null, foundry: { modifiedTime, pageCount } | null,
//   link: the flag | null, newAccess (« Nouveau dans Foundry » rows), leftList (a « Supprimé sur le site » that is « Non inclus » now)

import { ACCESS, ACTION, STATE, DEFAULT_ENTRY_TYPE } from "./constants.js";

/** The order of the list: what needs a choice first, then receive, then send, then new, then the rest. */
const ORDER = Object.freeze({
  [STATE.both]: 0, [STATE.deletedOnSite]: 0, [STATE.deletedInFoundry]: 0,
  [STATE.siteNewer]: 1, [STATE.foundryNewer]: 2,
  [STATE.newOnSite]: 3, [STATE.newInFoundry]: 3,
  [STATE.cannotSend]: 4, [STATE.upToDate]: 5, [STATE.excluded]: 6, [STATE.notIncluded]: 6
});

export const normalizeExclusions = raw => ({
  types: Array.isArray(raw?.types) ? raw.types.map(String) : [],
  articles: Array.isArray(raw?.articles) ? raw.articles.map(String) : []
});
export const isExcluded = (entryId, entryType, exclusions) =>
  exclusions.articles.includes(entryId) || (Boolean(entryType) && exclusions.types.includes(entryType));

const siteFacts = item => (item ? { rowVersion: item.rowVersion ?? null, updatedAtUtc: item.updatedAtUtc ?? null,
  lastEditedBy: item.lastEditedBy ?? null, slug: item.slug ?? null } : null);

function row(fields) {
  const state = fields.state, actions = fields.actions ?? [];
  const action = fields.action ?? null;
  return {
    id: fields.id, kind: "article", entryId: fields.entryId ?? null, journalId: fields.journalId ?? null,
    title: fields.title ?? "", entryType: fields.entryType ?? null, access: fields.access ?? null,
    state, action, actions, ticked: fields.ticked ?? (action !== null), order: ORDER[state] ?? 9,
    warnings: fields.warnings ?? [], refusal: fields.refusal ?? null, reason: fields.reason ?? null,
    site: fields.site ?? null, foundry: fields.foundry ?? null, link: fields.link ?? null,
    newAccess: fields.newAccess ?? null, leftList: fields.leftList === true
  };
}

/**
 * The row of a journal linked to an article.
 * `item` is what the site last said of the article (null when nothing changed since the cursor), `gone` is true for a
 * tombstone or an article absent from a full read. `read` is `journalToArticle` of the journal as it stands.
 */
export function linkedRow({ journal, link, item, gone, read, exclusions }) {
  const entryType = item?.entryType ?? link.entryType ?? null;
  const common = {
    id: `article:${link.atlasEntryId}`, entryId: link.atlasEntryId, journalId: journal.id, title: journal.name, entryType,
    access: item?.access ?? link.access ?? null, warnings: read.warnings, refusal: read.refusal ? { code: read.refusal.code, kind: "converter" } : null,
    site: siteFacts(item), foundry: { modifiedTime: journal.modifiedTime ?? null, pageCount: journal.pages?.length ?? 0 }, link
  };
  if (gone || (item && item.included === false)) {
    return row({ ...common, state: STATE.deletedOnSite, action: ACTION.unlink, actions: [ACTION.unlink, ACTION.deleteJournal],
      leftList: !gone, reason: gone ? "deleted" : "notIncluded" });
  }
  if (isExcluded(link.atlasEntryId, entryType, exclusions)) return row({ ...common, state: STATE.excluded, refusal: null, warnings: [] });

  const siteChanged = link.baseRowVersion == null || (item != null && item.rowVersion !== link.baseRowVersion);
  const foundryChanged = link.baseHash == null || read.fingerprint !== link.baseHash;
  if (!siteChanged && !foundryChanged) return row({ ...common, state: STATE.upToDate, refusal: null, warnings: [] });
  if (siteChanged && !foundryChanged) {
    return row({ ...common, state: STATE.siteNewer, action: ACTION.receive, actions: [ACTION.receive, ACTION.ignore], refusal: null, warnings: [] });
  }
  if (common.refusal) {
    // The journal cannot be converted: nothing is sent. The way out under the row is the site's version.
    return row({ ...common, state: STATE.cannotSend, action: null, actions: [ACTION.keepSite], ticked: false, reason: common.refusal.code });
  }
  if (!siteChanged) {
    return row({ ...common, state: STATE.foundryNewer, action: ACTION.send, actions: [ACTION.send, ACTION.ignore] });
  }
  return row({ ...common, state: STATE.both, action: ACTION.choose, actions: [ACTION.keepSite, ACTION.keepFoundry], ticked: true,
    reason: "bothChanged" });
}

/** The row of an article that has no journal. `known` is true when the module linked a journal to it before (the GM deleted it). */
export function siteOnlyRow({ item, known, exclusions }) {
  const common = { id: `article:${item.id}`, entryId: item.id, title: item.title, entryType: item.entryType, access: item.access, site: siteFacts(item) };
  if (isExcluded(item.id, item.entryType, exclusions)) return row({ ...common, state: STATE.excluded });
  if (item.included === false) return row({ ...common, state: STATE.notIncluded });
  if (known) {
    return row({ ...common, state: STATE.deletedInFoundry, action: ACTION.choose, actions: [ACTION.receiveAgain, ACTION.exclude], ticked: true });
  }
  return row({ ...common, state: STATE.newOnSite, action: ACTION.receive, actions: [ACTION.receive, ACTION.ignore] });
}

/** The row of a journal not linked to an article that the GM may send (in an Atlas folder, or marked). Null before the first import is done. */
export function foundryOnlyRow({ journal, read, entryType, newAccess, firstImportDone }) {
  if (!firstImportDone) return null;
  const common = { id: `journal:${journal.id}`, journalId: journal.id, title: journal.name, entryType: entryType || DEFAULT_ENTRY_TYPE,
    foundry: { modifiedTime: journal.modifiedTime ?? null, pageCount: journal.pages?.length ?? 0 }, warnings: read.warnings, newAccess: newAccess ?? ACCESS.draft };
  if (read.refusal) {
    return row({ ...common, state: STATE.cannotSend, action: null, actions: [], ticked: false,
      refusal: { code: read.refusal.code, kind: "converter" }, reason: read.refusal.code });
  }
  // A journal whose pages will be merged is not ticked: the GM accepts the merge by ticking it.
  const merged = read.warnings.some(w => w.code === "pagesMerged");
  return row({ ...common, state: STATE.newInFoundry, action: merged ? ACTION.ignore : ACTION.send, actions: [ACTION.send, ACTION.ignore],
    ticked: !merged });
}

/** True for a row that waits for the GM in « À traiter ». */
export const needsAction = r => ![STATE.upToDate, STATE.excluded, STATE.notIncluded].includes(r.state);

/** The footer's counts over the ticked rows: `{ receive, send, choose }`. */
export function summarize(rows) {
  const out = { receive: 0, send: 0, choose: 0 };
  for (const r of rows) {
    if (!r.ticked) continue;
    if (r.action === ACTION.receive || r.action === ACTION.keepSite || r.action === ACTION.receiveAgain) out.receive++;
    else if (r.action === ACTION.send || r.action === ACTION.keepFoundry) out.send++;
    else if (r.action === ACTION.choose) out.choose++;
  }
  return out;
}

/** The counts of rows by state, for the report. */
export function countByState(rows) {
  const counts = {};
  for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
  return counts;
}
