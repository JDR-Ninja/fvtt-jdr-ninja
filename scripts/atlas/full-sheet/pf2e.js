/**
 * Full sheet of a Pathfinder 2e `character`: the sections and the play state of the API contract, read from the PREPARED
 * actor (the Statistic getters, `system` after preparation; the stored ranks, modifiers and maximums are partial). Data
 * paths checked live on pf2e 8.7.2, guarded for the releases since 7.5.0.
 *
 * Starfinder 2e (`sf2e.js`) is this converter with another `variant` (`ctx.variant`): the system is a fork with the same actor
 * shape, so only what the sheet prints differently changes: two more skills, two currencies instead of four coins, eight damage
 * types instead of three, and a strike's magazine (`capacity`, `expend`, and the rounds used in `state.ammoUsed`). Paths checked
 * live on sf2e 1.7.2.
 *
 * The sheet prints sums of its own: attribute + proficiency + item bonus (and the armor for AC). `item` is therefore what
 * makes the sheet's sum equal Foundry's total, whatever the bonus comes from. What play changes and the sheet tracks in its
 * state stays out of every total: the modifiers of active conditions and of a raised shield.
 *
 * The API contract refuses the whole full sheet on one unknown code, one text too long or one list over its cap, so every
 * value goes through a bound here and what changes is told to the GM.
 *
 * Warnings (`CODE:ref`; the ref is an item id, or a path on the sheet where the table says so):
 *
 *   VALUE_CLAMPED     a number passed the sheet's bound and was brought to it (ref: the path, or the item id)
 *   TEXT_TRUNCATED    a text was cut (ref: the item id, or the path)
 *   LIST_CUT          a list passed its cap (ref: the list). `classDc`: the class DC of a second class was left out
 *   NAME_BLANK        a lore without a name was left out
 *   CODE_UNKNOWN      a code the sheet does not know was left out or replaced by the default (ref: the code)
 *   BONUS_FOLDED      the item box of a line holds more than item bonuses: a circumstance or status bonus, an effect in
 *                     play, a variant rule (ref: the path, or the item id of a strike or a spellcasting entry)
 *   BONUS_CLAMPED     that box cannot hold the difference: the sheet's total is not Foundry's (ref: the same)
 *   STRIKE_ADJUSTED   a strike uses another attribute than Strength or Dexterity, another damage type than the three
 *                     physical ones, or damage without a die: the rest is in its bonus or its damage notes
 *   BULK_DIFFERS      the sheet's whole Bulk is not Foundry's (ref: Foundry's), or one of its two limits cannot be made Foundry's:
 *                     they are sent as `bulkBonus` (what a feat or an item adds to the page's 5 and 10 plus Strength, 0 to 99), so
 *                     only a Foundry limit below the page's, or a bonus past 99, leaves them different (ref: `limits`)
 */
import { cutText } from "../converters/text.js";
import { code, extOf, itemsOf, line, list, setOrArray, showsCodes, whole } from "./shared.js";

export const system = "pf2e";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const SPEEDS = ["land", "fly", "swim", "climb", "burrow"];
const SAVES = { fortitude: "con", reflex: "dex", will: "wis" };
const DEFENSES = ["unarmored", "light", "medium", "heavy"];
const ATTACKS = ["simple", "martial", "advanced", "unarmed"];
const SKILLS = {
  acrobatics: "dex", arcana: "int", athletics: "str", crafting: "int", deception: "cha", diplomacy: "cha", intimidation: "cha",
  medicine: "wis", nature: "wis", occultism: "int", performance: "cha", religion: "wis", society: "int", stealth: "dex",
  survival: "wis", thievery: "dex",
};
const DAMAGE_TYPES = { bludgeoning: "B", piercing: "P", slashing: "S" };

/**
 * What differs between the games of the family. A converter of a fork passes its own as `ctx.variant`.
 *   skills        the skills the sheet lists, with their attribute
 *   coins         the currencies of the sheet's purse, from `actor.inventory`
 *   coinMax       the largest purse the site stores
 *   damageTypes   the damage types the sheet has a code for, by the system's slug
 *   magazine      the sheet prints a magazine on a strike (`capacity`, `expend`) and tracks it in the state (`ammoUsed`)
 *   penalised     the skills the page lowers by the armor's check penalty (the four Pathfinder ones, and Piloting in Starfinder)
 */
// The sheet lowers these four by the armor's check penalty.
export const PENALISED = Object.freeze(["acrobatics", "athletics", "stealth", "thievery"]);
export const PF2E = Object.freeze({ system: "pf2e", skills: SKILLS, coins: ["pp", "gp", "sp", "cp"], coinMax: 999999, damageTypes: DAMAGE_TYPES, magazine: false, penalised: PENALISED });
const variantOf = ctx => ctx.variant ?? PF2E;
// A flexible armor spares these two of its check penalty.
const FLEXIBLE_SPARED = ["acrobatics", "athletics"];
// `hearing` and `vision` are everyone's: the sheet lists special senses only.
const BASIC_SENSES = ["hearing", "vision"];
const SENSES = [
  "bloodsense", "darkvision", "echolocation", "electromagnetic-sense", "greater-darkvision", "infrared-vision", "lifesense",
  "low-light-vision", "magicsense", "motion-sense", "scent", "see-invisibility", "spiritsense", "thoughtsense", "tremorsense",
  "truesight", "wavesense",
];
const ACUITIES = ["precise", "imprecise", "vague"];
const DICE = [4, 6, 8, 10, 12];
const FEAT_CATEGORIES = ["ancestry", "class", "skill", "general", "bonus", "ancestryfeature", "classfeature"];
// What recharges on another rhythm (a turn, a week) is cleared by hand on the sheet.
const PERIODS = { day: "day", PT24H: "day", PT1H: "hour", PT10M: "tenMinutes" };
const TRADITIONS = ["arcane", "divine", "occult", "primal"];
const ENTRY_TYPES = ["prepared", "spontaneous", "innate", "focus"];
const CARRY = ["worn", "held", "stowed", "dropped"];
const PHYSICAL = ["weapon", "armor", "shield", "equipment", "consumable", "ammo", "backpack", "book", "treasure"];
const BOOST_LEVELS = ["5", "10", "15", "20"];
const VALUED_CONDITIONS = ["clumsy", "drained", "enfeebled", "frightened", "sickened", "slowed", "stunned", "stupefied"];
const PLAIN_CONDITIONS = [
  "blinded", "concealed", "confused", "controlled", "dazzled", "deafened", "encumbered", "fascinated", "fatigued", "fleeing",
  "grabbed", "hidden", "immobilized", "invisible", "off-guard", "paralyzed", "petrified", "prone", "quickened", "restrained",
  "unconscious", "undetected",
];
// Conditions the state holds in fields of their own.
const OWN_FIELD = ["dying", "wounded", "doomed", "persistent-damage"];

const MAX_NAME = 80;
const MAX_LABEL = 120;
const MAX_LINE = 300;
const MAX_LORE = 40;
const MAX_LANGUAGE = 32;
const MAX_LANGUAGE_NOTES = 200;
const MAX_PERSISTENT = 120;
const MAX_INVESTED = 10;
const CAPS = { senses: 8, languages: 24, lores: 12, strikes: 12, feats: 120, actions: 60, items: 150, spellcasting: 6, spells: 120, rituals: 20 };

// The item the system gives every character for its fist: one fixed id on every actor.
const UNARMED_ID = "xxPF2ExUNARMEDxx";

/** The words this file prints itself, in the site's language; every other label is the system's, in the world's language. */
const WORDS = {
  fr: { ranks: ["Inexpérimenté", "Qualifié", "Expert", "Maître", "Légendaire"], inside: "dans : {0}", bulk: "Encombrement {0}", both: "{0} et {1} L" },
  en: { ranks: ["Untrained", "Trained", "Expert", "Master", "Legendary"], inside: "in: {0}", bulk: "Bulk {0}", both: "{0} and {1} L" },
  es: { ranks: ["No entrenado", "Entrenado", "Experto", "Maestro", "Legendario"], inside: "en: {0}", bulk: "Impedimenta {0}", both: "{0} y {1} L" },
  de: { ranks: ["Ungeübt", "Geübt", "Experte", "Meister", "Legendär"], inside: "in: {0}", bulk: "Last {0}", both: "{0} und {1} L" },
  it: { ranks: ["Non addestrato", "Addestrato", "Esperto", "Maestro", "Leggendario"], inside: "in: {0}", bulk: "Ingombro {0}", both: "{0} e {1} L" },
};

