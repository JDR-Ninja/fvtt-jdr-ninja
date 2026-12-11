/**
 * What became of the full sheet of a push or a creation, and how a GM reads it: one line (nothing when all went well), and
 * the remarks grouped by kind on demand. The converters' warnings and the site's are told together, by the name of the
 * item they are about: neither a code nor a path is ever shown.
 */
import { I18N } from "../../constants.js";
import { getLink } from "../flags.js";

export const OUTCOME = Object.freeze({
  /** The site stored it; `warnings` may hold remarks. */
  STORED: "stored",
  /** The site refused it (`errors`): the summary is written, the play sheet is as it was. */
  REFUSED: "refused",
  /** The site set it aside (`reason`). */
  IGNORED: "ignored",
  /** The module did not send it (`reason`). */
  OMITTED: "omitted",
});

/** The site waits for a full sheet: the character counts as changed until one is stored. */
const FULL_SHEET_REQUIRED = "FULL_SHEET_REQUIRED";

/**
 * What a GM has to know about each warning code, in a handful of kinds; a code of none of them reads as `other`. The second
 * value is the part of the sheet to name when the warning is about no item.
 */
const REMARKS = {
  TEXT_TRUNCATED: ["shortened"],
  LIST_CUT: ["listCut"],
  VALUE_CLAMPED: ["limited"], BONUS_CLAMPED: ["limited"], CHESTS_CLAMPED: ["limited", "coins"], STATE_NORMALIZED: ["limited", "state"],
  CODE_UNKNOWN: ["replaced"], RANGE_UNKNOWN: ["replaced"], DIE_UNKNOWN: ["replaced"],
  BONUS_FOLDED: ["adapted"], DAMAGE_TYPES: ["adapted"], FORMULA_CUSTOM: ["adapted"], SLOT_TAKEN: ["adapted"], STRIKE_ADJUSTED: ["adapted"],
  BULK_DIFFERS: ["adapted", "items"], MASS_ADAPTED: ["adapted", "items"], HOPE_MAX: ["adapted", "state"],
  NAME_BLANK: ["nameless"],
  BASTION_DROPPED: ["dropped"], ITEM_KIND_DROPPED: ["dropped"], DOMAIN_UNKNOWN: ["dropped", "identity"], COUNTER_DROPPED: ["dropped"], LEDGER_TRIMMED: ["dropped", "levelUps"],
  COINS_DROPPED: ["dropped", "coins"], BIOGRAPHY_TOO_LONG: ["dropped", "story"], FIELD_IGNORED: ["dropped"], REFERENCE_DROPPED: ["dropped"], USE_DROPPED: ["dropped"], EXT_DUPLICATED: ["dropped"],
};
const KINDS = ["shortened", "listCut", "limited", "replaced", "adapted", "nameless", "dropped", "other"];

/** The parts of the sheet that have a name of their own, by the first word of a path. */
const PARTS = Object.entries({
  identity: ["identity", "classes", "languages", "proficiencies"],
  abilities: ["abilities", "traits", "boosts"],
  skills: ["skills", "skillBonus", "skillNotes", "passives", "lores", "perception", "senses", "experiences"],
  combat: ["combat", "defense", "defenses", "ac", "armor", "armorGroups", "shield", "hpMax", "saves", "speed", "iwr", "classDc", "computed", "proficiency"],
  attacks: ["attacks", "weapons", "strikes", "attackNotes"],
  spells: ["spells", "slots", "pact", "spellcasting", "focus", "rituals"],
  cards: ["cards"],
  features: ["features", "feats", "actions"],
  items: ["items", "groups", "bagNotes", "bulkBonus"],
  coins: ["coins", "gold", "wealthNotes"],
  story: ["story", "personality", "biography"],
  companions: ["companions"],
  levelUps: ["levelUps"],
  state: ["state", "conditions", "persistent", "invested"],
}).reduce((byWord, [part, words]) => { for (const word of words) byWord[word] = part; return byWord; }, {});

/** The most names a remark lists. */
const NAMES = 12;

const tr = key => globalThis.game.i18n.localize(`${I18N}.sync.playSheet.${key}`);
const trf = (key, data) => globalThis.game.i18n.format(`${I18N}.sync.playSheet.${key}`, data);
/** The string of a code the site or a converter may add later, or of the generic one. */
const either = (key, fallback) => { const text = tr(key); return text === `${I18N}.sync.playSheet.${key}` ? tr(fallback) : text; };

/**
 * `built` is what `buildPayload` says of the full sheet (null for a system without one), `answer` the site's `fullSheet`.
 * Null when there is nothing to say or to remember: another system, or a site that does not answer about it. `required` is
 * what the actor's link keeps: true when the site waits for a full sheet, false once one is stored or the site has no use for
 * one, undefined otherwise.
 */
