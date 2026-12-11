/**
 * Full sheet of a Mongoose Traveller 2e `character` (the owner's own system, `mgt2`): the sections and the play state of the
 * API contract, read from the PREPARED actor (`system` after preparation: a score's `max` holds the species, ageing,
 * radiation and effect changes that the stored `base` does not). Data paths checked live on mgt2 0.2.18 in Foundry 14.371.
 *
 * The sheet is the printed one: nothing here works out a rule. The scores are sent as Foundry shows them (never lowered by
 * damage), the damage taken in the state, and the site's library does the rest (the DM, the UPP, the load, the Effect).
 *
 *   identity         `system.personal.{title,species,homeworld,age}` (the species is the embedded species Item, or "")
 *   characteristics  `system.characteristics.<key>.max`: the six core ones, and an optional one only while
 *                    `system.isCharacteristicShown(key)` says the table shows it (the actor's flag and the world's rule)
 *   jackOfAllTrades  the level of the Jack-of-All-Trades skill, the names being the system's own (`CONFIG.MGT2.Untrained`)
 *   loadBonus        `system.encumbranceSkillBonus`: the levels of the skills the system flags as lightening the load
 *   skills           talent items of sub-type `skill`: the level, and the speciality (one item per speciality, its name
 *                    already ends with ` (<speciality>)`); the usual characteristic is the item's `system.roll.characteristic`
 *   talents          talent items of sub-type `psionic`
 *   careers          career items: assignment, terms, rank and the rank title of the career's ladder
 *   weapons          weapon items: `range`, `damage`, `magazine`, `traits`, `equipped`, the skill (`system.roll.skill`, the id
 *                    of a skill item) and the characteristic of the roll
 *   armour           armor items: `protection`, `radiations`, `equipped`, the skills it requires
 *   items            item, equipment, computer, drug and ammunition items: the quantity, the unit mass, whether the load
 *                    counts it (not inside a container left off the character) and its description
 *   notes            the contacts (their names), `system.biography` and `system.notes`
 *   state            the damage taken per characteristic (`damage`; the psionic one is the points spent, `psiSpent`),
 *                    `health.radiations`, `states.fatigue`, `states.firstAidUsed`, the money (`finance.credits`), the rounds
 *                    used of each magazine (`ammo`: capacity less `system.ammo`, which the system keeps from `loaded`) and,
 *                    under the world's « Points de vie pour les Voyageurs » rule, the one pool (`hits`)
 *
 * The API contract refuses the whole full sheet on one unknown code, one text too long or one list over its cap, so every
 * value goes through a bound here and what changes is told to the GM.
 *
 * Warnings (`CODE:ref`; the ref is an item id, or a part of the sheet where the table says so):
 *
 *   VALUE_CLAMPED     a number passed the sheet's bound and was brought to it (ref: the item id, or `abilities`, `state`)
 *   TEXT_TRUNCATED    a text was cut (ref: the item id, or `identity`, `biography`, `story`)
 *   LIST_CUT          a list passed its cap (ref: the list); equipped weapons and armour and carried items are kept first
 *   NAME_BLANK        a weapon, an armour, an item, a skill, a talent or a career without a name was left out (ref: its id)
 *   FORMULA_CUSTOM    a damage the sheet cannot write (a D3 die, a product, a word) is sent among the traits (ref: the item id)
 *   MASS_ADAPTED      a powered suit that is running weighs nothing to Foundry's load and is sent with no mass (ref: the item id)
 */
import { cutText } from "../converters/text.js";
import { code, extOf, itemsOf, line, showsCodes, whole } from "./shared.js";

export const system = "mgt2";

const CORE = ["strength", "dexterity", "endurance", "intellect", "education", "social"];
const OPTIONAL = ["morale", "luck", "sanity", "charm", "psionic", "other", "reputation"];
const CODES = [...CORE, ...OPTIONAL];
/** The system's own names for Jack-of-All-Trades, when `CONFIG.MGT2.Untrained` is not there to say. */
const JACK_OF_ALL_TRADES = ["Jack-of-All-Trades", "Polyvalent"];
/** The items of the sheet's inventory: every physical item that is neither a weapon nor an armour nor a container. */
const INVENTORY_TYPES = ["item", "equipment", "computer", "drug", "ammunition"];