/**
 * The damage formula of each strike, which only an async call gives. The call resolves the modifiers and stops before any
 * roll or message (`getFormula`); the null target keeps the GM's current target out of it. With conditions active the
 * formulas are read from a copy of the actor without them: Enfeebled must not stay in the sheet's damage.
 */
export async function prepare(actor) {
  const formulas = {};
  const copy = withoutConditions(actor);
  for (const { ext, action } of [...blastsOf(copy), ...strikesOf(copy)]) {
    try {
      const formula = await action.damage?.({ getFormula: true, target: { document: null } });
      if (typeof formula === "string") formulas[ext] = formula;
    } catch (error) { console.warn(`jdr-ninja | no damage formula for ${action.label}`, error); }
  }
  return { formulas };
}

function withoutConditions(actor) {
  if (!itemsOf(actor, "condition").length || typeof actor.clone !== "function") return actor;
  try {
    const items = actor.toObject().items.filter(({ type }) => type !== "condition");
    return actor.clone({ items }, { keepId: true });
  } catch { return actor; }
}

export function build(actor, ctx) {
  const data = actor.system ?? {};
  const play = playState(actor);
  const level = bounded(ctx, "identity.level", actor.level ?? data.details?.level?.value, 1, 20, 1);
  const abilities = abilitiesOf(actor, ctx);
  // What the sheet adds up on every line: the numbers as sent, so that `item` makes up for whatever was clamped.
  const sums = { level, mod: ability => abilities[ability]?.mod ?? 0, proficiency: rank => (rank > 0 ? level + 2 * rank : 0) };
  const keyAbility = code(actor.keyAttribute ?? data.details?.keyability?.value, ABILITIES, "str");
  const armor = armorOf(actor, sums, ctx);
  const defenses = ranksOf(data.proficiencies?.defenses, DEFENSES);
  const shieldItem = heldShield(actor);
  const armorClass = armorClassOf(actor, { armor, defenses, sums, play }, ctx);
  const { classDc, total: classDcTotal } = classDcOf(actor, { keyAbility, sums, play }, ctx);
  const inventory = inventoryOf(actor, ctx);
  const spells = spellcastingOf(actor, { sums, play }, ctx);
  const strikeList = list([...blastsOf(actor), ...strikesOf(actor)], CAPS.strikes, "strikes", ctx);
  const feats = list(itemsOf(actor, "feat").filter(item => !item.suppressed), CAPS.feats, "feats", ctx);
  const actions = list(itemsOf(actor, "action").filter(item => !item.suppressed), CAPS.actions, "actions", ctx);

  return {
    identity: {
      level,
      xp: bounded(ctx, "identity.xp", data.details?.xp?.value, 0, 9999),
      ancestry: cut(ctx, actor.ancestry?.name, MAX_NAME, "identity.ancestry"),
      heritage: cut(ctx, actor.heritage?.name, MAX_NAME, "identity.heritage"),
      background: cut(ctx, actor.background?.name, MAX_NAME, "identity.background"),
      class: cut(ctx, actor.class?.name, MAX_NAME, "identity.class"),
      size: code(actor.size ?? data.traits?.size?.value, SIZES, "med"),
      keyAbility,
      deity: cut(ctx, actor.deity?.name, MAX_LINE, "identity.deity"),
    },
    abilities,
    hpMax: bounded(ctx, "hpMax", withoutPlay(data.attributes?.hp, play, data.attributes?.hp?.max), 0, 999),
    bulkBonus: bulkBonusOf(actor, abilities.str?.mod ?? 0, ctx),
    speed: speedOf(actor, play, ctx),
    perception: perceptionOf(actor, { sums, play }, ctx),
    senses: sensesOf(actor, ctx),
    languages: languagesOf(data, ctx),
    saves: {
      ...Object.fromEntries(Object.entries(SAVES).map(([save, ability]) =>
        [save, rankLine(actor.saves?.[save], ability, `saves.${save}`, { sums, play }, ctx)])),
      notes: "",
    },
    ac: { item: armorClass.item },
    defenses,
    attacks: ranksOf(data.proficiencies?.attacks, ATTACKS),
    armor,
    shield: shieldOf(shieldItem, ctx),
    iwr: {
      resistances: defensesLine(data.attributes?.resistances, play, "iwr.resistances", ctx),
      weaknesses: defensesLine(data.attributes?.weaknesses, play, "iwr.weaknesses", ctx),
      immunities: defensesLine(data.attributes?.immunities, play, "iwr.immunities", ctx),
    },
    classDc,
    computed: { ac: whole(armorClass.total, 0, 99), ...(classDcTotal === null ? {} : { classDc: whole(classDcTotal, 0, 99) }) },
    skills: skillsOf(actor, { armor, sums, play }, ctx),
    lores: loresOf(actor, { sums, play }, ctx),
    skillNotes: "",
    attackNotes: attackNotesOf(data, ctx),
    strikes: strikeList.map(strike => ({ ...strikeOf(strike, { sums, play }, ctx), ...(variantOf(ctx).magazine ? magazineOf(strike).sheet : {}) })),
    feats: feats.map(item => featOf(item, actor, ctx)),
    boosts: boostsOf(data),
    actions: actions.map(item => actionOf(item, ctx)),
    items: inventory.items,
    wealthNotes: "",
    spellcasting: spells.entries,
    focus: { max: whole(data.resources?.focus?.max, 0, 3) },
    rituals: ritualsOf(actor, ctx),
    story: storyOf(data, ctx),
    state: stateOf(actor, { play, shieldItem, inventory, spells, counted: [...feats, ...actions], strikes: strikeList }, ctx),
  };
}

/**
 * Perception, with what initiative adds to it: a feat's bonus, or the gap with the skill rolled instead, which the notes name.
 */
function perceptionOf(actor, { sums, play }, ctx) {
  const perception = { ...rankLine(actor.perception, "wis", "perception", { sums, play }, ctx), notes: "" };
  const { mod, statistic } = actor.initiative ?? {};
  if (!Number.isFinite(mod)) return perception;
  const bonus = withoutPlay(statistic?.check, play, mod) - (sums.mod("wis") + sums.proficiency(perception.rank) + perception.item);
  if (bonus) perception.initiative = bounded(ctx, "perception.initiative", bonus, -20, 20);
  const skill = actor.system?.initiative?.statistic;
  if (skill && skill !== "perception") perception.notes = cut(ctx, `${localize("PF2E.InitiativeLabel")}: ${(showsCodes() ? "" : line(statistic?.label, MAX_LINE)) || configLabel("skills", skill)}`, MAX_LINE, "perception");
  return perception;
}

// Totals

/** What is recognised as play: the conditions in force and the raised shield. */
function playState(actor) {
  const active = actor.conditions?.active;
  // Some are not items of the actor: the system adds in memory what another condition brings (Prone: Off-Guard).
  const conditions = (active === undefined ? itemsOf(actor, "condition").filter(item => item.active !== false) : setOrArray(active)).filter(Boolean);
  return { conditions, slugs: new Set(conditions.map(slugOf)) };
}

const slugOf = item => String(item?.slug ?? item?.system?.slug ?? "");

function isPlay(modifier, play) {
  if (modifier.slug === "raised-shield") return true;
  // A condition acts through a rule of its own item. Copies of a modifier without their rule keep the condition's slug.
  const item = modifier.rule?.item;
  return item ? item.type === "condition" : play.slugs.has(modifier.slug);
}

const amount = modifier => Number(modifier.modifier ?? modifier.value) || 0;

/**
 * The modifiers that count once those of play are gone. Taking a condition's penalty out of the total is not enough: it may
 * hide a smaller penalty of the same type. Hence the system's own rule again: the best attribute, every untyped modifier,
 * and the highest bonus and the lowest penalty of each other type.
 */
function settled(modifiers, play) {
  const all = setOrArray(modifiers);
  if (!all.some(modifier => modifier.enabled && isPlay(modifier, play))) return all.filter(modifier => modifier.enabled);
  const kept = [];
  const best = new Map();
  for (const modifier of all) {
    // `ignored` is a modifier whose own conditions are not met; `enabled` is also false for one that does not stack.
    if ((modifier.ignored ?? !modifier.enabled) || isPlay(modifier, play)) continue;
    if (modifier.type === "untyped") { kept.push(modifier); continue; }
    const value = amount(modifier);
    const key = modifier.type === "ability" ? "ability" : `${modifier.type}${value < 0 ? "-" : "+"}`;
    const rival = best.get(key);
    const wins = !rival || (value < 0 && modifier.type !== "ability" ? value < amount(rival) : value > amount(rival));
    if (wins) best.set(key, modifier);
  }
  return [...kept, ...best.values()];
}

