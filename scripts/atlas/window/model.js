// What the Atlas window shows, as plain data (no DOM, no engine call): every builder takes what the engine answered and
// the window's own state, and returns what the templates render. Words come from `tr` / `trf` (the language files).

import { menuContext } from "../../ui/menu.js";
import { ACTION, ACCESS, JOB_STATE, STATE } from "../sync/constants.js";
import { actionKey } from "../sync/keys.js";
import { summarize } from "../sync/states.js";
import { ENTRY_TYPE_LABELS, entryTypeLabel } from "../sync/foundry-adapter.js";
import { shortId } from "../sync/visibility.js";
import { localizeStatus } from "../constants.js";
import { pillOf, statePill, tr, trf, refusalText, warningText, momentText, accessLabel, searchKey } from "./text.js";

export const SECTIONS = Object.freeze(["todo", "characters", "articles", "queue", "options"]);
/** Rows of the « Articles » list drawn at once; the rest loads on a click, so 500 rows are never drawn together. */
export const ARTICLE_PAGE = 50;

const actionLabel = action => game.i18n.localize(actionKey(action));

// ── « À traiter » ────────────────────────────────────────────────────────────

/** The rows with the GM's edits applied: tick, action, and the shared state on the site of the « Nouveau dans Foundry » rows. */
export function effectiveRows(rows, edits = new Map(), batchAccess = "") {
  return rows.map(row => {
    const edit = edits.get(row.id) ?? {};
    const effective = { ...row, ticked: edit.ticked ?? row.ticked, action: edit.action ?? row.action };
    if (row.state === STATE.newInFoundry) effective.newAccess = batchAccess || row.newAccess;
    return effective;
  });
}

/** What « Synchroniser » would do with these rows: the footer's counts and whether the button may be pressed. */
export function planOf(rows) {
  const summary = summarize(rows);
  const doable = rows.some(row => row.ticked && row.action && row.action !== ACTION.ignore && row.action !== ACTION.choose);
  return { summary, canSync: doable && summary.choose === 0 };
}

const RESULT_PILL = {
  received: () => pillOf("success", tr("sync.result.received")), sent: () => pillOf("success", tr("sync.result.sent")),
  refused: () => pillOf("error", tr("sync.result.refused")), unchanged: () => pillOf("neutral", tr("sync.result.unchanged")),
  unlinked: () => pillOf("neutral", tr("sync.result.unlinked")), deleted: () => pillOf("neutral", tr("sync.result.deleted")),
  excluded: () => pillOf("neutral", tr("sync.result.excluded")), conflict: () => pillOf("error", tr("sync.result.conflict"))
};

/** The « ⋮ » menu of an article row: open the journal, open the article, exclude (or not any more), remove the link. */
function rowMenu(row, atlasUrl) {
  const excluded = row.state === STATE.excluded;
  return menuContext([
    { action: "openJournal", id: row.id, label: tr("sync.row.menu.openJournal"), icon: "fa-book-open", disabled: !row.journalId },
    { action: "openArticle", id: row.id, label: tr("sync.row.menu.openAtlas"), icon: "fa-arrow-up-right-from-square", disabled: !atlasUrl(row) },
    { action: excluded ? "includeRow" : "excludeRow", id: row.id, label: tr(excluded ? "sync.row.menu.include" : "sync.row.menu.exclude"),
      icon: excluded ? "fa-eye" : "fa-eye-slash", disabled: !row.entryId },
    { action: "unlinkRow", id: row.id, label: actionLabel(ACTION.unlink), icon: "fa-link-slash", destructive: true, disabled: !(row.journalId && row.link) }
  ]);
}

/** The « ⋮ » menu of a character row of « À traiter »: open it in Atlas (when the site gave an address), remove the link. */
function characterMenu(row) {
  return menuContext([
    { action: "openCharacter", id: row.id, label: game.i18n.localize("JDRNINJA.menu.openInAtlas"), icon: "fa-arrow-up-right-from-square", disabled: !row.url },
    { action: "unlink", id: row.id, label: actionLabel(ACTION.unlink), icon: "fa-link-slash", destructive: true }
  ]);
}

/** The notices under a row: why it needs a choice, why it cannot go, what the conversion will change, why the last send failed. */
function rowNotices(row, result) {
  const notices = [];
  if (result?.result === "refused" && (result.message || result.refusal)) notices.push({ level: "error", text: result.message || refusalText(result.refusal) });
  if (row.state === STATE.both) {
    notices.push({ level: "warning", text: trf("sync.row.bothDetail", { siteDate: momentText(row.site?.updatedAtUtc), foundryDate: momentText(row.foundry?.modifiedTime) }) });
  }
  if (row.state === STATE.cannotSend && row.refusal) notices.push({ level: "info", text: refusalText(row.refusal) });
  for (const warning of row.warnings ?? []) notices.push({ level: "info", text: warningText(warning) });
  return notices;
}

