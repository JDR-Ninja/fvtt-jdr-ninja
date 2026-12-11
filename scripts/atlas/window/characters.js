// The « Personnages » section: the rows of the player characters, their pill and their actions, as plain data.
// The behaviour of today's window is kept (the three filters, the warnings under a row, characters only go up); what is
// new is `managedBy`: a character managed on the site reads « Géré sur le site » and is never sent.

import { STATE, ACTION } from "../sync/constants.js";
import { managedByOf, isManagedOnSite } from "../sync/characters.js";
import { SCOPE, FOLDER, TARGET_WARNING, filtersActive, folderOptions, sharedLinks, describeRow, rowVisible } from "../row-filter.js";
import { isSyncableActor } from "../constants.js";
import { getLink } from "../flags.js";
import { noticeOf } from "../full-sheet/remarks.js";
import { PILL_ICONS } from "../../ui/states.js";
import { pillOf, statePill, tr, trf, momentText } from "./text.js";

export { managedByOf, isManagedOnSite };

/** The localized sentence of one link warning. */
export function warningSentence(warning) {
  if (warning.code === TARGET_WARNING.MISSING) return tr("atlas.target.missing");
  if (warning.code === TARGET_WARNING.OTHER_CAMPAIGN) return trf("atlas.target.otherCampaign", { campaign: warning.campaign });
  return trf("atlas.target.shared", { names: warning.names.join(", ") });
}

/**
 * The state of a character row: managed on the site, linked to another campaign, sheet changed since the last send (the
 * watch of `sheet-watch.js` says so), synced (with a date), linked and never synced, or not linked.
 */
export function characterState({ linked, managed, scope, target, synced, changed = false }) {
  if (!linked) return { key: "unlinked", pill: pillOf("neutral", tr("atlas.row.unlinked"), "fa-link-slash") };
  if (managed) return { key: "managedOnSite", pill: statePill(STATE.managedOnSite) };
  if (scope === SCOPE.OTHER && target) return { key: "otherCampaign", pill: pillOf("warning", tr("sync.state.otherCampaign")) };
  if (changed) return { key: "sheetChanged", pill: statePill(STATE.sheetChanged) };
  if (synced) return { key: "synced", pill: pillOf("success", tr("atlas.row.synced"), PILL_ICONS.success) };
  return { key: "linked", pill: pillOf("info", tr("atlas.row.linked"), "fa-link") };
}

/** Every player-character actor with its link and what the filters and the link checks know about it. */
export function rosterModels({ actors, lookup, selectedCampaignId }) {
  const entries = actors.filter(actor => isSyncableActor(actor)).map(actor => ({ actor, link: getLink(actor) }));
  const shared = sharedLinks(entries.map(({ actor, link }) => ({ actorId: actor.id, name: actor.name, atlasCharacterId: link?.atlasCharacterId })));
  return entries.map(({ actor, link }) => ({ actor, link,
    ...describeRow(actor, { link, lookup, selectedCampaignId, sharedWith: shared.get(actor.id) ?? [] }) }));
}

/**
 * What the last push of this session said about the character's play sheet, as a notice of its row: one line, and the list of
 * remarks while the GM has it open.
 */
function playSheetRow(actor, openRemarks) {
  const notice = noticeOf(actor);
  if (!notice) return null;
  const open = openRemarks.has(actor.id);
  return { level: notice.level, text: notice.line, hasRemarks: notice.remarks.length > 0, open, remarks: open ? notice.remarks : [] };
}

/** The list of the section: rows, filters and the footer's count (the linked characters shown that a send reaches). */
export function charactersModel({ models, filters, messages, levels, hasCampaign, canWrite, selectedId = "", lookupReady, changedIds = new Set(), openRemarks = new Set() }) {
  const rows = models.map(model => {
    const { actor, link } = model;
    const managed = model.linked && lookupReady && isManagedOnSite(model.target);
    const date = momentText(link?.syncedAtUtc);
    const state = characterState({ linked: model.linked, managed, scope: model.scope, target: model.target, synced: Boolean(date),
      changed: model.linked && !managed && changedIds.has(actor.id) });
    const hidden = !rowVisible(model, filters);
    const url = model.target?.workshopUrl ?? model.target?.publicUrl ?? "";
    return { actorId: actor.id, name: actor.name, linked: model.linked, managed, stateKey: state.key, pill: state.pill, date,
      targetLine: model.target ? [model.target.name, model.target.campaignName].filter(Boolean).join(", ") : "", url,
      canSend: model.linked && !managed, canWrite, createDisabled: !canWrite || !hasCampaign,
      notices: [...model.warnings.map(warning => ({ level: warning.level === "error" ? "error" : "warning", text: warningSentence(warning) })),
        ...(managed ? [{ level: "info", text: tr("sync.characters.managedOnSiteHint") }] : []),
        ...(messages.has(actor.id) ? [{ level: levels.get(actor.id) === "error" ? "error" : "warning", text: messages.get(actor.id) }] : [])],
      playSheet: managed ? null : playSheetRow(actor, openRemarks),
      search: model.search, scope: model.scope, folder: model.folder, hidden, selected: actor.id === selectedId };
  });
  const sendable = rows.filter(row => row.canSend && !row.hidden).length;
  const active = filtersActive(filters);
  const scopes = [SCOPE.ALL, SCOPE.CAMPAIGN, SCOPE.OTHER, SCOPE.UNLINKED].map(value =>
    ({ value, label: tr(`atlas.filter.scope.${value}`), selected: value === filters.scope }));
  const folders = folderOptions(models.map(model => model.actor), tr("atlas.filter.folderNone"));
  return { rows, empty: rows.length === 0, emptyText: tr("sync.characters.none"), filteredEmpty: rows.length > 0 && rows.every(row => row.hidden), filtersActive: active, sendable,
    shownText: trf("sync.characters.shown", { count: sendable }),
    primaryLabel: active ? tr("atlas.app.syncShown") : tr("atlas.app.syncAll"),
    filters: { query: filters.query, scopes, folders: folders.length
      ? [{ id: FOLDER.ALL, label: tr("atlas.filter.folderAll"), selected: filters.folder === FOLDER.ALL },
        ...folders.map(folder => ({ ...folder, selected: folder.id === filters.folder }))] : [] } };
}

/**
 * The characters whose sheet changed, as rows of « À traiter » (one « Envoyer » each, ticked, beside the engine's article rows).
 * `changedIds` is the watch's answer, `models` the roster (so the Atlas character's address and manager are the window's own);
 * a character managed on the site never has a row. Sorted by name.
 */
export function sheetRows({ models, changedIds, lookupReady = false }) {
  return models.filter(model => model.linked && changedIds.has(model.actor.id) && !(lookupReady && isManagedOnSite(model.target)))
    .map(model => ({ id: `character:${model.actor.id}`, kind: "character", actorId: model.actor.id, entryId: null, journalId: null, title: model.actor.name,
      entryType: "Character", access: null, state: STATE.sheetChanged, action: ACTION.send, actions: [ACTION.send, ACTION.ignore], ticked: true, order: 2,
      warnings: [], refusal: null, reason: null, site: null, foundry: null, link: model.link, newAccess: null, leftList: false,
      url: model.target?.workshopUrl ?? model.target?.publicUrl ?? "" }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }));
}

/** A GM-facing line with the actors a roster send reaches: the linked characters the filters show. */
export function rosterTargets(models, filters) {
  return models.filter(model => model.linked && rowVisible(model, filters)).map(model => ({ actor: model.actor, target: model.target ?? null }));
}