const sum = modifiers => modifiers.reduce((total, modifier) => total + amount(modifier), 0);

/** `total`, a value Foundry adds up from `modified.modifiers`, without what play adds to it. */
function withoutPlay(modified, play, total) {
  const modifiers = setOrArray(modified?.modifiers);
  return (Number(total) || 0) + sum(settled(modifiers, play)) - sum(modifiers.filter(modifier => modifier.enabled));
}

/**
 * The number that makes the sheet's sum (`others` + item) equal Foundry's `total`. `itemBonus` is what the box would hold
 * from item bonuses alone.
 */
function itemBox(total, others, itemBonus, ref, ctx) {
  const missing = Math.trunc(total - others);
  const item = whole(missing, -9, 9);
  if (item !== missing) ctx.warn("BONUS_CLAMPED", ref);
  else if (item !== itemBonus) ctx.warn("BONUS_FOLDED", ref);
  return item;
}

const itemBonusOf = modifiers => sum(modifiers.filter(modifier => modifier.type === "item"));

/** A `{ rank, item }` line from one of the system's Statistics (a check: attribute + proficiency + the rest). */
function rankLine(statistic, ability, ref, { sums, play, penalty = 0 }, ctx) {
  const rank = whole(statistic?.rank, 0, 4);
  if (!statistic) return { rank, item: 0 };
  const check = statistic.check ?? statistic;
  const total = withoutPlay(check, play, statistic.mod ?? check.mod ?? statistic.totalModifier);
  const others = sums.mod(ability) + sums.proficiency(rank) + penalty;
  return { rank, item: itemBox(total, others, itemBonusOf(settled(check.modifiers, play)), ref, ctx) };
}

// Attributes, movement, senses

function abilitiesOf(actor, ctx) {
  const stored = actor.system?.abilities ?? {};
  const built = boostedOf(actor.system?.build?.attributes);
  return Object.fromEntries(ABILITIES.map(ability => {
    const mod = bounded(ctx, `abilities.${ability}`, stored[ability]?.mod, -5, 9);
    // The system truncates the half boost away once the modifiers are prepared, so the boosts are counted again. The half
    // is only trusted when the count finds the same modifier (an effect or a manual entry makes them differ).
    const half = built !== null && built[ability] > 0 && !Number.isInteger(built[ability]) && Math.trunc(built[ability]) === mod;
    return [ability, { mod, partial: half }];
  }));
}

/** Each attribute as its boosts build it, half boosts included; null when the GM entered the modifiers by hand. */
function boostedOf(attributes) {
  if (!attributes?.boosts || attributes.manual) return null;
  const mods = Object.fromEntries(ABILITIES.map(ability => [ability, 0]));
  for (const source of ["ancestry", "background", "class", 1, 5, 10, 15, 20]) {
    const boosts = attributes.boosts[source];
    for (const ability of typeof boosts === "string" ? [boosts] : setOrArray(boosts)) {
      if (ability in mods) mods[ability] += mods[ability] >= 4 ? 0.5 : 1;
    }
    if (source === "ancestry") for (const ability of setOrArray(attributes.flaws?.ancestry)) if (ability in mods) mods[ability] -= 1;
  }
  if (attributes.apex in mods) mods[attributes.apex] = Math.max(mods[attributes.apex] + 1, 4);
  return mods;
}

function boostsOf(data) {
  const boosts = data.build?.attributes?.boosts ?? {};
  return Object.fromEntries(BOOST_LEVELS.map(level =>
    [level, [...new Set(setOrArray(boosts[level]).filter(ability => ABILITIES.includes(ability)))].slice(0, 4)]));
}

function speedOf(actor, play, ctx) {
  const speeds = Object.fromEntries(SPEEDS.map(type => {
    // The live statistic keeps each modifier's rule; `system` holds a copy of it.
    const speed = actor.movement?.speeds?.[type] ?? actor.system?.movement?.speeds?.[type];
    const base = Number(speed?.base);
    if (!speed || !setOrArray(speed.modifiers).some(modifier => modifier.enabled && isPlay(modifier, play)) || !Number.isFinite(base)) {
      return [type, bounded(ctx, `speed.${type}`, speed?.value, 0, 999)];
    }
    // Never below 5 feet, as the system counts it: the sum starts again from the base.
    return [type, bounded(ctx, `speed.${type}`, Math.max(5, base + sum(settled(speed.modifiers, play))), 0, 999)];
  }));
  return { ...speeds, notes: "" };
}

function sensesOf(actor, ctx) {
  const senses = actor.perception?.senses ?? actor.system?.perception?.senses;
  const seen = new Map();
  for (const sense of setOrArray(senses?.contents ?? senses)) {
    if (!sense?.type || BASIC_SENSES.includes(sense.type) || seen.has(sense.type)) continue;
    if (!SENSES.includes(sense.type)) { ctx.warn("CODE_UNKNOWN", sense.type); continue; }
    const entry = { type: sense.type };
    // Precise is what a sense without a word about it is; no range, or an endless one, is no limit.
    if (sense.acuity !== "precise" && ACUITIES.includes(sense.acuity)) entry.acuity = sense.acuity;
    if (Number.isFinite(sense.range) && sense.range >= 1) entry.range = whole(sense.range, 1, 999);
    seen.set(sense.type, entry);
  }
  return list(seen.values(), CAPS.senses, "senses", ctx);
}

function languagesOf(data, ctx) {
  const value = [...new Set(setOrArray(data.details?.languages?.value).filter(language => typeof language === "string" && language.trim()))];
  const known = value.filter(language => language.length <= MAX_LANGUAGE || ctx.warn("CODE_UNKNOWN", language));
  return {
    value: list(known, CAPS.languages, "languages", ctx),
    custom: cut(ctx, data.details?.languages?.details, MAX_LANGUAGE_NOTES, "languages.custom"),
  };
}

/**
 * Resistances, weaknesses or immunities on one line, each as the system words it (value and exceptions included). What a
 * condition gives (Blinded: immune to visual effects) is play; its name is all that is kept of where an entry comes from.
 */
function defensesLine(entries, play, ref, ctx) {
  const names = new Set(play.conditions.flatMap(item => [item.name, item._source?.name]));
  const kept = setOrArray(entries).filter(entry => entry && !(entry.source && names.has(entry.source)));
  return cut(ctx, kept.map(entry => (showsCodes() ? [entry.type, entry.value].filter(Boolean).join(" ") : entry.label ?? entry.type)).filter(Boolean).join(", "), MAX_LINE, ref);
}

// Armor, shield, class DC

function ranksOf(proficiencies, keys) {
  return Object.fromEntries(keys.map(key => [key, whole(proficiencies?.[key]?.rank, 0, 4)]));
}

const BLANK_ARMOR = { name: "", category: "unarmored", bonus: 0, dexCap: null, checkPenalty: 0, speedPenalty: 0, strength: 0, penalises: false, flexible: false, group: "", traits: "" };

function armorOf(actor, sums, ctx) {
  const item = actor.wornArmor;
  const ext = extOf(item?.id);
  if (!item || !ext) return { ...BLANK_ARMOR };
  const armor = item.system ?? {};
  const strength = Number.isFinite(armor.strength) ? whole(armor.strength, -5, 9) : null;
  const checkPenalty = whole(armor.checkPenalty, -5, 0);
  // Barding is an animal's, yet nothing stops a character from wearing it.
  const category = String(armor.category ?? "").replace(/-barding$/, "");
  return {
    ext,
    name: line(item.name, MAX_LABEL),
    category: code(category, DEFENSES, "unarmored"),
    // The prepared bonus already counts the potency rune: the stored one is the armor's, and the rune goes to `ac.item`.
    bonus: whole(item._source?.system?.acBonus ?? armor.acBonus, 0, 10),
    dexCap: Number.isFinite(armor.dexCap) ? whole(armor.dexCap, 0, 9) : null,
    checkPenalty,
    speedPenalty: whole(armor.speedPenalty, -20, 0),
    strength: strength ?? 0,
    penalises: checkPenalty < 0 && strength !== null && sums.mod("str") < strength,
    flexible: setOrArray(armor.traits?.value).includes("flexible"),
    group: cut(ctx, configLabel("armorGroups", armor.group), MAX_LINE, ext),
    traits: traitLine(ctx, item, ["armorTraits"]),
  };
}