export function playSheetOutcome(built, answer) {
  if (!built) return null;
  const list = value => (Array.isArray(value) ? value : []);
  const required = answer?.reason === FULL_SHEET_REQUIRED ? true : undefined;
  if (built.blocked) return { state: OUTCOME.OMITTED, reason: built.blocked, warnings: [], errors: [], required };
  if (answer?.status === OUTCOME.STORED) {
    const warnings = new Set([...built.warnings, ...list(answer.warnings).filter(warning => typeof warning === "string")]);
    return { state: OUTCOME.STORED, reason: null, warnings: [...warnings], errors: [], required: false };
  }
  if (answer?.status === OUTCOME.REFUSED) return { state: OUTCOME.REFUSED, reason: null, warnings: [], errors: list(answer.errors), required };
  if (answer?.status === OUTCOME.IGNORED) return { state: OUTCOME.IGNORED, reason: answer.reason ?? null, warnings: [], errors: [], required: required ?? false };
  return null;
}

/** The sentence of an outcome, or an empty string when the play sheet was stored without a remark. */
function lineOf(outcome) {
  if (outcome.state === OUTCOME.STORED) return outcome.warnings.length ? tr("stored") : "";
  if (outcome.state === OUTCOME.REFUSED) return `${tr("refused")} ${either(`refusal.${outcome.errors[0]?.code}`, "refusal.other")}`;
  if (outcome.state === OUTCOME.IGNORED) return either(`ignored.${outcome.reason}`, "ignored.other");
  return either(`omitted.${outcome.reason}`, "omitted.other");
}

/** The name a GM knows what `ref` is about by: the item's or the companion's, else the part of the sheet, else none. */
function nameOf(ref, actor, part) {
  const text = String(ref ?? "");
  const ext = /\[([^\]]+)]/.exec(text)?.[1] ?? text;
  const id = ext.split(".")[0];
  const name = actor?.items?.get?.(id)?.name ?? globalThis.game.actors?.get?.(id)?.name;
  if (name) return name;
  // A kind of item the sheet has no place for: the game system has its name.
  const type = `TYPES.Item.${text}`;
  if (/^[\w-]+$/.test(text) && globalThis.game.i18n.has?.(type)) return globalThis.game.i18n.localize(type);
  const word = text.replace(/^fullSheet\./, "").split(/[.[]/)[0];
  const known = part ?? (Object.hasOwn(PARTS, word) ? PARTS[word] : null);
  return known ? tr(`part.${known}`) : "";
}

function named(remark, names) {
  const list = [...names].filter(Boolean);
  if (!list.length) return remark;
  const more = list.length > NAMES ? `… (+${list.length - NAMES})` : "";
  return trf("named", { remark, names: `${list.slice(0, NAMES).join(", ")}${more}` });
}

/** The remarks behind the line, one per kind. */
function remarksOf(outcome, actor) {
  if (outcome.state === OUTCOME.REFUSED) {
    const names = new Set(outcome.errors.map(error => nameOf(error?.path, actor)).filter(Boolean));
    return names.size ? [named(tr("causes"), names)] : [];
  }
  const kinds = new Map();
  for (const warning of outcome.warnings) {
    const at = warning.indexOf(":");
    const code = at < 0 ? warning : warning.slice(0, at);
    const [kind, part] = Object.hasOwn(REMARKS, code) ? REMARKS[code] : ["other"];
    if (!kinds.has(kind)) kinds.set(kind, new Set());
    kinds.get(kind).add(nameOf(at < 0 ? "" : warning.slice(at + 1), actor, part));
  }
  return KINDS.filter(kind => kinds.has(kind)).map(kind => named(tr(`remark.${kind}`), kinds.get(kind)));
}

/**
 * What the GM is told about an outcome: `{ level, line, remarks }`, or null when there is nothing to tell (the usual case).
 * `remarks` is the list shown on demand, empty when the line says it all.
 */
export function playSheetNotice(outcome, actor) {
  const line = outcome ? lineOf(outcome) : "";
  return line ? { level: outcome.state === OUTCOME.STORED ? "info" : "warning", line, remarks: remarksOf(outcome, actor) } : null;
}

// ── the last notice of each actor, for this session: the sync window shows it whichever entry point made the push ──

const notices = new Map();

export function keepNotice(actor, notice) {
  if (notice) notices.set(actor.id, { notice, atlasCharacterId: getLink(actor)?.atlasCharacterId });
  else notices.delete(actor.id);
}

/** The notice of the actor's last push to the character it is linked to now, or null. */
export function noticeOf(actor) {
  const kept = notices.get(actor?.id);
  return kept && kept.atlasCharacterId === getLink(actor)?.atlasCharacterId ? kept.notice : null;
}