/** One row of « À traiter » or « Articles », whichever the section: the same pill, the same menu. */
export function articleRow(row, { result = null, selected = false, atlasUrl = () => null, withAction = true } = {}) {
  const resultPill = result ? RESULT_PILL[result.result]?.() ?? null : null;
  const options = !withAction || row.state === STATE.cannotSend ? []
    : (row.action === ACTION.choose ? [ACTION.choose, ...row.actions] : row.actions)
      .map(value => ({ value, label: actionLabel(value), selected: value === row.action }));
  return {
    id: row.id, title: row.title, entryId: row.entryId ?? "", journalId: row.journalId ?? "", entryType: row.entryType ?? "",
    typeLabel: row.entryType ? entryTypeLabel(row.entryType) : "", state: row.state, selected,
    search: searchKey(row.title), ticked: row.ticked === true, canTick: withAction && row.state !== STATE.cannotSend && options.length > 0,
    pill: resultPill ?? statePill(row.state), hasResult: Boolean(resultPill),
    actions: options, actionText: row.state === STATE.cannotSend && withAction ? tr("sync.action.seeBelow") : "",
    access: row.access ? accessLabel(row.access) : "", notices: rowNotices(row, result), menu: row.kind === "character" ? characterMenu(row) : rowMenu(row, atlasUrl)
  };
}

/** The states on the site a GM may give a new article: the three of the site, and « Secret du MJ » only while the secrets are included. */
export function accessChoices(value, includeSecrets) {
  return [ACCESS.draft, ACCESS.members, ACCESS.public, ...(includeSecrets ? [ACCESS.gmSecret] : [])]
    .map(access => ({ value: access, label: accessLabel(access), selected: access === value }));
}

/**
 * The « À traiter » list: what needs a choice first, then receive, then send (the engine's order), the journals new in
 * Foundry last under their shared control for the state on the site. `view` is the engine's `view()`.
 */
export function todoModel({ view, edits, batchAccess, results = new Map(), selectedId = "", includeSecrets = false, atlasUrl, running = false,
  filters = { query: "", state: "" }, limit = ARTICLE_PAGE }) {
  const rows = effectiveRows(view.rows, edits, batchAccess);
  const plan = planOf(rows);
  const make = row => articleRow(row, { result: results.get(row.id), selected: row.id === selectedId, atlasUrl });
  // The footer counts every ticked row; the list shows the ones the filters keep, and only the first `limit` of them.
  const query = searchKey(filters.query);
  const matching = rows.filter(row => (!query || searchKey(row.title).includes(query)) && (!filters.state || row.state === filters.state));
  const rest = matching.filter(row => row.state !== STATE.newInFoundry).slice(0, limit);
  const fresh = matching.filter(row => row.state === STATE.newInFoundry).slice(0, Math.max(0, limit - rest.length));
  const remaining = matching.length - rest.length - fresh.length;
  const stateCounts = new Map();
  for (const row of rows) stateCounts.set(row.state, (stateCounts.get(row.state) ?? 0) + 1);
  const ticked = plan.summary.receive + plan.summary.send + plan.summary.choose;
  return {
    empty: rows.length === 0, noMatch: rows.length > 0 && matching.length === 0, rows: rest.map(make), fresh: fresh.map(make), hasFresh: fresh.length > 0,
    freshAccess: accessChoices(batchAccess || rows.find(row => row.state === STATE.newInFoundry)?.newAccess || ACCESS.draft, includeSecrets),
    remaining, remainingLabel: trf("sync.list.more", { count: remaining }),
    states: [...stateCounts.keys()].map(state => ({ value: state, label: statePill(state).label, selected: state === filters.state })),
    plan, summaryText: rows.length === 0 || ticked === 0 ? tr("sync.footer.nothing") : trf("sync.footer.summary", plan.summary),
    canSync: plan.canSync && !running
  };
}

// ── « Articles » ─────────────────────────────────────────────────────────────

/** Every article of the world with its state, filtered, and only the first `limit` rows of what matches. */
export function articlesModel({ view, filters, limit = ARTICLE_PAGE, selectedId = "", atlasUrl }) {
  const query = searchKey(filters.query);
  const all = view.all.filter(row => row.entryId || row.journalId);
  const matching = all.filter(row => (!query || searchKey(row.title).includes(query))
    && (!filters.state || row.state === filters.state) && (!filters.type || row.entryType === filters.type));
  const shown = matching.slice(0, limit);
  const remaining = Math.max(0, matching.length - shown.length);
  const types = new Set([...Object.keys(ENTRY_TYPE_LABELS), ...all.map(row => row.entryType).filter(Boolean)]);
  const states = new Set(all.map(row => row.state));
  return {
    rows: shown.map(row => articleRow(row, { selected: row.id === selectedId, atlasUrl, withAction: false })),
    remaining, remainingLabel: trf("sync.list.more", { count: remaining }),
    empty: all.length === 0, noMatch: all.length > 0 && matching.length === 0,
    states: [...states].map(state => ({ value: state, label: statePill(state).label, selected: state === filters.state })),
    types: [...types].map(type => ({ value: type, label: entryTypeLabel(type, true), selected: type === filters.type }))
  };
}