function armorClassOf(actor, { armor, defenses, sums, play }, ctx) {
  const statistic = actor.armorClass ?? actor.system?.attributes?.ac;
  const modifiers = settled(statistic?.modifiers, play);
  const dexterity = armor.dexCap === null ? sums.mod("dex") : Math.min(sums.mod("dex"), armor.dexCap);
  const others = 10 + dexterity + sums.proficiency(defenses[armor.category]) + armor.bonus;
  if (!statistic) return { total: others, item: 0 };
  const total = withoutPlay(statistic, play, statistic.value);
  return { total, item: itemBox(total, others, itemBonusOf(modifiers) - armor.bonus, "ac", ctx) };
}

function heldShield(actor) {
  const id = actor.system?.attributes?.shield?.itemId;
  return actor.heldShield ?? (id ? actor.items?.get?.(id) : null) ?? null;
}

function shieldOf(item, ctx) {
  const ext = extOf(item?.id);
  if (!ext) return null;
  const { hardness, hp } = item.system ?? {};
  return {
    ext,
    name: line(item.name, MAX_LABEL),
    // The system prepares the bonus of a broken shield as 0; the sheet takes it off by itself, from the hit points.
    bonus: whole(item._source?.system?.acBonus ?? item.system?.acBonus, 0, 5),
    hardness: bounded(ctx, "shield.hardness", item.hardness ?? hardness, 0, 30),
    hpMax: bounded(ctx, "shield.hpMax", hp?.max, 0, 300),
    bt: bounded(ctx, "shield.bt", hp?.brokenThreshold, 0, 300),
  };
}

function classDcOf(actor, { keyAbility, sums, play }, ctx) {
  const statistic = actor.classDC;
  const rank = whole(statistic?.rank, 0, 4);
  const others = Object.values(actor.classDCs ?? {}).filter(dc => dc && dc !== statistic && dc.slug !== statistic?.slug && dc.rank > 0);
  if (others.length) ctx.warn("LIST_CUT", "classDc");
  // The sheet prints no class DC without a proficiency rank.
  if (!statistic || rank === 0) return { classDc: { rank: 0, item: 0 }, total: null };
  const dc = statistic.dc ?? statistic;
  const total = withoutPlay(dc, play, dc.value ?? 10 + (Number(statistic.mod) || 0));
  const item = itemBox(total, 10 + sums.mod(keyAbility) + sums.proficiency(rank), itemBonusOf(settled(dc.modifiers, play)), "classDc", ctx);
  return { classDc: { rank, item }, total };
}

// Skills

function skillsOf(actor, { armor, sums, play }, ctx) {
  const skills = {};
  for (const [slug, ability] of Object.entries(variantOf(ctx).skills)) {
    const spared = armor.flexible && FLEXIBLE_SPARED.includes(slug);
    const penalty = armor.penalises && variantOf(ctx).penalised.includes(slug) && !spared ? armor.checkPenalty : 0;
    const entry = rankLine(actor.skills?.[slug], ability, `skills.${slug}`, { sums, play, penalty }, ctx);
    if (entry.rank !== 0 || entry.item !== 0) skills[slug] = entry;
  }
  return skills;
}

/** A lore is an item and a skill: the skill has the numbers, under the slug of the item's name. */
function loresOf(actor, context, ctx) {
  const statistics = Object.values(actor.skills ?? {}).filter(skill => skill?.lore);
  const lores = [];
  for (const item of itemsOf(actor, "lore")) {
    const name = cut(ctx, item.name, MAX_LORE, item.id);
    if (!name) { ctx.warn("NAME_BLANK", item.id); continue; }
    const statistic = statistics.find(({ itemId }) => itemId && itemId === item.id)
      ?? statistics.find(({ slug }) => slug && slug === slugOf(item)) ?? statistics.find(({ label }) => label === item.name);
    const entry = statistic ? rankLine(statistic, "int", item.id, context, ctx) : { rank: whole(item.system?.proficient?.value, 0, 4), item: 0 };
    lores.push({ ext: extOf(item.id), name, ...entry });
  }
  return list(lores.filter(({ ext }) => ext), CAPS.lores, "lores", ctx);
}

// Strikes

/** The proficiencies beside the four categories (a weapon group, one weapon, a class's own list), as « label (rank) ». */
function attackNotesOf(data, ctx) {
  const { ranks } = WORDS[ctx.locale];
  const notes = Object.entries(data.proficiencies?.attacks ?? {}).filter(([key, entry]) => !ATTACKS.includes(key) && entry?.rank > 0 && entry.visible !== false)
    .map(([key, entry]) => {
      const [, kind, slug] = /^weapon-(group|base)-(.+)$/.exec(key) ?? [];
      const label = kind === "group" ? configLabel("weaponGroups", slug)
        : kind === "base" ? configLabel("baseWeaponTypes", slug, "baseShieldTypes") : localize(entry.label ?? key);
      return `${label} (${ranks[whole(entry.rank, 0, 4)]})`;
    });
  return cut(ctx, notes.join(", "), MAX_LINE, "attackNotes");
}

/**
 * Every strike the sheet of Foundry lists, in its order (what is in hand first), each with its other usages after it: a
 * dagger is struck with and thrown. One item may give several strikes, so the reference is the item's id, then the usage,
 * then the strike's slug.
 */
function strikesOf(actor) {
  const taken = new Set();
  const strikes = [];
  const add = (action, usage) => {
    const item = action?.item;
    const slug = String(action?.slug ?? item?.slug ?? "strike");
    const id = !item?.id || item.id === UNARMED_ID ? (item?.category === "unarmed" ? "unarmed" : slug) : item.id;
    const base = usage ? `${id}.${usage}` : id;
    const ext = [base, `${base}.${slug}`, ...Array.from({ length: 20 }, (_, index) => `${base}.${slug}.${index + 2}`)]
      .find(candidate => extOf(candidate) && !taken.has(candidate));
    if (!ext) return;
    taken.add(ext);
    strikes.push({ ext, action, item });
  };
  const isStrike = usage => (usage?.type ?? "strike") === "strike";
  for (const action of setOrArray(actor.system?.actions)) {
    if (!action || action.visible === false) continue;
    const usages = setOrArray(action.altUsages);
    // Starfinder's area and automatic fire are no strikes. A weapon that is also struck with has that strike as another usage
    // of its area-fire action (a scattergun, a flamethrower): it is the weapon's own strike, so it takes the weapon's reference.
    const main = isStrike(action) ? action : usages.find(isStrike);
    if (!main) continue;
    add(main, null);
    for (const usage of usages.filter(usage => usage !== main && isStrike(usage))) add(usage, usage?.item?.altUsageType ?? (usage?.item?.isThrown ? "thrown" : "melee"));
  }
  return [...strikes.filter(({ action }) => action.ready !== false), ...strikes.filter(({ action }) => action.ready === false)];
}

/**
 * A kineticist's Elemental Blasts, which the system keeps apart from the strikes: a melee and a ranged line per element,
 * in the shape of its strikes. Empty for anyone else.
 */
function blastsOf(actor) {
  const ElementalBlast = globalThis.game?.pf2e?.ElementalBlast;
  if (typeof ElementalBlast !== "function" || !actor.flags?.pf2e?.kineticist) return [];
  try {
    const blast = new ElementalBlast(channeling(actor));
    return setOrArray(blast.configs).filter(config => config.ready && extOf(config.item?.id)).flatMap(config => ["melee", "ranged"].map(way => {
      const { check, rank } = config.statistic ?? {};
      const damageType = (config.damageTypes.find(({ selected }) => selected) ?? config.damageTypes[0])?.value ?? "untyped";
      const total = number => Number(String(number ?? "").replace("\u2212", "-")) || 0;
      const reach = way === "ranged" ? config.range?.increment ?? config.range?.max ?? 0 : 0;
      return {
        ext: `${config.item.id}.${config.element}.${way}`,
        action: {
          label: localize(config.label), modifiers: check?.modifiers, totalModifier: total(config.maps?.[way]?.map0), options: Number.isInteger(rank) ? [`item:proficiency:rank:${rank}`] : [],
          damage: () => untargeted(() => blast.damage({ element: config.element, damageType, melee: way === "melee", outcome: "success", getFormula: true })),
        },
        item: {
          id: config.item.id, isMelee: way === "melee", range: { increment: reach },
          system: { traits: { value: [...setOrArray(config.item.system?.traits?.value), config.element] }, damage: { dice: 1, die: `d${config.dieFaces}`, damageType } },
        },
      };
    }));
  } catch (error) {
    console.warn("jdr-ninja | the elemental blasts could not be read", error);
    return [];
  }
}