/** The caps and bounds of the site's Traveller sheet. */
const CAPS = { skills: 48, talents: 12, careers: 8, weapons: 24, armour: 12, items: 100 };
const MAX = {
  text: 40, age: 12, skill: 32, name: 60, range: 40, traits: 200, requires: 40, itemText: 400, notes: 8000,
  score: 35, skillLevel: 15, terms: 20, rank: 12, magazine: 999, protection: 99, armourRads: 999, qty: 9999, mass: 99999,
  rads: 99999, credits: 999_999_999, hits: 999, jackOfAllTrades: 3, loadBonus: 99,
};

/** The sheet's damage text: 1 to 24 dice, the doubled D, an optional flat figure. */
const DAMAGE_TEXT = /^(\d*)\s*([dD]{1,2})\s*6?\s*(?:([+-])\s*(\d{1,3}))?$/;

export function build(actor, ctx) {
  const sys = actor?.system ?? {};
  const state = { damage: {}, psiSpent: 0, rads: 0, fatigue: false, firstAid: false, ammo: {}, credits: 0, hits: { value: 0, max: 0 } };
  const characteristics = characteristicsOf(sys, state, ctx);
  const skills = skillsOf(actor, ctx);
  const sheet = {
    identity: identityOf(sys, ctx),
    characteristics,
    jackOfAllTrades: jackOfAllTradesOf(actor),
    loadBonus: loadBonusOf(actor, sys, ctx),
    skills: skills.entries,
    talents: talentsOf(actor, ctx),
    careers: careersOf(actor, ctx),
    weapons: weaponsOf(actor, skills.refs, state, ctx),
    armour: armourOf(actor, ctx),
    items: itemsOfSheet(actor, ctx),
    notes: notesOf(actor, sys, ctx),
  };
  playState(sys, state, ctx);
  return { ...sheet, state };
}

/* ---- bounds ---- */

function cut(ctx, value, max, ref) {
  const text = line(value, Number.MAX_SAFE_INTEGER);
  if (text.length <= max) return text;
  ctx.warn("TEXT_TRUNCATED", ref);
  return cutText(text, max);
}

/** A whole number within the sheet's bounds; a value brought to them is told. */
function bounded(ctx, ref, value, min, max, fallback = 0) {
  const free = whole(value, -Infinity, Infinity, null);
  if (free === null) return fallback;
  const kept = whole(free, min, max);
  if (kept !== free) ctx.warn("VALUE_CLAMPED", ref);
  return kept;
}

/** The first `max` entries of a list that are kept, those `first` says come before the others; a cut is told. */
function capped(entries, max, name, ctx, first = () => false) {
  if (entries.length <= max) return entries;
  ctx.warn("LIST_CUT", name);
  return [...entries.filter(first), ...entries.filter(entry => !first(entry))].slice(0, max);
}