// ── the first import and the job ─────────────────────────────────────────────

/** The first-import summary of the engine as the S3 screen shows it, with the GM's choices for the duplicates. */
export function importModel(summary, { choices = new Map() } = {}) {
  const facts = [{ label: tr("sync.rail.articles"), value: trf("sync.first.articles", { count: summary.articleCount, drafts: summary.drafts }) },
    { label: tr("sync.first.secrets"), secrets: true,
      value: summary.includeSecrets ? tr("sync.first.secretsOn") : trf("sync.first.secretsOff", { count: summary.gmSecrets }), optionsLabel: tr("sync.rail.options") }];
  if (summary.estimatedMinutes !== null && summary.estimatedMinutes !== undefined) {
    facts.push({ label: tr("sync.first.duration"), value: trf("sync.first.durationText", { minutes: summary.estimatedMinutes }) });
  }
  facts.push({ label: tr("sync.first.folder"), value: trf("sync.first.folderText", { name: summary.worldTitle }) });
  const duplicates = summary.duplicates.map(duplicate => {
    const many = duplicate.candidates.length > 1;
    const folderOf = candidate => (candidate.folderName ? trf("sync.first.inFolder", { name: candidate.folderName }) : tr("sync.first.noFolder"));
    const value = choices.get(duplicate.entryId) ?? `link:${duplicate.defaultChoice.journalId}`;
    const options = [...duplicate.candidates.map(candidate => ({ value: `link:${candidate.journalId}`,
      label: many ? `${tr("sync.first.duplicateLink")} · ${folderOf(candidate)}` : tr("sync.first.duplicateLink") })),
    { value: "create", label: tr("sync.first.duplicateCreate") }];
    return { entryId: duplicate.entryId, title: duplicate.title, where: folderOf(duplicate.candidates[0]),
      options: options.map(option => ({ ...option, selected: option.value === value })) };
  });
  return { heading: trf("sync.first.heading", { name: summary.worldTitle }), facts, hasDuplicates: duplicates.length > 0,
    duplicatesHeading: trf("sync.first.duplicates", { count: duplicates.length }), duplicates, duplicatesHint: tr("sync.first.duplicateHint") };
}

/** The `duplicateChoices` the engine's `startImport` takes, from the window's `entryId -> "link:<id>" | "create"` choices. */
export function duplicateChoices(summary, choices) {
  const out = {};
  for (const duplicate of summary.duplicates) {
    const value = choices.get(duplicate.entryId) ?? `link:${duplicate.defaultChoice.journalId}`;
    out[duplicate.entryId] = value === "create" ? { mode: "create" } : { mode: "link", journalId: value.slice(5) };
  }
  return out;
}

const ACTIVE_JOB = new Set([JOB_STATE.queued, JOB_STATE.running, JOB_STATE.ready, JOB_STATE.applying]);
const STOPPED_JOB = new Set([JOB_STATE.failed, JOB_STATE.cancelled, JOB_STATE.expired]);
export const jobIsActive = job => Boolean(job) && ACTIVE_JOB.has(job.state) && !job.error;
/** A job that stopped before its package was read: the sentence says what was received, the button tries again. */
export const jobIsStopped = job => Boolean(job) && (STOPPED_JOB.has(job.state) || Boolean(job.error));

/** The site's failure codes and the engine's package codes that have a sentence of their own (`sync.job.failure.<key>`). */
const FAILURE_KEY = Object.freeze({
  STORAGE: "STORAGE", TOO_LARGE: "TOO_LARGE", INTERRUPTED: "INTERRUPTED",
  noPackage: "unreadable", format: "unreadable", badLine: "unreadable", unreadable: "unreadable", empty: "unreadable", PACKAGE_UNREADABLE: "unreadable",
  otherWorld: "otherWorld", secretsMismatch: "otherWorld"
});
/** A stopped job that was only cancelled or expired has no reason: the word of its state is not a failure code. */
const STATE_WORDS = new Set([JOB_STATE.failed, JOB_STATE.cancelled, JOB_STATE.expired]);