/**
 * The kineticist with its kinetic aura, without which the system has no blast to show: a copy in memory when it is off, so
 * that the sheet has the same blasts in and out of a fight.
 */
function channeling(actor) {
  if (actor.rollOptions?.all?.["self:effect:kinetic-aura"] || typeof actor.clone !== "function") return actor;
  const aura = { _id: "jdrNinjaKinAura0", type: "effect", name: "Kinetic Aura", system: { slug: "effect-kinetic-aura" } };
  return actor.clone({ items: [...actor.toObject().items, aura] }, { keepId: true });
}

/**
 * A blast takes no target option and reads the GM's first one as soon as it is called: that one read finds none. The
 * targets themselves do not change, and their own `first` is back before anything else runs.
 */
function untargeted(call) {
  const targets = globalThis.game?.user?.targets;
  if (!targets) return call();
  Object.defineProperty(targets, "first", { value: () => undefined, configurable: true });
  try { return call(); } finally { delete targets.first; }
}

function strikeOf({ ext, action, item }, { sums, play }, ctx) {
  const weapon = item?.system ?? {};
  const modifiers = settled(action.modifiers, play);
  const traits = setOrArray(weapon.traits?.value);
  const range = rangeOf(item);
  const attribute = modifiers.find(modifier => modifier.type === "ability");
  const used = attribute?.ability ?? attribute?.slug;
  const ability = code(used, ["str", "dex"], range > 0 ? "dex" : "str");
  const proficiency = modifiers.find(modifier => modifier.type === "proficiency");
  const rank = strikeRank(action, proficiency, sums);
  const total = withoutPlay(action, play, action.totalModifier);
  let adjusted = Boolean(used) && used !== ability;
  const bonus = itemBox(total, sums.mod(ability) + sums.proficiency(rank), itemBonusOf(modifiers) + (adjusted ? amount(attribute) - sums.mod(ability) : 0), ext, ctx);

  const damage = damageOf(ctx.prepared?.formulas?.[ext], weapon.damage, variantOf(ctx).damageTypes);
  // Without its formula (a homebrew strike that fails), only the weapon's own dice are known.
  if (damage.adjusted || (ctx.prepared && !ctx.prepared.formulas?.[ext])) adjusted = true;
  if (adjusted) ctx.warn("STRIKE_ADJUSTED", ext);
  // Agile lowers the penalty of the next attacks by one; the prepared penalty also knows the rules that grant it.
  const second = Number(setOrArray(action.variants)[1]?.penalty);
  return {
    ext,
    // The fist is the system's own item, named in each GM's language.
    name: showsCodes() && item?.id === UNARMED_ID ? UNARMED_ID : line(action.label ?? item?.name, MAX_LABEL),
    ability,
    rank,
    item: bonus,
    agile: second === -4 || (!Number.isFinite(second) && traits.includes("agile")),
    ranged: range > 0,
    range,
    dice: damage.dice,
    die: damage.die,
    bonus: bounded(ctx, ext, damage.bonus, -9, 99),
    ...(damage.type ? { damageType: damage.type } : {}),
    damageNotes: cut(ctx, damage.notes, MAX_LINE, ext),
    traits: traitLine(ctx, item, ["weaponTraits", "npcAttackTraits", "actionTraits"], ext),
  };
}

/**
 * A strike's magazine in Starfinder, as the system's own sheet reads it (`action.ammunition`, built from the ammunition loaded
 * in the weapon: its `subitems`). The weapon's `system.ammo.capacity` is not always a number of rounds: a weapon fed by a
 * magazine (a battery, a chem tank) holds ONE magazine, so its capacity is 1 and the rounds are the magazine's own `uses`.
 * The sheet's capacity is therefore the loaded magazines' maximum for such a weapon, and the weapon's capacity for the others,
 * where the rounds are the quantity of each loaded stack. `used` is what the page tracks (what is left is capacity - used).
 * A magazine weapon with nothing loaded has no capacity to show: 0, which is a sheet without a magazine line. A weapon with
 * its ammunition built in (the Boom Shot) loads nothing and consumes nothing: Foundry counts no round for it, so none is used.
 */
function magazineOf({ action, item }) {
  const expend = whole(item?.system?.expend, 1, 99, 1);
  const ammunition = action?.ammunition;
  const loaded = setOrArray(ammunition?.loaded);
  const magazine = Boolean(globalThis.CONFIG?.PF2E?.ammoTypes?.[item?.system?.ammo?.baseType]?.magazine);
  const left = loaded.reduce((all, { quantity }) => all + Math.max(Number(quantity) || 0, 0), 0);
  const capacity = whole(magazine ? loaded.reduce((all, { max }) => all + Math.max(Number(max) || 0, 0), 0) : ammunition?.capacity, 0, 999);
  const counted = capacity > 0 && item?.system?.ammo?.builtIn !== true;
  return { sheet: { capacity, expend }, used: counted ? whole(capacity - left, 0, capacity) : 0 };
}

/** The range increment in feet (the maximum for what has none), 0 for a melee strike. */
function rangeOf(item) {
  if (!item || item.isMelee === true) return 0;
  return whole(item.range?.increment ?? item.range?.max ?? item.system?.range?.increment ?? item.system?.range, 0, 999);
}

/**
 * The strike's own rank: a weapon mastery or a deity's favored weapon can raise it above its category's. The roll options
 * say it; the modifier only adds it up, with the level or without it.
 */
function strikeRank(action, proficiency, sums) {
  for (const option of setOrArray(action.options)) {
    const [, rank] = /^item:proficiency:rank:(\d)$/.exec(option) ?? [];
    if (rank) return whole(rank, 0, 4);
  }
  const [, labelled] = /ProficiencyLevel(\d)$/.exec(proficiency?.label ?? "") ?? [];
  if (labelled) return whole(labelled, 0, 4);
  const value = proficiency ? amount(proficiency) : 0;
  return value > 0 ? whole((value - sums.level) / 2, 0, 4) : 0;
}

/**
 * A damage formula (« 2d8 + 4 slashing », « (2d8 + 4) slashing + 1d6 fire ») as the sheet's boxes: the first die of the
 * first damage, its flat bonus, and every other term in the notes, in the world's words. Without a formula, the weapon's
 * own dice. The type is the formula's, which a rule may have changed, else the weapon's.
 */
export function damageOf(formula, weapon, types = DAMAGE_TYPES) {
  let type = types[weapon?.damageType] ?? null;
  const own = { dice: whole(weapon?.dice, 1, 9, 1), die: code(Number(/\d+/.exec(weapon?.die ?? "")?.[0]), DICE, 4), bonus: 0, notes: "", type, adjusted: false };
  const text = typeof formula === "string" ? formula.trim() : "";
  if (!text) return own;

  const terms = termsOf(text);
  const end = terms.findIndex(({ label }) => label);
  const main = terms.slice(0, end < 0 ? terms.length : end + 1).flatMap(term => (term.inner ? termsOf(term.inner, term.sign) : [{ ...term, label: "" }]));
  const label = end < 0 ? "" : terms[end].label;
  const named = damageTypeNamed(label, types);
  if (named) type = types[named] ?? null;
  const found = { dice: 0, die: 0, bonus: 0 };
  const rest = [];
  for (const { sign, body, label: own } of main) {
    const [, count, faces] = /^(\d*)d(\d+)$/.exec(body) ?? [];
    if (faces && !own && !found.die && sign > 0 && DICE.includes(Number(faces)) && Number(count || 1) <= 9) Object.assign(found, { dice: Number(count || 1), die: Number(faces) });
    else if (/^\d+$/.test(body) && !own) found.bonus += sign * Number(body);
    else rest.push({ sign, text: own ? `${body} ${own}` : label ? `${body} ${label}` : body });
  }
  // No die to show (a blowgun deals 1), or a term this file cannot read: the sheet's boxes keep the weapon's own die and
  // the notes hold the formula whole.
  if (!found.die) return { ...own, notes: text, adjusted: true };
  for (const { sign, body, inner, label: own } of terms.slice(main.length && end >= 0 ? end + 1 : terms.length)) {
    rest.push({ sign, text: [inner ? `(${inner})` : body, own].filter(Boolean).join(" ") });
  }
  const notes = rest.map(({ sign, text: term }) => `${sign < 0 ? "- " : "+ "}${term}`).join(" ");
  // The sheet only has the types of its variant (the three physical ones in Pathfinder): another one is written out.
  return { ...found, type, notes: [type ? "" : label, notes].filter(Boolean).join(" "), adjusted: !type };
}

