// How the site's access becomes Foundry ownership, and the small pure helpers the engine shares.
// The one place that maps access to ownership (the site decides, for now; keep it here so a later two-way access
// is a change of this file only). No Foundry global.

import { hashText } from "../../util/hash.js";
import { ACCESS, OWNERSHIP } from "./constants.js";

/**
 * The default ownership a linked journal gets, from the article's access on the site:
 * Public and Membres: players can read (Observer); Brouillon: GM only (None);
 * « Secret du MJ »: GM only (it is in Foundry only when « Inclure les secrets » is ticked);
 * a readable article holding a `gm` secret block while « Inclure les secrets » is ticked: GM only.
 * Unticked, no journal holds a GM secret, so that last rule has nothing to close. An unknown access is closed.
 */
export function ownershipFor({ access, hasGmSecret = false, includeSecrets = false }) {
  if (access === ACCESS.members || access === ACCESS.public) {
    return includeSecrets === true && hasGmSecret === true ? OWNERSHIP.none : OWNERSHIP.observer;
  }
  return OWNERSHIP.none;
}

/** True when an Atlas document holds a `secret` block of audience `gm` (the default audience) anywhere. */
export function docHasGmSecret(doc) {
  const visit = node => {
    if (!node || typeof node !== "object") return false;
    if (node.type === "secret" && (node.attrs?.audience ?? "gm") === "gm") return true;
    return Array.isArray(node.content) && node.content.some(visit);
  };
  return visit(doc);
}

/** A name for comparing journals with article titles: case, accents and runs of spaces ignored. */
export function nameKey(text) {
  return String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The id a journal gets for an article, chosen in advance and derived from the article's id: every mention of an
 * article resolves in one pass whatever the order the articles arrive in, and the same article always lands on the
 * same id. 16 hex digits, a valid Foundry document id.
 */
export function journalIdFor(entryId) {
  return hashText(`jdr-ninja:${String(entryId).toLowerCase()}`).slice(0, 16);
}

/** `value` cut for a report line: an id shortened to its first eight characters. */
export const shortId = value => (String(value ?? "").length > 8 ? `${String(value).slice(0, 8)}-…` : String(value ?? ""));