const isBlank = html => !String(html ?? "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
/** The plain text of an HTML field, "" for an empty one. */
const plain = (html, max, ref, ctx) => (isBlank(html) ? "" : ctx.text(html, { max, ref }));

/* ---- identity and characteristics ---- */

function identityOf(sys, ctx) {
  const personal = sys.personal ?? {};
  const species = typeof personal.species === "string" ? personal.species : personal.species?.name;
  return {
    title: cut(ctx, personal.title, MAX.text, "identity"),
    species: cut(ctx, species ?? sys.species?.name, MAX.text, "identity"),
    homeworld: cut(ctx, personal.homeworld, MAX.text, "identity"),
    age: cut(ctx, personal.age, MAX.age, "identity"),
  };
}

/** The scores, and the damage they took: the state's `damage` and `psiSpent` are filled with the characteristics they name. */
function characteristicsOf(sys, state, ctx) {
  const scores = sys.characteristics ?? {};
  const shown = key => CORE.includes(key) || (typeof sys.isCharacteristicShown === "function" && sys.isCharacteristicShown(key) === true);
  const result = {};
  for (const key of CODES.filter(shown)) {
    const score = bounded(ctx, "abilities", scores[key]?.max, 0, MAX.score);
    result[key] = score;
    // A wound deeper than the score reads as the score gone: the sheet bounds it there, so the same figure is sent.
    const taken = whole(scores[key]?.damage, 0, score);
    if (key === "psionic") state.psiSpent = taken;
    else if (taken > 0) state.damage[key] = taken;
  }
  return result;
}

/* ---- skills, talents, careers ---- */

const wordsOf = name => String(name ?? "").toLowerCase().replaceAll("­", "").replace(/[\s_‐-―−-]+/g, " ").trim();

/** The level of the Jack-of-All-Trades skill, which eases the unskilled penalty; the sheet holds the three levels the rule has. */
function jackOfAllTradesOf(actor) {
  const names = (globalThis.CONFIG?.MGT2?.Untrained?.skills ?? JACK_OF_ALL_TRADES).map(wordsOf);
  const levels = itemsOf(actor, "talent").filter(item => item.system?.subType === "skill" && names.some(name => wordsOf(item.name) === name))
    .map(item => whole(item.system?.level, 0, MAX.jackOfAllTrades));
  return Math.max(0, ...levels);
}

/** The levels the system flags as lightening the load: its own getter, else the same sum from the skill items. */
function loadBonusOf(actor, sys, ctx) {
  const own = typeof sys.encumbranceSkillBonus === "number" ? sys.encumbranceSkillBonus
    : itemsOf(actor, "talent").filter(item => item.system?.subType === "skill" && item.system?.skill?.reduceEncumbrance === true)
      .reduce((sum, item) => sum + whole(item.system?.level, 0, Number.MAX_SAFE_INTEGER), 0);
  return bounded(ctx, "items", own, 0, MAX.loadBonus);
}

function localeOf() {
  return showsCodes() ? "en" : globalThis.game?.i18n?.lang || "en";
}

/**
 * The skills of the sheet, and the way from every skill item to the entry that stands for it (a duplicate keeps the higher
 * level, and a weapon that named the other one is pointed at the kept one).
 */
function skillsOf(actor, ctx) {
  const found = new Map();
  const refs = new Map();
  for (const item of itemsOf(actor, "talent")) {
    if (item.system?.subType !== "skill") continue;
    const ext = extOf(item.id);
    const spec = cut(ctx, item.system?.skill?.speciality, MAX.skill, item.id);
    let name = line(item.name, Number.MAX_SAFE_INTEGER);
    if (spec !== "" && name.toLowerCase().endsWith(` (${spec})`.toLowerCase())) name = name.slice(0, name.length - spec.length - 3);
    name = cut(ctx, name, MAX.skill, item.id);
    if (name === "" || !ext) { if (name === "") ctx.warn("NAME_BLANK", item.id); continue; }
    const level = bounded(ctx, item.id, item.system?.level, 0, MAX.skillLevel);
    const characteristic = code(item.system?.roll?.characteristic, CODES, "");
    const key = `${name.toLowerCase()}\u0000${spec.toLowerCase()}`;
    const kept = found.get(key);
    if (!kept) found.set(key, { ext, name, spec, level, characteristic });
    else if (level > kept.level) found.set(key, { ext, name, spec, level, characteristic: characteristic || kept.characteristic });
    refs.set(item.id, key);
  }
  const compare = (a, b) => a.name.localeCompare(b.name, localeOf(), { sensitivity: "base" });
  let entries = [...found.values()];
  if (entries.length > CAPS.skills) {
    ctx.warn("LIST_CUT", "skills");
    entries = entries.sort((a, b) => b.level - a.level || compare(a, b)).slice(0, CAPS.skills);
  }
  entries.sort((a, b) => compare(a, b) || a.spec.localeCompare(b.spec, localeOf(), { sensitivity: "base" }));
  const extOfKey = new Map(entries.map(entry => [`${entry.name.toLowerCase()}\u0000${entry.spec.toLowerCase()}`, entry.ext]));
  return {
    entries: entries.map(({ ext, name, spec, level, characteristic }) => ({ ext, name, spec, level, characteristic })),
    refs: new Map([...refs].map(([id, key]) => [id, extOfKey.get(key)]).filter(([, ext]) => ext)),
  };
}

function talentsOf(actor, ctx) {
  const seen = new Set();
  const talents = [];
  for (const item of itemsOf(actor, "talent")) {
    if (item.system?.subType !== "psionic") continue;
    const ext = extOf(item.id);
    const name = cut(ctx, item.name, MAX.text, item.id);
    if (name === "" || !ext) { if (name === "") ctx.warn("NAME_BLANK", item.id); continue; }
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    talents.push({ ext, name });
  }
  return capped(talents, CAPS.talents, "talents", ctx);
}

/** The title of the career's current rank: the ladder the record names, its row for the rank; "" when it has none. */
function rankTitleOf(system) {
  const ladders = Array.isArray(system?.rankLadders) ? system.rankLadders : [];
  const rows = ladders.find(ladder => ladder?.id === system?.ladder)?.rows;
  const row = Array.isArray(rows) ? rows.find(candidate => candidate?.rank === system?.rank) : null;
  return typeof row?.title === "string" ? row.title : "";
}

/** The careers in the order served, a pre-career (a university, a cadet school) first, so that the last is the current one. */
function careersOf(actor, ctx) {
  const all = itemsOf(actor, "career").filter(item => item.system);
  const careers = [];
  for (const item of [...all.filter(one => one.system.kind === "preCareer"), ...all.filter(one => one.system.kind !== "preCareer")]) {
    const ext = extOf(item.id);
    const name = cut(ctx, item.name, MAX.text, item.id);
    if (name === "" || !ext) { if (name === "") ctx.warn("NAME_BLANK", item.id); continue; }
    careers.push({
      ext, name,
      assignment: cut(ctx, item.system.assignment, MAX.text, item.id),
      terms: bounded(ctx, item.id, item.system.terms, 0, MAX.terms),
      rank: bounded(ctx, item.id, item.system.rank, 0, MAX.rank),
      title: cut(ctx, rankTitleOf(item.system), MAX.text, item.id),
    });
  }
  if (careers.length <= CAPS.careers) return careers;
  ctx.warn("LIST_CUT", "careers");
  return careers.slice(-CAPS.careers);
}

/* ---- weapons, armour, items ---- */

/** A mass in kilograms to the hundredth of a gram, as a plain number: a product of floats is not sent with its noise. */
const kilograms = value => Math.round(value * 10_000) / 10_000;

/** The unit mass of a physical item: its weight, nothing for a weightless one. */
const unitMass = item => (item.system?.weightless === true ? 0 : Math.max(0, Number(item.system?.weight) || 0));
const quantityOf = item => Math.max(0, Number(item.system?.quantity) || 0);

/** A mass within the sheet's bound; one that passes it is told. */
function mass(ctx, ref, value) {
  const kept = Math.min(Math.max(kilograms(Number.isFinite(value) ? value : 0), 0), MAX.mass);
  if (kept !== kilograms(Number.isFinite(value) ? value : 0)) ctx.warn("VALUE_CLAMPED", ref);
  return kept;
}

/** The damage as the sheet writes it (`3D`, `2D+3`, `2DD`) and what it could not write (a D3 die, a product, a word). */
function damageOf(formula) {
  const text = String(formula ?? "").trim();
  if (!text) return { damage: "", rest: "" };
  const match = DAMAGE_TEXT.exec(text);
  const dice = match ? (match[1] === "" ? 1 : Number(match[1])) : 0;
  if (!match || dice < 1 || dice > 24) return { damage: "", rest: text };
  return { damage: `${dice}${match[2].length > 1 ? "DD" : "D"}${match[3] ? `${match[3]}${Number(match[4])}` : ""}`, rest: "" };
}

/** A trait as the system's sheet prints it: the name, and its scores in brackets. A free note is its own words. */
function traitText(entry) {
  if (!entry || typeof entry !== "object") return "";
  if (entry.key === "custom") return line(entry.note, 120);
  const key = String(entry.key ?? "");
  const i18n = globalThis.game?.i18n;
  const label = !showsCodes() && i18n?.has?.(`MGT2.Traits.${key}`) ? i18n.localize(`MGT2.Traits.${key}`) : key;
  const scores = (Array.isArray(entry.params) ? entry.params : []).map(param => line(param?.value, 40)).filter(Boolean);
  return line(scores.length ? `${label} (${scores.join(", ")})` : label, 120);
}

/** The distance a weapon reaches, as the system prints it: the figure and its unit; a melee weapon has none. */
function rangeOf(range) {
  if (!range || range.isMelee === true || range.value === null || range.value === undefined || range.value === "") return "";
  const value = Number(range.value);
  return Number.isFinite(value) ? `${value} ${range.unit === "kilometer" ? "km" : "m"}` : "";
}

/** The world's rule that counts magazines; on when the setting cannot be read. */
function countsMagazines() {
  try { return globalThis.game?.settings?.get?.("mgt2", "rule.magazines") !== false; } catch { return true; }
}

function weaponsOf(actor, skillRefs, state, ctx) {
  const counting = countsMagazines();
  const weapons = [];
  for (const item of itemsOf(actor, "weapon")) {
    const ext = extOf(item.id);
    const name = cut(ctx, item.name, MAX.name, item.id);
    if (name === "" || !ext) { if (name === "") ctx.warn("NAME_BLANK", item.id); continue; }
    const weapon = item.system ?? {};
    const effective = weapon.effective ?? weapon;
    const { damage, rest } = damageOf(effective.damage ?? weapon.damage);
    if (rest) ctx.warn("FORMULA_CUSTOM", item.id);
    const traits = [rest, ...[...(effective.traits ?? weapon.traits ?? []), ...(weapon.options ?? [])].map(traitText)].filter(Boolean);
    // The capacity of the round that is loaded, which the system counts against `ammo`; a ship's weapon has none to count.
    const capacity = counting && weapon.scale !== "spacecraft" ? bounded(ctx, item.id, effective.magazine, 0, MAX.magazine) : 0;
    const left = Math.min(capacity, whole(weapon.ammo, 0, capacity, capacity));
    if (capacity > 0 && capacity > left) state.ammo[ext] = capacity - left;
    const total = unitMass(item) * quantityOf(item);
    weapons.push({
      ext, name,
      skill: skillRefs.get(weapon.roll?.skill) ?? "",
      characteristic: code(weapon.roll?.characteristic, CODES, ""),
      melee: weapon.range?.isMelee === true,
      range: cut(ctx, rangeOf(weapon.range), MAX.range, item.id),
      damage,
      magazine: capacity,
      traits: cut(ctx, traits.join(", "), MAX.traits, item.id),
      mass: mass(ctx, item.id, total),
      worn: weapon.equipped === true,
    });
  }
  return capped(weapons, CAPS.weapons, "weapons", ctx, weapon => weapon.worn);
}

function armourOf(actor, ctx) {
  const armour = [];
  for (const item of itemsOf(actor, "armor")) {
    const ext = extOf(item.id);
    const name = cut(ctx, item.name, MAX.name, item.id);
    if (name === "" || !ext) { if (name === "") ctx.warn("NAME_BLANK", item.id); continue; }
    const piece = item.system ?? {};
    const worn = piece.equipped === true;
    // A powered suit that runs carries its own weight: the system's load counts none of it.
    const weightless = worn && piece.powered === true && piece.running === true && unitMass(item) > 0;
    if (weightless) ctx.warn("MASS_ADAPTED", item.id);
    const requires = (Array.isArray(piece.requireSkills) ? piece.requireSkills : []).filter(row => line(row?.name, 100))
      .map(row => `${line(row.name, 100)} ${whole(row.level, 0, MAX.skillLevel)}`).join(" / ");
    armour.push({
      ext, name,
      protection: bounded(ctx, item.id, piece.protection, 0, MAX.protection),
      rads: bounded(ctx, item.id, piece.radiations, 0, MAX.armourRads),
      mass: weightless ? 0 : mass(ctx, item.id, unitMass(item) * quantityOf(item)),
      worn,
      requires: cut(ctx, requires, MAX.requires, item.id),
    });
  }
  return capped(armour, CAPS.armour, "armour", ctx, piece => piece.worn);
}

/**
 * Whether the system's load counts the item: not when it sits in a container, unless the container (the outermost one) is on
 * the character; an accessory fitted to another item follows it.
 */
function countedOf(actor, item, depth = 0) {
  if (depth > 20) return false;
  const host = item.system?.fittedTo ? actor.items?.get?.(item.system.fittedTo) : null;
  if (host && host !== item) return countedOf(actor, host, depth + 1);
  const holderId = item.system?.container?.id;
  if (!holderId) return true;
  const holder = actor.items?.get?.(holderId);
  if (!holder || holder === item) return false;
  return holder.system?.container?.id ? containerOnHand(actor, holder, depth + 1) : holder.system?.onHand === true;
}

function containerOnHand(actor, container, depth) {
  if (depth > 20) return false;
  const outer = actor.items?.get?.(container.system?.container?.id);
  if (!outer || outer === container) return false;
  return outer.system?.container?.id ? containerOnHand(actor, outer, depth + 1) : outer.system?.onHand === true;
}

function itemsOfSheet(actor, ctx) {
  const items = [];
  for (const item of itemsOf(actor, ...INVENTORY_TYPES)) {
    const ext = extOf(item.id);
    const name = cut(ctx, item.name, MAX.name, item.id);
    if (name === "" || !ext) { if (name === "") ctx.warn("NAME_BLANK", item.id); continue; }
    items.push({
      ext, name,
      qty: bounded(ctx, item.id, item.system?.quantity, 0, MAX.qty),
      mass: mass(ctx, item.id, unitMass(item)),
      carried: countedOf(actor, item),
      text: plain(item.system?.description, MAX.itemText, item.id, ctx),
    });
  }
  return capped(items, CAPS.items, "items", ctx, item => item.carried);
}

/* ---- notes ---- */

function notesOf(actor, sys, ctx) {
  const contacts = itemsOf(actor, "contact").map(item => line(item.name, 120)).filter(Boolean).join("\n");
  return {
    contacts: contacts.length > MAX.notes ? (ctx.warn("TEXT_TRUNCATED", "story"), cutText(contacts, MAX.notes)) : contacts,
    biography: plain(sys.biography, MAX.notes, "biography", ctx),
    notes: plain(sys.notes, MAX.notes, "story", ctx),
  };
}

/* ---- the state of play ---- */

function playState(sys, state, ctx) {
  state.rads = bounded(ctx, "state", sys.health?.radiations, 0, MAX.rads);
  state.fatigue = sys.states?.fatigue === true;
  state.firstAid = sys.states?.firstAidUsed === true;
  state.credits = bounded(ctx, "state", sys.finance?.credits, 0, MAX.credits);
  // The world's single pool of hit points: the sheet's free field holds what is left and the pool.
  if (sys.hitsInForce === true) {
    const pool = sys.characteristics?.hits;
    state.hits = { value: bounded(ctx, "state", pool?.value, 0, MAX.hits), max: bounded(ctx, "state", pool?.max, 0, MAX.hits) };
  }
}