/** The code of the damage type a formula names in the system's words, or null for anything else. */
function damageTypeNamed(label, types) {
  const wanted = label.toLocaleLowerCase();
  const codes = new Set([...Object.keys(types), ...Object.keys(globalThis.CONFIG?.PF2E?.damageTypes ?? {})]);
  return wanted ? [...codes].find(slug => slug === wanted || configLabel("damageTypes", slug).toLocaleLowerCase() === wanted) ?? null : null;
}

/** The terms of a formula that no parenthesis holds: `{ sign, body, inner, label }`, `inner` being what the parentheses hold. */
function termsOf(formula, sign = 1) {
  const terms = [];
  let depth = 0;
  let start = 0;
  let current = sign;
  const push = end => {
    const term = formula.slice(start, end).trim();
    if (!term) return;
    const [, inner, after] = /^\((.*)\)\s*([^()]*)$/.exec(term) ?? [];
    const [, body, label] = /^(\d*d\d+\S*|\d+)(?:\s+(.*))?$/.exec(term) ?? [];
    terms.push(inner !== undefined ? { sign: current, body: "", inner, label: after.trim() } : { sign: current, body: body ?? term, label: (label ?? "").trim() });
  };
  for (let index = 0; index < formula.length; index += 1) {
    if (formula[index] === "(") depth += 1;
    else if (formula[index] === ")") depth -= 1;
    else if (depth === 0 && /^ [+-] /.test(formula.slice(index, index + 3))) {
      push(index);
      current = formula[index + 1] === "-" ? -sign : sign;
      start = index + 3;
      index += 2;
    }
  }
  push(formula.length);
  return terms;
}

// Feats and actions

function featOf(item, actor, ctx) {
  // A feature shared by many classes has them all as traits: only the character's own says something here.
  const classes = globalThis.CONFIG?.PF2E?.classTraits ?? {};
  const own = actor.class?.slug ?? actor.class?.system?.slug;
  const all = setOrArray(item.system?.traits?.value);
  const traits = all.includes(own) ? all.filter(trait => !Object.hasOwn(classes, trait) || trait === own) : all;
  return {
    ext: item.id,
    name: line(item.name, MAX_LABEL),
    category: code(item.category ?? item.system?.category, FEAT_CATEGORIES, "bonus"),
    level: featLevel(item),
    cost: costOf(item),
    traits: traitLine(ctx, item, ["featTraits", "actionTraits"], item.id, traits),
    text: ctx.text(item.system?.description?.value, { ref: item.id }),
    counter: counterOf(item, ctx),
  };
}

/** The level the feat was taken at: its slot's (`class-2`), or the one of the feat that granted it; a feature's is its own. */
function featLevel(item) {
  const [, slot] = /^[a-z][a-z0-9-]*-(\d{1,2})$/.exec(item.system?.location ?? "") ?? [];
  return whole(slot ?? item.system?.level?.taken ?? item.system?.level?.value, 1, 20, 1);
}

function actionOf(item, ctx) {
  const traits = setOrArray(item.system?.traits?.value);
  return {
    ext: item.id,
    name: line(item.name, MAX_LABEL),
    kind: ["exploration", "downtime"].find(kind => traits.includes(kind)) ?? "encounter",
    cost: costOf(item),
    traits: traitLine(ctx, item, ["actionTraits"]),
    // The system has no field for it: the trigger is the first line of the description.
    trigger: "",
    text: ctx.text(item.system?.description?.value, { ref: item.id }),
    counter: counterOf(item, ctx),
  };
}

function costOf(item) {
  const type = item.system?.actionType?.value;
  if (type === "action") return String(whole(item.system?.actions?.value, 1, 3, 1));
  return code(type, ["reaction", "free"], "passive");
}

function counterOf(item, ctx) {
  const limit = limitOf(item);
  return limit && { max: bounded(ctx, item.id, limit.max, 1, 20), per: limit.per };
}

/**
 * What limits a feat or an action, `{ max, value (what is left), per }`: its frequency, failing that the resource its rule
 * gives the character. A resource made of items (the versatile vials) is counted by their quantity in the inventory.
 */
function limitOf(item) {
  const frequency = item.system?.frequency;
  if (Number(frequency?.max) >= 1) return { max: frequency.max, value: frequency.value, per: PERIODS[frequency.per] ?? "none" };
  const [key, rule] = Object.entries(item.actor?.synthetics?.resources ?? {}).find(([, given]) => given?.item?.id === item.id && !given.itemUUID) ?? [];
  // Several feats can raise one pool: the actor has its total, each rule only its own share.
  const pool = item.actor?.system?.resources?.[key] ?? rule;
  return Number(pool?.max) >= 1 ? { max: pool.max, value: pool.value, per: rule.renew === false ? "none" : "day" } : null;
}

// Inventory

function inventoryOf(actor, ctx) {
  const contents = actor.inventory?.contents;
  const all = contents ? itemsOf({ items: contents }) : itemsOf(actor, ...PHYSICAL);
  const physical = all.filter(item => extOf(item.id) && !(item.isCoinage ?? (item.type === "treasure" && item.system?.category === "coin")));
  const byId = new Map(physical.map(item => [item.id, item]));
  const total = carriedBulk(actor, physical, byId);
  const weights = bulkOf(physical, byId, total);
  const kept = list(physical, CAPS.items, "items", ctx);
  const items = kept.map(item => {
    const container = byId.get(item.system?.containerId);
    const { sent, note } = weights.get(item.id);
    const words = WORDS[ctx.locale];
    const notes = [container ? fill(words.inside, container.name) : "", note === null ? "" : fill(words.bulk, bulkWords(note, words))];
    return {
      ext: item.id,
      name: line(item.name, MAX_LABEL),
      qty: bounded(ctx, item.id, item.quantity ?? item.system?.quantity, 0, 9999),
      bulk: bulkCode(sent),
      carry: carryOf(item, byId),
      investable: investable(item),
      consumable: item.type === "consumable" || item.type === "ammo",
      notes: cut(ctx, notes.filter(Boolean).join(", "), MAX_LINE, item.id),
    };
  });
  compareBulk(actor, items, total, ctx);
  return { items, kept };
}

const fill = (phrase, ...values) => values.reduce((text, value, index) => text.replace(`{${index}}`, () => String(value ?? "")), phrase);

/** Null marks an item that is never invested; an unidentified one does not show the trait that says so. */
function investable(item) {
  if (item.isIdentified === false) return false;
  return typeof (item.isInvested ?? item.system?.equipped?.invested) === "boolean";
}

/** Where an item is carried. What sits in a container is stowed, and is on the ground with it. */
function carryOf(item, byId) {
  const own = item.system?.equipped?.carryType;
  for (let holder = item, depth = 0; holder && depth < 10; holder = byId.get(holder.system?.containerId), depth += 1) {
    if (holder.system?.equipped?.carryType === "dropped") return "dropped";
  }
  const container = byId.get(item.system?.containerId);
  if (container && container.system?.stowing !== false) return "stowed";
  // Attached to another item, installed or implanted: on the character.
  return code(own, CARRY, "worn");
}

/** Foundry's Bulk in tenths, or null. It still counts what lies on the ground, which the sheet leaves out. */
function carriedBulk(actor, items, byId) {
  const total = actor.inventory?.bulk?.value?.toLightUnits?.();
  if (!Number.isFinite(total)) return null;
  const dropped = items.filter(item => !byId.has(item.system?.containerId) && carryOf(item, byId) === "dropped");
  return dropped.reduce((left, item) => left - (item.bulk?.toLightUnits?.() ?? 0), total);
}

/** A quantity of Bulk in tenths: 1 is light. */
const tenths = value => Math.round(Math.max(Number(value) || 0, 0) * 10);

/**
 * The Bulk of one unit of each item, in tenths, such that the sheet's plain sum (Bulk by quantity, whatever the container)
 * comes to Foundry's total. Two rules stand between them: a container takes off the first Bulk it holds (a worn backpack: 2),
 * and ammunition counts by the ten. What they absorb is sent as 0, with its real Bulk in the notes (`note`, in tenths).
 * `total` is Foundry's (`carriedBulk`): what ammunition is short of it is made up by giving its Bulk back to something a container took off.
 */
