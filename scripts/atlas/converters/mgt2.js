/**
 * mgt2 converter: projects a live Mongoose Traveller 2e `character` actor (the owner's own system, `mgt2`) to the Atlas
 * `mgt2-compatible` API schema (v1, flat object of eight keys). Reads the PREPARED actor (`actor.system` after prepareData,
 * `actor.itemTypes`, `item.name`), never the raw `_source`, and only core APIs. Data paths checked live on mgt2 0.2.18
 * (see SUPPORTED_SYSTEMS.mgt2.min in constants.js) in Foundry 14.371.
 *
 * What is synced: the identity (`system.personal.{title,species,homeworld,age}`; the species is the embedded species Item,
 * whose name is read, or "" when the actor has none), the six core scores always and an optional one (`morale`, `luck`,
 * `sanity`, `charm`, `psionic`, `other`, `reputation`) only while `system.isCharacteristicShown(key)` says the table shows it
 * (the actor's `show` flag and the world's rule together), each as `system.characteristics.<key>.max` (score plus species,
 * ageing, radiation and effect changes, never lowered by damage), the skills (talent items of sub-type `skill`: `system.level`
 * and `system.skill.speciality`, a speciality being one item whose name already carries it), the psionic talents (talent items
 * of sub-type `psionic`) and the careers (career items: `system.assignment`, `.terms`, `.rank` and the rank title of the
 * career's ladder). The DM and the UPP are derived on the Atlas side; nothing is computed here.
 *
 * What is not: damage and current values, the Hits pool, equipment, weapons, armour, credits, augments, contacts, biography,
 * gender and pronouns (the full sheet of `full-sheet/mgt2.js` carries the play-side ones) and the other actor types.
 *
 * Out-of-range values are CLAMPED and lists trimmed to their caps rather than refused: the server rejects the whole payload
 * on one bad value. Texts go through `cutText`.
 */

import { cutText } from "./text.js";

const CORE = ["strength", "dexterity", "endurance", "intellect", "education", "social"];
const OPTIONAL = ["morale", "luck", "sanity", "charm", "psionic", "other", "reputation"];

const MAX_TEXT = 40;
const MAX_AGE = 12;
const MAX_SKILL_TEXT = 32;
const MAX_SKILLS = 48;
const MAX_SKILL_LEVEL = 15;
const MAX_TALENTS = 12;
const MAX_CAREERS = 8;
const MAX_TERMS = 20;
const MAX_RANK = 12;
const MAX_CHARACTERISTIC = 35;

function clampInt(value, min, max, fallback = 0) {
  const n = typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n))) + 0;
}

/** A string, or the `name` of a document (the species Item), or "". */
function textOf(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.name === "string") return value.name;
  return "";
}

function resolveCharacteristics(sys) {
  const out = {};
  const scores = sys.characteristics ?? {};
  for (const key of CORE) out[key] = clampInt(scores[key]?.max, 0, MAX_CHARACTERISTIC);
  for (const key of OPTIONAL) {
    if (typeof sys.isCharacteristicShown === "function" && sys.isCharacteristicShown(key) === true) {
      out[key] = clampInt(scores[key]?.max, 0, MAX_CHARACTERISTIC);
    }
  }
  return out;
}

const folded = (text) => text.toLowerCase();

/** The skills: a speciality is one item, its name already ends with ` (<speciality>)`, which the sheet shows apart. */
function resolveSkills(items, locale) {
  const found = new Map();
  for (const item of items ?? []) {
    if (item?.system?.subType !== "skill") continue;
    const spec = cutText(item.system?.skill?.speciality, MAX_SKILL_TEXT);
    let name = String(item.name ?? "").trim();
    if (spec !== "") {
      const suffix = ` (${spec})`;
      if (name.toLowerCase().endsWith(suffix.toLowerCase())) name = name.slice(0, name.length - suffix.length);
    }
    name = cutText(name, MAX_SKILL_TEXT);
    if (name === "") continue;
    const level = clampInt(item.system?.level, 0, MAX_SKILL_LEVEL);
    const key = `${folded(name)}\u0000${folded(spec)}`;
    const kept = found.get(key);
    if (!kept || level > kept.level) found.set(key, { name, spec, level });
  }
  const compare = (a, b) => a.name.localeCompare(b.name, locale, { sensitivity: "base" });
  let skills = [...found.values()];
  if (skills.length > MAX_SKILLS) skills = skills.sort((a, b) => b.level - a.level || compare(a, b)).slice(0, MAX_SKILLS);
  return skills.sort((a, b) => compare(a, b) || a.spec.localeCompare(b.spec, locale, { sensitivity: "base" }));
}

function resolveTalents(items) {
  const out = [];
  const seen = new Set();
  for (const item of items ?? []) {
    if (item?.system?.subType !== "psionic") continue;
    const name = cutText(item.name, MAX_TEXT);
    if (name === "" || seen.has(folded(name))) continue;
    seen.add(folded(name));
    out.push(name);
    if (out.length >= MAX_TALENTS) break;
  }
  return out;
}

/** The title of the career's current rank: the ladder the record names, its row for the rank; "" when it has none. */
function rankTitle(system) {
  const ladders = Array.isArray(system?.rankLadders) ? system.rankLadders : [];
  const rows = ladders.find((ladder) => ladder?.id === system?.ladder)?.rows;
  const row = Array.isArray(rows) ? rows.find((candidate) => candidate?.rank === system?.rank) : null;
  return typeof row?.title === "string" ? row.title : "";
}

/** Careers in the order served, a pre-career (a university, a cadet school) before the others, the last eight kept. */
function resolveCareers(items) {
  const all = (items ?? []).filter((item) => item?.system);
  const ordered = [...all.filter((item) => item.system.kind === "preCareer"), ...all.filter((item) => item.system.kind !== "preCareer")];
  const careers = [];
  for (const item of ordered) {
    const name = cutText(item.name, MAX_TEXT);
    if (name === "") continue;
    careers.push({
      name,
      assignment: cutText(item.system.assignment, MAX_TEXT),
      terms: clampInt(item.system.terms, 0, MAX_TERMS),
      rank: clampInt(item.system.rank, 0, MAX_RANK),
      title: cutText(rankTitle(item.system), MAX_TEXT),
    });
  }
  return careers.slice(-MAX_CAREERS);
}

export function buildSheet(actor) {
  const sys = actor?.system ?? {};
  const personal = sys.personal ?? {};
  const types = actor?.itemTypes ?? {};
  const talents = types.talent ?? [];
  const locale = globalThis.game?.i18n?.lang || "en";
  return {
    title: cutText(personal.title, MAX_TEXT),
    species: cutText(textOf(personal.species), MAX_TEXT),
    homeworld: cutText(personal.homeworld, MAX_TEXT),
    age: cutText(personal.age ?? "", MAX_AGE),
    characteristics: resolveCharacteristics(sys),
    skills: resolveSkills(talents, locale),
    talents: resolveTalents(talents),
    careers: resolveCareers(types.career),
  };
}