/** Why a job stopped, in a sentence: its own string, else the site's status sentence for a request that failed; "" when nothing is known. */
export function failureText(job) {
  const code = job?.failure?.code ?? job?.error ?? "";
  if (!code || STATE_WORDS.has(code)) return "";
  return FAILURE_KEY[code] ? tr(`sync.job.failure.${FAILURE_KEY[code]}`) : localizeStatus(code);
}

/** The S4 screen: progress, or the failure with « Réessayer ». */
export function jobModel(job, { worldName }) {
  if (jobIsStopped(job)) {
    return { failed: true, pill: pillOf("error", tr("panel.state.error")),
      sentence: trf("sync.job.stopped", { name: worldName, done: job.done ?? 0, total: job.total ?? 0 }), reason: failureText(job), retry: tr("button.retry") };
  }
  const waiting = job.state === JOB_STATE.queued;
  const percent = !waiting && job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;
  return { failed: false, pill: pillOf("info", tr("sync.job.pill")), waiting, percent,
    title: waiting ? trf("sync.job.waiting", { position: job.position ?? 0 }) : trf("sync.job.progress", { done: job.done ?? 0, total: job.total ?? 0 }),
    remaining: !waiting && job.minutesLeft ? trf("sync.job.remaining", { minutes: job.minutesLeft }) : "",
    canClose: tr("sync.job.canClose"), cancel: tr("sync.job.cancel") };
}

// ── « File d'attente » ───────────────────────────────────────────────────────

const kindLabel = kind => (kind === "sync" ? tr("sync.queue.sync") : kind === "recheck" ? tr("sync.options.recheck") : tr("sync.queue.import"));

/** The live job first, then what the module remembers (the last twenty), with the reasons of an operation that had refusals. */
export function queueModel({ queue, openDetail = "" }) {
  const live = queue.live;
  const rows = [];
  if (live) {
    const stopped = jobIsStopped(live), waiting = live.state === JOB_STATE.queued;
    rows.push({ id: "live", live: true, name: kindLabel(live.kind), when: "", cancellable: !stopped, hasDetail: false, open: false,
      pill: stopped ? pillOf("error", tr("panel.state.error")) : waiting ? pillOf("info", tr("panel.state.pending")) : pillOf("info", tr("sync.job.pill")),
      detail: waiting ? trf("sync.queue.position", { position: live.position ?? 0 }) : trf("sync.job.progress", { done: live.done ?? 0, total: live.total ?? 0 }),
      reasons: [] });
  }
  for (const entry of queue.history) {
    const failed = entry.state === "error";
    const reasons = (entry.failures ?? []).map(failure => ({ id: shortId(failure.id ?? ""), text: refusalText({ code: failure.code, kind: "site", status: failure.code }) }));
    rows.push({ id: entry.id, live: false, name: kindLabel(entry.kind), when: momentText(entry.atUtc), cancellable: false,
      pill: failed ? pillOf("error", tr("panel.state.error")) : pillOf("neutral", tr("sync.queue.done")),
      detail: entry.kind === "sync"
        ? (entry.refused ? trf("sync.queue.refused", { refused: entry.refused, total: entry.total ?? 0 }) : trf("sync.queue.summary", { received: entry.received ?? 0, sent: entry.sent ?? 0 }))
        : entry.kind !== "sync" && !failed && Number.isFinite(entry.articles) && Number.isFinite(entry.seconds)
          ? trf("sync.queue.importDetail", { count: entry.articles, minutes: Math.max(1, Math.round(entry.seconds / 60)) }) : "",
      hasDetail: failed && reasons.length > 0, open: openDetail === entry.id, reasons });
  }
  return { rows, empty: !live, emptyText: tr("sync.queue.empty"), detailLabel: tr("sync.queue.colDetail") };
}

// ── « Options » ──────────────────────────────────────────────────────────────

const TYPES_SHOWN = 5;

/** The options screen. `recheckMinutes` is how long « Tout revérifier » must still wait (0 when it can start). */
export function optionsModel({ exclusions, newAccess, includeSecrets, claimable, recheckMinutes, copied }) {
  const types = Object.keys(ENTRY_TYPE_LABELS).map(type => ({ value: type, label: entryTypeLabel(type, true), checked: exclusions.types.includes(type) }));
  const more = types.slice(TYPES_SHOWN);
  return {
    types: types.slice(0, TYPES_SHOWN), moreTypes: more, hasMoreTypes: more.length > 0, moreLabel: trf("sync.options.andMore", { count: more.length }),
    newAccess: accessChoices(newAccess, includeSecrets), includeSecrets, claimable,
    recheckDisabled: recheckMinutes > 0, recheckHint: recheckMinutes > 0 ? trf("sync.options.recheckWait", { minutes: recheckMinutes }) : tr("sync.options.recheckHint"),
    copyLabel: copied ? tr("sync.options.reportCopied") : tr("sync.options.copyReport")
  };
}