function bulkOf(items, byId, total) {
  const weights = new Map(items.map(item => {
    const { value, per = 1 } = item.system?.bulk ?? {};
    const quantity = whole(item.quantity ?? item.system?.quantity, 0, 9999);
    // The whole stack as Foundry counts it, so that the item's and the character's sizes are settled.
    const stack = item.type === "backpack" || !quantity ? null : item.bulk?.toLightUnits?.();
    const unit = per === 1 && Number.isFinite(stack) ? stack / quantity : tenths(value);
    const grouped = per > 1 && unit > 0;
    return [item.id, { quantity, unit: grouped ? 0 : unit, sent: grouped ? 0 : unit, note: grouped ? (Number.isFinite(stack) ? stack : unit) || null : null }];
  }));
  const depthOf = item => { let depth = 0; for (let holder = byId.get(item.system?.containerId); holder && depth < 10; holder = byId.get(holder.system?.containerId)) depth += 1; return depth; };
  const isInside = (item, container) => { for (let holder = byId.get(item.system?.containerId), depth = 0; holder && depth < 10; holder = byId.get(holder.system?.containerId), depth += 1) if (holder === container) return true; return false; };
  // The innermost containers first: an outer one only takes off what is left.
  for (const container of items.filter(item => item.type === "backpack").sort((a, b) => depthOf(b) - depthOf(a))) {
    let room = container.bulkIgnored?.toLightUnits?.() ?? (container.system?.stowing === false ? 0 : tenths(container.system?.bulk?.ignored));
    const held = items.filter(item => isInside(item, container)).map(item => weights.get(item.id)).filter(({ quantity, sent }) => quantity * sent > 0);
    for (const weight of held.sort((a, b) => b.quantity * b.sent - a.quantity * a.sent)) {
      if (weight.quantity * weight.sent > room) continue;
      room -= weight.quantity * weight.sent;
      weight.note = weight.unit;
      weight.sent = 0;
    }
  }
  const counted = items.filter(item => carryOf(item, byId) !== "dropped").map(item => weights.get(item.id));
  let missing = (Number(total) || 0) - counted.reduce((all, { quantity, sent }) => all + quantity * sent, 0);
  for (const weight of counted.filter(({ unit, sent }) => unit > sent).sort((a, b) => b.quantity * b.unit - a.quantity * a.unit)) {
    if (weight.quantity * weight.unit > missing) continue;
    missing -= weight.quantity * weight.unit;
    weight.sent = weight.unit;
    weight.note = null;
  }
  return weights;
}

/** The sheet's Bulk: « 0 », « L » or a whole number. Any other fraction is light below 1 and its whole part above. */
function bulkCode(units) {
  if (units < 1) return "0";
  return units < 10 ? "L" : String(whole(units / 10, 1, 50));
}

function bulkWords(units, words) {
  const light = Math.round(units % 10);
  const normal = Math.floor(units / 10);
  if (!normal) return light === 1 ? "L" : `${light} L`;
  return light ? fill(words.both, normal, light) : String(normal);
}

/**
 * What a feat or an item adds to the two Bulk limits: Foundry's limits minus the page's own (5 and 10 plus the Strength modifier
 * as sent). The page adds it to its limits, so they come out Foundry's. A limit below the page's cannot be reached by an
 * addition: the part is 0 and the limits are said to differ; a part past 99 is brought to the bound (`VALUE_CLAMPED`) and they differ too.
 */
function bulkBonusOf(actor, strength, ctx) {
  const bulk = actor.inventory?.bulk ?? {};
  let differs = false;
  const part = (foundry, base, path) => {
    const gap = whole(foundry, -Infinity, Infinity, null);
    if (gap === null) return 0;
    const extra = gap - base;
    if (extra < 0) differs = true;
    const kept = bounded(ctx, path, Math.max(extra, 0), 0, 99);
    if (kept !== extra) differs = true;
    return kept;
  };
  const bonus = { encumbered: part(bulk.encumberedAfter, 5 + strength, "bulkBonus.encumbered"), max: part(bulk.max, 10 + strength, "bulkBonus.max") };
  if (differs) ctx.warn("BULK_DIFFERS", "limits");
  return bonus;
}

function compareBulk(actor, items, total, ctx) {
  if (total === null) return;
  const units = { 0: 0, L: 1 };
  const printed = items.filter(({ carry }) => carry !== "dropped").reduce((all, { bulk, qty }) => all + (units[bulk] ?? Number(bulk) * 10) * qty, 0);
  const carried = Math.floor(total / 10);
  if (Math.floor(printed / 10) !== carried) ctx.warn("BULK_DIFFERS", String(carried));
}

// Spellcasting

const isCantrip = spell => spell.isCantrip ?? setOrArray(spell.system?.traits?.value).includes("cantrip");
const isRitual = spell => spell.isRitual ?? Boolean(spell.system?.ritual);

/** The entries with their spells, and what is spent of each: `slots` by entry, `casts` by spell. */
function spellcastingOf(actor, context, ctx) {
  const all = itemsOf(actor, "spell").filter(spell => extOf(spell.id));
  const slots = {};
  const casts = {};
  const usable = itemsOf(actor, "spellcastingEntry").filter(entry => {
    const type = entry.system?.prepared?.value;
    // The rituals have a list of their own, and the wands and scrolls of the pack are among the items.
    if (!extOf(entry.id) || ["ritual", "items"].includes(type)) return false;
    return ENTRY_TYPES.includes(type) || ctx.warn("CODE_UNKNOWN", String(type));
  });
  const entries = list(usable, CAPS.spellcasting, "spellcasting", ctx).map(entry => {
    const held = all.filter(spell => spell.system?.location?.value === entry.id && !isRitual(spell));
    const stored = entry.system.prepared.value;
    // A flexible caster prepares a collection and casts it from common slots: the sheet's spontaneous entry, where a
    // signature spell is one of the collection.
    const type = stored === "prepared" && (entry.isFlexible ?? entry.system.prepared.flexible) ? "spontaneous" : stored;
    const counts = {};
    if (type === "prepared" || type === "spontaneous") {
      for (let rank = 0; rank <= 10; rank += 1) {
        const slot = entry.system.slots?.[`slot${rank}`];
        const max = bounded(ctx, entry.id, slot?.max, 0, 9);
        if (max > 0) counts[rank] = max;
        const spent = type === "spontaneous" && rank > 0 ? max - whole(slot?.value, 0, max, max) : 0;
        if (spent > 0) (slots[entry.id] ??= {})[rank] = spent;
      }
    }
    const lines = type === "prepared" ? held.flatMap(spell => preparedLines(spell, entry, casts)) : held.map(spell => knownLine(spell, type, casts));
    const ability = code(entry.attribute ?? entry.system.ability?.value, ABILITIES, "cha");
    const tradition = entry.tradition ?? entry.system.tradition?.value;
    if (!TRADITIONS.includes(tradition)) ctx.warn("CODE_UNKNOWN", String(tradition || entry.id));
    return {
      ext: entry.id,
      name: line(entry.name, MAX_LABEL),
      tradition: code(tradition, TRADITIONS, "arcane"),
      type,
      ability,
      ...rankLine(entry.statistic ?? { rank: entry.system.proficiency?.value, mod: context.sums.mod(ability) + context.sums.proficiency(whole(entry.system.proficiency?.value, 0, 4)) }, ability, entry.id, context, ctx),
      slots: counts,
      spells: list(lines, CAPS.spells, "spells", ctx).map(({ spell, ...rest }) => ({
        ...rest,
        name: line(spell.name, MAX_LABEL),
        cost: line(spell.system?.time?.value, MAX_LINE),
        traits: traitLine(ctx, spell, ["spellTraits"]),
        text: ctx.text(spell.system?.description?.value, { ref: spell.id }),
      })),
    };
  });
  // A spell cut from a list takes what was cast of it along.
  const sent = new Set(entries.flatMap(entry => entry.spells.map(({ ext }) => ext)));
  return { entries, slots, casts: Object.fromEntries(Object.entries(casts).filter(([ext]) => sent.has(ext))) };
}

/** A cantrip is rank 0 on the sheet; Foundry stores 1 and prepares the rank it is heightened to. */
const baseRank = spell => (isCantrip(spell) ? 0 : whole(spell.baseRank ?? spell.system?.level?.value, 1, 10, 1));

/**
 * A prepared spell: one line per rank it is prepared at, since the sheet counts a rank's preparations from its lines. The
 * line of its own rank has the item's id, the heightened ones add the rank. Not prepared, it is a line with none.
 */
