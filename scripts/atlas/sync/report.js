// The text « Copier le rapport » puts in the clipboard, for support (mock E4). Pure: no Foundry global.
// Never the text of an article, a title, a journal name, a token or a secret: ids (shortened), counts, versions and
// codes only. Dates in UTC, ISO form.

import { STATE } from "./constants.js";
import { shortId } from "./visibility.js";

/**
 * The words of the report. French is the mock's reference text and the support language; these are the defaults of the
 * pure builder (the Node tests read them). The Foundry adapter passes `localizedReportLabels`, so the copied report
 * reads in the interface language (`JDRNINJA.report.*`); `labels` lets a caller replace any of them.
 */
export const REPORT_LABELS = Object.freeze({
  title: "JDR Ninja · rapport de synchronisation",
  module: "Module", foundry: "Foundry", site: "Site", account: "Compte", atlas: "Atlas", subscription: "Abonnement",
  connected: "connecté", notConnected: "non connecté", active: "actif", inactive: "désactivé",
  syncIncluded: "synchronisation comprise", syncNotIncluded: "synchronisation non comprise", unknown: "inconnu",
  world: "Monde Atlas", none: "aucun", secrets: "Secrets inclus", yes: "oui", no: "non", excludedTypes: "Types exclus",
  articles: "Articles", characters: "Personnages", linked: "liés", queue: "File d'attente", noOperation: "aucune opération en cours",
  lastSync: "Dernière synchronisation", received: "reçus", sent: "envoyés", never: "jamais", lastError: "Dernière erreur", article: "article",
  job: "opération", position: "position",
  state: {
    [STATE.upToDate]: "à jour", [STATE.siteNewer]: "site plus récent", [STATE.foundryNewer]: "Foundry plus récent",
    [STATE.both]: "des deux côtés", [STATE.newOnSite]: "nouveaux sur le site", [STATE.newInFoundry]: "nouveaux dans Foundry",
    [STATE.deletedOnSite]: "supprimés sur le site", [STATE.deletedInFoundry]: "supprimés dans Foundry",
    [STATE.cannotSend]: "envoi impossible", [STATE.excluded]: "exclus", [STATE.notIncluded]: "non inclus"
  }
});

/**
 * The report's labels in the interface language: every fixed label has a string `JDRNINJA.report.<label>` (the states
 * `JDRNINJA.report.state.<state>`). `localize(key)` is Foundry's; a label whose string is missing keeps the French default.
 * The engine's `buildReport` stays pure and takes the result as its `labels` argument.
 */
export function localizedReportLabels(localize) {
  const read = (name, fallback) => {
    const key = `JDRNINJA.report.${name}`;
    const text = localize(key);
    return typeof text === "string" && text && text !== key ? text : fallback;
  };
  const labels = {};
  for (const [name, fallback] of Object.entries(REPORT_LABELS)) {
    if (name === "state" || name === "job") continue;
    labels[name] = read(name, fallback);
  }
  labels.state = {};
  for (const [state, fallback] of Object.entries(REPORT_LABELS.state)) labels.state[state] = read(`state.${state}`, fallback);
  return labels;
}

const STATE_ORDER = [STATE.upToDate, STATE.siteNewer, STATE.foundryNewer, STATE.both, STATE.newOnSite, STATE.newInFoundry,
  STATE.deletedOnSite, STATE.deletedInFoundry, STATE.cannotSend, STATE.excluded, STATE.notIncluded];

/**
 * facts: { moduleVersion, foundryVersion, systemId, systemVersion, origin, account: { connected, atlasActive, subscription: "included"|"missing"|"unknown" },
 *   worldId, includeSecrets, excludedTypes: [codes], stateCounts: { state: n }, articleTotal, characters: { total, linked } | null,
 *   queue: { live: { kind, state, position } | null }, lastSync: { atUtc, received, sent } | null, lastError: { atUtc, code, entryId?, detail? } | null }
 */
export function buildReport(facts, labels = {}) {
  const L = { ...REPORT_LABELS, ...labels, state: { ...REPORT_LABELS.state, ...labels.state } };
  const lines = [L.title];
  const system = facts.systemId ? ` · ${facts.systemId} ${facts.systemVersion ?? ""}`.trimEnd() : "";
  lines.push(`${L.module} ${facts.moduleVersion || "?"} · ${L.foundry} ${facts.foundryVersion || "?"}${system}`);
  lines.push(`${L.site} : ${facts.origin || "?"}`);
  const account = facts.account ?? {};
  const subscription = account.subscription === "included" ? L.syncIncluded : account.subscription === "missing" ? L.syncNotIncluded : L.unknown;
  lines.push(`${L.account} : ${account.connected ? L.connected : L.notConnected} · ${L.atlas} : ${account.atlasActive ? L.active : L.inactive} · ${L.subscription} : ${subscription}`);
  lines.push(`${L.world} : ${facts.worldId || L.none}`);
  const types = facts.excludedTypes?.length ? facts.excludedTypes.join(", ") : L.none;
  lines.push(`${L.secrets} : ${facts.includeSecrets ? L.yes : L.no} · ${L.excludedTypes} : ${types}`);
  const counts = facts.stateCounts ?? {};
  const parts = STATE_ORDER.filter(state => counts[state]).map(state => `${L.state[state]} ${counts[state]}`);
  lines.push(`${L.articles} : ${facts.articleTotal ?? 0}${parts.length ? ` (${parts.join(", ")})` : ""}`);
  if (facts.characters) lines.push(`${L.characters} : ${facts.characters.total} (${L.linked} ${facts.characters.linked})`);
  const live = facts.queue?.live;
  lines.push(`${L.queue} : ${live ? `${live.kind} · ${live.state}${live.position ? ` · ${L.position} ${live.position}` : ""}` : L.noOperation}`);
  const last = facts.lastSync;
  lines.push(`${L.lastSync} : ${last ? `${last.atUtc} · ${last.received} ${L.received}, ${last.sent} ${L.sent}` : L.never}`);
  const error = facts.lastError;
  if (error) lines.push(`${L.lastError} : ${error.atUtc} · ${error.code}${error.entryId ? ` · ${L.article} ${shortId(error.entryId)}` : ""}${error.detail ? ` · ${error.detail}` : ""}`);
  return lines.join("\n");
}