function preparedLines(spell, entry, casts) {
  const own = baseRank(spell);
  const ranks = new Map();
  for (let rank = 0; rank <= 10; rank += 1) {
    const places = Object.values(entry.system.slots?.[`slot${rank}`]?.prepared ?? {}).filter(place => place?.id === spell.id);
    if (places.length) ranks.set(rank, { prepared: whole(places.length, 0, 9), spent: places.filter(({ expended }) => expended).length });
  }
  if (!ranks.size) return [{ spell, ext: spell.id, rank: own, prepared: 0, signature: false }];
  return [...ranks].map(([rank, { prepared, spent }]) => {
    const ext = rank === own ? spell.id : `${spell.id}.r${rank}`;
    // Cantrips are never spent.
    if (spent > 0 && rank > 0) casts[ext] = Math.min(spent, prepared);
    return { spell, ext, rank, prepared, signature: false };
  });
}

function knownLine(spell, type, casts) {
  const location = spell.system?.location ?? {};
  // A focus spell heightens by itself with the level: `rank` is the one it is cast at.
  const rank = isCantrip(spell) ? baseRank(spell) : whole(spell.rank ?? location.heightenedLevel ?? spell.system?.level?.value, 1, 10, 1);
  const entry = { spell, ext: spell.id, rank, prepared: 0, signature: type === "spontaneous" && rank > 0 && location.signature === true };
  const max = type === "innate" && rank > 0 && !spell.atWill ? whole(location.uses?.max, 0, 9) : 0;
  if (max > 0) {
    entry.uses = max;
    const spent = max - whole(location.uses.value, 0, max, max);
    if (spent > 0) casts[spell.id] = spent;
  }
  return entry;
}

function ritualsOf(actor, ctx) {
  const rituals = itemsOf(actor, "spell").filter(spell => extOf(spell.id) && isRitual(spell));
  return list(rituals, CAPS.rituals, "rituals", ctx).map(spell => ({
    ext: spell.id,
    name: line(spell.name, MAX_LABEL),
    rank: whole(spell.baseRank ?? spell.system?.level?.value, 1, 10, 1),
    cost: line(spell.system?.time?.value, MAX_LINE),
  }));
}

// Story

function storyOf(data, ctx) {
  const details = data.details ?? {};
  const biography = details.biography ?? {};
  const short = (value, key) => cut(ctx, setOrArray(value).length ? value.filter(Boolean).join("; ") : value, MAX_LINE, `story.${key}`);
  const rich = (value, key, max) => ctx.text(value, { max, ref: `story.${key}` });
  const fromDetails = ["ethnicity", "nationality", "age", "gender", "height", "weight"];
  const typed = ["attitude", "edicts", "anathema", "likes", "dislikes", "catchphrases"];
  return {
    ...Object.fromEntries(fromDetails.map(key => [key, short(details[key]?.value, key)])),
    birthplace: short(biography.birthPlace, "birthplace"),
    ...Object.fromEntries(typed.map(key => [key, short(biography[key], key)])),
    // Formatted text in Foundry, a short box on the sheet.
    ...Object.fromEntries(["allies", "enemies", "organizations"].map(key => [key, rich(biography[key], key, MAX_LINE)])),
    ...Object.fromEntries(["appearance", "campaignNotes", "backstory"].map(key => [key, rich(biography[key], key, 8000)])),
  };
}

// Play state

function stateOf(actor, { play, shieldItem, inventory, spells, counted, strikes }, ctx) {
  const variant = variantOf(ctx);
  const { attributes = {}, resources = {} } = actor.system ?? {};
  const counters = {};
  for (const item of counted) {
    const max = counterOf(item, { warn() {} })?.max ?? 0;
    const spent = max - whole(limitOf(item)?.value, 0, max, max);
    if (spent > 0) counters[item.id] = spent;
  }
  const purse = actor.inventory?.currency ?? actor.inventory?.coins ?? {};
  const invested = inventory.kept.filter(item => investable(item) && (item.isInvested ?? item.system?.equipped?.invested) === true);
  return {
    hp: whole(attributes.hp?.value, 0, 999),
    temp: whole(attributes.hp?.temp, 0, 999),
    heroPoints: whole(resources.heroPoints?.value, 0, 3),
    dying: whole(attributes.dying?.value, 0, 4),
    wounded: whole(attributes.wounded?.value, 0, 4),
    doomed: whole(attributes.doomed?.value, 0, 3),
    conditions: conditionsOf(play, ctx),
    persistent: persistentOf(play, ctx),
    ...(extOf(shieldItem?.id) ? { shield: { hp: whole(shieldItem.system?.hp?.value, 0, 300), raised: (attributes.shield?.raised ?? shieldItem.isRaised) === true } } : {}),
    focus: whole(resources.focus?.value, 0, whole(resources.focus?.max, 0, 3)),
    slots: spells.slots,
    casts: spells.casts,
    counters,
    coins: Object.fromEntries(variant.coins.map(coin => [coin, bounded(ctx, `coins.${coin}`, purse[coin], 0, variant.coinMax)])),
    invested: Object.fromEntries(list(invested, MAX_INVESTED, "invested", ctx).map(item => [item.id, true])),
    ...(variant.magazine ? { ammoUsed: ammoUsedOf(strikes) } : {}),
  };
}

/** The rounds used of each strike's magazine, by the strike's reference; a full magazine is not listed. */
function ammoUsedOf(strikes) {
  return Object.fromEntries(strikes.map(strike => [strike.ext, magazineOf(strike).used]).filter(([, used]) => used > 0));
}

function conditionsOf(play, ctx) {
  const conditions = {};
  for (const item of play.conditions) {
    const slug = slugOf(item);
    if (OWN_FIELD.includes(slug)) continue;
    if (PLAIN_CONDITIONS.includes(slug)) conditions[slug] = true;
    else if (VALUED_CONDITIONS.includes(slug)) conditions[slug] = Math.max(conditions[slug] ?? 1, bounded(ctx, `conditions.${slug}`, item.value ?? item.system?.value?.value, 1, 4, 1));
    else ctx.warn("CODE_UNKNOWN", slug);
  }
  return conditions;
}

/** « 1d6 fire, 2d4 bleed »: the type in the system's words, as in the damage of a strike. */
function persistentOf(play, ctx) {
  const parts = play.conditions.filter(item => slugOf(item) === "persistent-damage").map(item => {
    const { formula, damageType } = item.system?.persistent ?? {};
    return [formula, configLabel("damageTypes", damageType).toLocaleLowerCase()].filter(Boolean).join(" ");
  });
  return cut(ctx, parts.filter(Boolean).join(", "), MAX_PERSISTENT, "persistent");
}

// Labels and bounds

function localize(key) {
  const text = String(key ?? "");
  return text && !showsCodes() ? globalThis.game?.i18n?.localize?.(text) ?? text : text;
}

/** The system's label of a code, from the first of the configuration tables that has it; the code itself otherwise. */
function configLabel(table, slug, ...others) {
  if (!slug) return "";
  if (showsCodes()) return String(slug);
  const config = globalThis.CONFIG?.PF2E ?? {};
  const entry = [table, ...others].map(name => config[name]?.[slug]).find(Boolean);
  return localize(typeof entry === "object" ? entry.label ?? slug : entry ?? slug);
}

/** The traits on one line, the rarity first when it is not common, as the system's own cards show them. */
function traitLine(ctx, item, tables, ref = item?.id, traits = item?.system?.traits?.value) {
  const { rarity } = item?.system?.traits ?? {};
  const names = setOrArray(traits).map(trait => configLabel(tables[0], trait, ...tables.slice(1)));
  if (typeof rarity === "string" && rarity !== "common" && item.isIdentified !== false) names.unshift(configLabel("rarityTraits", rarity));
  return cut(ctx, names.join(", "), MAX_LINE, ref);
}

/** One line of at most `max` characters; a cut is told. */
function cut(ctx, value, max, ref) {
  const text = line(value, Number.MAX_SAFE_INTEGER);
  if (text.length <= max) return text;
  ctx.warn("TEXT_TRUNCATED", ref);
  return cutText(text, max);
}

/** A whole number within the sheet's bounds; a value brought to them is told. */
function bounded(ctx, path, value, min, max, fallback = min > 0 ? min : 0) {
  const free = whole(value, -Infinity, Infinity, null);
  if (free === null) return fallback;
  const kept = whole(free, min, max);
  if (kept !== free) ctx.warn("VALUE_CLAMPED", path);
  return kept;
}
