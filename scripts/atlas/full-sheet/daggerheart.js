/**
 * Full sheet of a Daggerheart `character`: the sections and the play state of the API contract, read from
 * the PREPARED actor (the stored Evasion, thresholds and maximums are 0 or null, never sent). Data paths
 * checked live on daggerheart 2.13.4 and 2.13.6; the older paths of the releases since 2.0.0 are read where they moved
 * (a weapon's or armor's features as a list, a feature's origin as flat fields, an attack's damage as `parts`).
 *
 * The API contract refuses the whole full sheet on one unknown code, one text too long or one list over its
 * cap, so every value goes through a bound here and what changes is told to the GM.
 *
 * Warnings (`CODE:ref`; the ref is an item id unless said otherwise):
 *
 *   VALUE_CLAMPED     a number passed the sheet's bound and was brought to it (ref: the path on the sheet)
 *   TEXT_TRUNCATED    a text was cut (raised by `ctx.text` and by a feature line)
 *   LIST_CUT          a list passed its cap (ref: the list); equipped weapons and loadout cards are kept first
 *   NAME_BLANK        an experience or a domain card without a name was left out (ref: its key or id)
 *   CODE_UNKNOWN      a trait, damage type, burden, card type, subclass stage or item feature the sheet does
 *                     not know: the default takes its place (an item feature is left out)
 *   RANGE_UNKNOWN     a weapon's or companion's range is none of the five: melee
 *   DIE_UNKNOWN       a weapon's or companion's damage die is none of the six: d6
 *   DAMAGE_TYPES      a weapon deals two damage types: the first is kept
 *   FORMULA_CUSTOM    a weapon's damage is not Proficiency dice of one size: the formula is written in its feature line
 *                     (a companion's attack has no such line: the formula is lost)
 *   SLOT_TAKEN        a second weapon in an active slot went to the pack
 *   DOMAIN_UNKNOWN    a class domain outside the ten core ones was left out (ref: the domain)
 *   COUNTER_DROPPED   a limited use whose maximum cannot be read, passes 20, or is absent while uses are counted
 *   LEDGER_TRIMMED    a level-up record lost an option or a level the sheet's ledger does not print (ref: the level)
 *   HOPE_MAX          Foundry's Hope maximum is not 6 minus the scars, the sheet's rule (ref: Foundry's maximum)
 *   COINS_DROPPED     single coins have no place on the sheet (no ref)
 *   CHESTS_CLAMPED    the sheet holds one chest of gold (no ref)
 *
 * Blocked: `BEASTFORM`, the prepared numbers being the beast's while the form is active.
 */
import { code, extOf, FullSheetBlocked, itemsOf, line, list, setOrArray, showsCodes, whole } from "./shared.js";
import { cutWords, htmlToText } from "./text.js";

export const system = "daggerheart";

const TRAITS = ["agility", "strength", "finesse", "instinct", "presence", "knowledge"];
const DOMAINS = ["arcana", "blade", "bone", "codex", "dread", "grace", "midnight", "sage", "splendor", "valor"];
const RANGES = ["melee", "veryClose", "close", "far", "veryFar"];
const DICE = [4, 6, 8, 10, 12, 20];
const DAMAGE_TYPES = ["physical", "magical"];
const BURDENS = ["oneHanded", "twoHanded"];
const CARD_TYPES = ["ability", "spell", "grimoire"];
// A counter the system refreshes each scene is cleared by hand on the sheet, like one that never refreshes.
const RECOVERIES = ["shortRest", "longRest", "session"];
const GRANTERS = ["class", "subclass", "ancestry", "community"];
const STAGES = { foundation: 1, specialization: 2, mastery: 3 };
// The three conditions of the game. Foundry's core list also has `restrain`, which is not `restrained`.
const CONDITIONS = ["hidden", "restrained", "vulnerable"];

// The ledger's options, with the most one level holds: the two worth both picks of a level count once.
const LEDGER = {
  trait: 2, hitPoint: 2, stress: 2, experience: 2, domainCard: 2, evasion: 2, subclass: 2, proficiency: 1, multiclass: 1,
};
// The options the tier 2 column does not print.
const FROM_TIER_3 = ["subclass", "proficiency", "multiclass"];
// The options that take both picks of a level, and the picks a level holds.
const DOUBLE_PICKS = ["proficiency", "multiclass"];
const PICKS_PER_LEVEL = 2;

const MAX_NAME = 40;
const MAX_LABEL = 120;
const MAX_LINE = 300;
const MAX_TEXT = 8000;
const MAX_THRESHOLD = 199;
const MAX_SLOTS = 30;
const MAX_ARMOR = 20;
const MAX_EVASION = 40;
const MAX_COUNTER = 20;
const MAX_HOPE = 6;
const MAX_COMPANION_STRESS = 12;

export function build(actor, ctx) {
  if (inBeastform(actor)) throw new FullSheetBlocked("BEASTFORM");

  const sys = actor?.system ?? {};
  // `loadout`, `counters` and `companions` are filled by the sections that own the entries they name.
  const state = {
    hp: 0, stress: 0, armor: 0, hope: 0, scars: 0,
    gold: { handfuls: 0, bags: 0, chest: 0 },
    conditions: {}, otherState: "", loadout: {}, counters: {}, companions: {},
  };
  const defense = defenseOf(sys, ctx);
  const sheet = {
    identity: identityOf(sys, ctx),
    traits: traitsOf(sys, ctx),
    defense,
    proficiency: bounded(sys.proficiency, 0, 10, 1, "proficiency", ctx),
    experiences: experiencesOf(sys.experiences, MAX_NAME, "experiences", ctx),
    weapons: weaponsOf(actor, ctx),
    armor: armorOf(sys, ctx),
    features: featuresOf(actor, state, ctx),
    cards: cardsOf(actor, state, ctx),
    items: inventoryOf(actor, ctx),
    levelUps: ledgerOf(sys.levelData?.levelups, ctx),
    companions: companionsOf(sys.companion, state, ctx),
    story: { background: storyOf(sys, "background", ctx), connections: storyOf(sys, "connections", ctx) },
  };
  fillPlayState(actor, sys, defense, state, ctx);
  return { ...sheet, state };
}

/* ---- identity and numbers ---- */

/** The system's own getter ignores that the effect can be switched off, and the numbers are then the character's. */
function inBeastform(actor) {
  const effects = [...valuesOf(actor?.effects), actor?.system?.activeBeastform];
  return effects.some((effect) => effect?.type === "beastform" && effect.disabled !== true);
}

function identityOf(sys, ctx) {
  const subclass = sys.class?.subclass;
  return {
    // `level.changed` is the target of a level-up in progress, not the level.
    level: bounded(sys.levelData?.level?.current, 1, 10, 1, "identity.level", ctx),
    pronouns: line(sys.biography?.characteristics?.pronouns, MAX_NAME),
    class: line(sys.class?.value?.name, MAX_NAME),
    subclass: line(subclass?.name, MAX_NAME),
    multiclass: line(sys.multiclass?.value?.name, MAX_NAME),
    multiclassSubclass: line(sys.multiclass?.subclass?.name, MAX_NAME),
    ancestry: line(sys.ancestry?.name, MAX_NAME),
    community: line(sys.community?.name, MAX_NAME),
    domains: domainsOf(sys, ctx),
    // A class without a Spellcast trait casts with its multiclass's, as the system's own rolls do.
    spellcastTrait: code(subclass?.system?.spellcastingTrait, TRAITS, null)
      ?? code(sys.multiclass?.subclass?.system?.spellcastingTrait, TRAITS, ""),
    subclassStage: whole(subclass?.system?.featureState, 1, 3, 1),
  };
}

/** The class's domains, then the multiclass's. A homebrew domain's name lives in a world setting the sheet cannot read. */
function domainsOf(sys, ctx) {
  const core = [];
  for (const domain of new Set(setOrArray(sys.domains))) {
    if (DOMAINS.includes(domain)) core.push(domain);
    else if (domain) ctx.warn("DOMAIN_UNKNOWN", String(domain));
  }
  return list(core, 3, "identity.domains", ctx);
}

function traitsOf(sys, ctx) {
  return Object.fromEntries(TRAITS.map((trait) => [trait, {
    value: bounded(sys.traits?.[trait]?.value, -10, 10, 0, `traits.${trait}.value`, ctx),
    marked: sys.traits?.[trait]?.tierMarked === true,
  }]));
}

function defenseOf(sys, ctx) {
  const at = (key, value, max, fallback = 0) => bounded(value, 0, max, fallback, `defense.${key}`, ctx);
  return {
    evasion: at("evasion", sys.evasion, MAX_EVASION),
    // `max` is the Armor Score, `value` the marked slots.
    armorScore: at("armorScore", sys.armorScore?.max, MAX_ARMOR),
    major: at("major", sys.damageThresholds?.major, MAX_THRESHOLD),
    severe: at("severe", sys.damageThresholds?.severe, MAX_THRESHOLD),
    hpMax: at("hpMax", sys.resources?.hitPoints?.max, MAX_SLOTS),
    stressMax: at("stressMax", sys.resources?.stress?.max, MAX_SLOTS, 6),
    massiveDamage: massiveDamageRule(),
  };
}

/** The optional massive damage rule is a setting of the world, where the sheet keeps it per character. */
function massiveDamageRule() {
  try {
    return globalThis.game?.settings?.get("daggerheart", "VariantRules")?.massiveDamage?.enabled === true;
  } catch {
    return false;
  }
}

/** One entry per named experience, in the map's order (the creation order). A companion's names may be longer. */
function experiencesOf(experiences, maxName, path, ctx) {
  const out = [];
  for (const [key, experience] of entriesOf(experiences)) {
    const name = line(experience?.name, maxName);
    if (name === "") {
      ctx.warn("NAME_BLANK", key);
      continue;
    }
    const ext = extOf(key) ?? `experience-${out.length + 1}`;
    out.push({ ext, name, value: bounded(experience.value, -10, 10, 0, `${path}[${ext}].value`, ctx) });
  }
  return list(out, 8, path, ctx);
}

/* ---- equipment ---- */

const MAX_WEAPONS = 12;

function weaponsOf(actor, ctx) {
  const strike = strikeOf(actor, ctx);
  const items = keepFirst(withExt(itemsOf(actor, "weapon")), MAX_WEAPONS - strike.length, (item) => item.system?.equipped === true, "weapons", ctx);
  const taken = new Set();
  return [...strike, ...items.map((item) => {
    const sys = item.system ?? {};
    let slot = sys.equipped === true ? (sys.secondary === true ? "secondary" : "primary") : "pack";
    if (slot !== "pack" && taken.has(slot)) {
      ctx.warn("SLOT_TAKEN", item.id);
      slot = "pack";
    }
    taken.add(slot);

    const damage = damageOf(sys.attack, item, actor, `weapons[${item.id}]`, ctx);
    if (damage.types.length > 1) ctx.warn("DAMAGE_TYPES", item.id);
    return {
      ext: item.id,
      name: line(item.name, MAX_LABEL),
      slot,
      trait: known(resolveTrait(actor, sys.attack?.roll?.trait), TRAITS, "agility", "CODE_UNKNOWN", item.id, ctx),
      range: known(sys.attack?.range, RANGES, "melee", "RANGE_UNKNOWN", item.id, ctx),
      die: damage.die,
      bonus: damage.bonus,
      damageType: known(damage.types[0], DAMAGE_TYPES, "physical", "CODE_UNKNOWN", item.id, ctx),
      burden: known(sys.burden, BURDENS, "oneHanded", "CODE_UNKNOWN", item.id, ctx),
      // The formula comes first: the sheet shows it nowhere else, and the line may be cut.
      feature: featureLine(item, "weapon", damage.formula, ctx),
    };
  })];
}

/** Everyone's unarmed attack, which the sheet has a line of its own for: Strength or Finesse, melee, physical, Proficiency d4. */
function isOrdinaryUnarmed(actor, attack, formula) {
  const types = setOrArray(attack.damage.main.type);
  return formula === "@profd4" && [undefined, "melee"].includes(attack.range) && types.every((type) => type === "physical")
    && [undefined, "strength", "finesse"].includes(resolveTrait(actor, attack.roll?.trait));
}

/**
 * The unarmed attack as a primary weapon when a feature changed it (the Brawler's Strike), as a list of one or none. Foundry
 * offers it only while no weapon is equipped. It has no burden: no rule says how many hands it takes.
 */
function strikeOf(actor, ctx) {
  const attack = actor?.system?.attack;
  const custom = attack?.damage?.main?.value?.custom;
  const formula = custom?.enabled === true ? String(custom.formula ?? "").replace(/\s+/g, "") : "";
  if (formula === "" || isOrdinaryUnarmed(actor, attack, formula)) return [];
  if (itemsOf(actor, "weapon").some((item) => item.system?.equipped === true)) return [];

  const ext = "unarmed";
  const ref = `weapons[${ext}]`;
  const damage = damageOf(attack, { id: ref }, actor, ref, ctx);
  if (damage.types.length > 1) ctx.warn("DAMAGE_TYPES", ref);
  return [{
    ext,
    name: line(attack.name, MAX_LABEL),
    slot: "primary",
    trait: known(resolveTrait(actor, attack.roll?.trait), TRAITS, "strength", "CODE_UNKNOWN", ref, ctx),
    range: known(attack.range, RANGES, "melee", "RANGE_UNKNOWN", ref, ctx),
    die: damage.die,
    bonus: damage.bonus,
    damageType: known(damage.types[0], DAMAGE_TYPES, "physical", "CODE_UNKNOWN", ref, ctx),
    feature: damage.formula,
  }];
}

/** `spellcast` and `highest` name a rule, not a trait: the system says which trait it is for this character. */
function resolveTrait(actor, trait) {
  if (TRAITS.includes(trait)) return trait;
  try {
    return actor?.system?.resolveTrait?.(trait) ?? trait;
  } catch {
    return trait;
  }
}

/**
 * The damage of an attack as one die and a bonus. The sheet rolls Proficiency dice, so another number of
 * dice and a formula typed by hand are also given as `formula`, written for a player to roll.
 */
function damageOf(attack, item, actor, path, ctx) {
  const parts = attack?.damage?.parts;
  const main = attack?.damage?.main ?? parts?.hitPoints ?? valuesOf(parts)[0];
  const types = setOrArray(main?.type);
  const value = main?.value ?? {};
  if (value.custom?.enabled === true) {
    // « @profd8 + 2 » is exactly what the sheet rolls.
    const [, only, added = 0] = /^@profd(\d+)([+-]\d+)?$/i.exec(String(value.custom.formula ?? "").replace(/\s+/g, "")) ?? [];
    if (DICE.includes(Number(only)) && Math.abs(added) <= 20) return { types, die: Number(only), bonus: Number(added), formula: "" };
    ctx.warn("FORMULA_CUSTOM", item.id);
    // The first Proficiency dice of the formula are what the sheet can roll of it.
    const first = Number(/@profd(\d+)/i.exec(value.custom.formula ?? "")?.[1]);
    const die = DICE.includes(first) ? first : 6;
    return { types, die, bonus: 0, formula: readableFormula(value.custom.formula, rollDataOf(item, actor)) };
  }
  const die = known(Number(/^d(\d+)$/.exec(value.dice ?? "")?.[1]), DICE, 6, "DIE_UNKNOWN", item.id, ctx);
  const bonus = bounded(value.bonus, -20, 20, 0, `${path}.bonus`, ctx);
  if ((value.multiplier ?? "prof") === "prof") return { types, die, bonus, formula: "" };

  ctx.warn("FORMULA_CUSTOM", item.id);
  const count = value.multiplier === "flat" ? (value.flatMultiplier ?? 1) : `@${value.multiplier}`;
  const added = bonus === 0 ? "" : ` ${bonus < 0 ? "-" : "+"} ${Math.abs(bonus)}`;
  return { types, die, bonus, formula: readableFormula(`${count}d${die}${added}`, rollDataOf(item, actor)) };
}

/** A rule cut shorter than this says nothing: the name goes alone. */
const MIN_RULE = 12;

/** The feature line of a weapon or an armor: a damage formula the boxes cannot hold, then each feature and its rule. */
function featureLine(item, kind, formula, ctx) {
  const features = featureLabels(item, kind, ctx);
  const written = (max) => [formula, ...features.map(({ name, rule }) => (rule && max >= MIN_RULE ? `${name}: ${cutWords(rule, max)}` : name))].filter(Boolean).join(" · ");
  const whole = written(MAX_LINE);
  if (whole.length <= MAX_LINE) return line(whole, MAX_LINE);
  ctx.warn("TEXT_TRUNCATED", item.id);
  // Too long: every name stays, and the rules share what is left.
  const ruled = features.filter(({ rule }) => rule).length;
  return line(written(Math.floor((MAX_LINE - written(0).length) / ruled) - 2), MAX_LINE);
}

/** The features of a weapon or an armor, `{ name, rule }`, in the world's language (homebrew ones included). */
function featureLabels(item, kind, ctx) {
  const sys = item.system ?? {};
  // A map since `itemFeatures`, a list before it.
  const features = valuesOf(sys.itemFeatures ?? (kind === "weapon" ? sys.weaponFeatures : sys.armorFeatures));
  if (features.length === 0) return [];
  const table = featureTable(kind);
  const labels = [];
  for (const feature of features) {
    const { label, description } = table?.[feature?.value] ?? {};
    const name = showsCodes() ? String(feature?.value ?? "") : worldText(label);
    const rule = showsCodes() ? "" : worldText(description);
    if (name) labels.push({ name, rule });
    else ctx.warn("CODE_UNKNOWN", item.id);
  }
  return labels;
}

/** A text of the system in the world's language, on one line: `@Resolve[formula]{words}` is its words, a homebrew one can be HTML. */
function worldText(key) {
  if (typeof key !== "string" || !key) return "";
  const text = globalThis.game?.i18n?.localize?.(key) ?? key;
  // A key without a translation comes back as it is, and `@Lookup` is a value only the system's own sheet fills in.
  return /^DAGGERHEART\.\S+$|@Lookup\[/.test(text) ? "" : line(htmlToText(text).replace(/\s*\n\s*/g, " "), MAX_LINE);
}

/** The system's features and the world's homebrew ones, or the system's alone when the world's cannot be read. */
function featureTable(kind) {
  const config = globalThis.CONFIG?.DH?.ITEM;
  const [all, own] = kind === "weapon" ? ["allWeaponFeatures", "weaponFeatures"] : ["allArmorFeatures", "armorFeatures"];
  try {
    return config?.[all]?.() ?? config?.[own];
  } catch {
    return config?.[own];
  }
}

/** The worn armor, or the sheet's blank one. */
function armorOf(sys, ctx) {
  const item = sys.armor;
  if (!item?.system) return { name: "", baseMajor: 0, baseSevere: 0, baseScore: 0, feature: "" };
  return {
    name: line(item.name, MAX_LABEL),
    ...armorFigures(item, "armor", ctx),
    feature: featureLine(item, "armor", "", ctx),
  };
}

function armorFigures(item, path, ctx) {
  const { baseThresholds, armor, baseScore } = item.system ?? {};
  return {
    baseMajor: bounded(baseThresholds?.major, 0, MAX_THRESHOLD, 0, `${path}.baseMajor`, ctx),
    baseSevere: bounded(baseThresholds?.severe, 0, MAX_THRESHOLD, 0, `${path}.baseSevere`, ctx),
    baseScore: bounded(armor?.max ?? baseScore, 0, MAX_ARMOR, 0, `${path}.baseScore`, ctx),
  };
}

/** Consumables, loot and every armor but the worn one. The weapons of the pack are weapons on the sheet. */
function inventoryOf(actor, ctx) {
  const worn = actor?.system?.armor?.id;
  const items = withExt(itemsOf(actor, "consumable", "loot", "armor"))
    .filter((item) => item.type !== "armor" || item.id !== worn);
  return list(items, 100, "items", ctx).map((item) => ({
    ext: item.id,
    name: line(item.name, MAX_LABEL),
    qty: bounded(item.system?.quantity, 0, 9999, 1, `items[${item.id}].qty`, ctx),
    note: item.type === "armor" ? armorNote(item, ctx) : plain(unbroken(item.system?.description), MAX_LINE, item.id, ctx),
  }));
}

/** A description whose paragraphs, items and cells follow each other on one line: a note has no second one. */
function unbroken(html) {
  return String(html ?? "").replace(/<\/?(?:p|div|br|hr|h[1-6]|ul|ol|li|dl|dt|dd|blockquote|table|thead|tbody|tr|th|td)\b[^>]*>|\s+/gi, " ");
}

/** « 6 / 13 · 3 »: the base thresholds and score in figures only, so the note has no language. */
function armorNote(item, ctx) {
  const { baseMajor, baseSevere, baseScore } = armorFigures(item, `items[${item.id}]`, ctx);
  return `${baseMajor} / ${baseSevere} · ${baseScore}`;
}

/* ---- features and domain cards ---- */

function featuresOf(actor, state, ctx) {
  const multiclassStage = whole(actor?.system?.multiclass?.subclass?.system?.featureState, 1, 3, 1);
  const kept = [];
  for (const item of withExt(itemsOf(actor, "feature"))) {
    const origin = originOf(item);
    const stage = origin.type === "subclass" ? known(STAGES[origin.identifier], [1, 2, 3], 1, "CODE_UNKNOWN", item.id, ctx) : null;
    // The sheet draws a feature of the main subclass above its stage as not gained yet, and a multiclass
    // feature always as gained: those the system still hides stay out until the push after they are gained.
    if (origin.multiclass && stage > multiclassStage) continue;
    kept.push({ item, source: sourceOf(origin), stage });
  }
  return list(kept, 60, "features", ctx).map(({ item, source, stage }) => {
    const hopeCost = hopeCostOf(item);
    return {
      ext: item.id,
      name: line(item.name, MAX_LABEL),
      source,
      ...(stage === null ? {} : { stage }),
      text: plain(item.system?.description, MAX_TEXT, item.id, ctx),
      ...(hopeCost === null ? {} : { hopeCost }),
      counter: counterOf(item, actor, state, ctx),
    };
  });
}

/** What gave the feature: `granter` on the current system, three flat fields before it. */
function originOf(item) {
  const sys = item.system ?? {};
  const granter = sys.granter ?? { type: sys.originItemType, identifier: sys.identifier, multiclass: sys.multiclassOrigin };
  return { type: granter.type ?? null, identifier: granter.identifier ?? null, multiclass: granter.multiclass === true };
}

function sourceOf({ type, identifier, multiclass }) {
  if (multiclass) return "multiclass";
  if (type === "class" && identifier === "hope") return "hope";
  return code(type, GRANTERS, "other");
}

/** The first Hope price among the feature's actions, or null: 0 and what passes the Hope track are no price. */
function hopeCostOf(item) {
  for (const action of valuesOf(item.system?.actions)) {
    for (const cost of valuesOf(action?.cost)) {
      const value = cost?.key === "hope" ? whole(cost.value, 0, 99, 0) : 0;
      if (value >= 1 && value <= MAX_HOPE) return value;
    }
  }
  return null;
}

function cardsOf(actor, state, ctx) {
  const items = withExt(itemsOf(actor, "domainCard")).filter((item) => {
    if (line(item.name, MAX_NAME) !== "") return true;
    ctx.warn("NAME_BLANK", item.id);
    return false;
  });
  return keepFirst(items, 20, (item) => item.system?.inVault !== true, "cards", ctx).map((item) => {
    const sys = item.system ?? {};
    const path = `cards[${item.id}]`;
    if (sys.inVault !== true) state.loadout[item.id] = true;
    return {
      ext: item.id,
      name: line(item.name, MAX_NAME),
      domain: code(sys.domain, DOMAINS, ""),
      level: bounded(sys.level, 1, 10, 1, `${path}.level`, ctx),
      type: known(sys.type, CARD_TYPES, "ability", "CODE_UNKNOWN", item.id, ctx),
      recall: bounded(sys.recallCost, 0, 10, 0, `${path}.recall`, ctx),
      text: plain(sys.description, MAX_TEXT, item.id, ctx),
      counter: counterOf(item, actor, state, ctx),
    };
  });
}

/**
 * The limited use of a feature or a card, its spent count written to the state: the item's simple resource, failing that
 * its actions' uses, added up when they come back together (the Bard's three songs). A dice resource has no counter.
 */
function counterOf(item, actor, state, ctx) {
  const resource = item.system?.resource;
  const sources = valuesOf(item.system?.actions).map((action) => action?.uses);
  if ((resource?.type ?? "simple") === "simple") sources.unshift(resource);

  let dropped = false;
  let counter = null;
  let used = 0;
  let single = false;
  for (const source of sources) {
    if (!source) continue;
    const formula = String(source.max ?? "").trim();
    const max = formula === "" ? null : evaluate(formula, () => rollDataOf(item, actor));
    if (max >= 1 && max <= MAX_COUNTER) {
      // A decreasing resource falls from its maximum as it is used; every other count climbs from 0.
      const value = whole(source.value, 0, max, 0);
      const spent = source.progression === "decreasing" ? max - value : value;
      const recovery = code(source.recovery, RECOVERIES, "none");
      // One entry has one counter: the resource alone, or the uses that can be added up. What is left out is told.
      if (counter && (single || counter.recovery !== recovery || counter.max + max > MAX_COUNTER)) {
        dropped = true;
        continue;
      }
      counter = { max: (counter?.max ?? 0) + max, recovery };
      used += spent;
      single = source === resource;
      continue;
    }
    // A maximum that comes to 0 or less is a use the character does not have: nothing is lost.
    dropped ||= formula === "" ? whole(source.value, 0, 1, 0) > 0 : max === null || max > MAX_COUNTER;
  }
  if (counter && used > 0) state.counters[item.id] = used;
  if (dropped) ctx.warn("COUNTER_DROPPED", item.id);
  return counter;
}

/* ---- level-ups ---- */

/**
 * How many times each option was taken at each level. An option taken from a lower tier than the level's own
 * goes in that tier's map (`{ "6": { trait: 1, tier2: { evasion: 1 } } }`): it ticks that tier's column.
 */
function ledgerOf(levelups, ctx) {
  const out = {};
  for (const [key, record] of entriesOf(levelups)) {
    const selections = valuesOf(record?.selections);
    if (selections.length === 0) continue;
    const level = whole(key, 0, 99, 0);
    if (level < 2 || level > 10) {
      ctx.warn("LEDGER_TRIMMED", key);
      continue;
    }
    const picks = {};
    let trimmed = false;
    let spent = 0;
    for (const selection of selections) {
      const option = selection?.type;
      const from = whole(selection?.tier, 2, 4, tierOf(level));
      const lower = from < tierOf(level) ? `tier${from}` : null;
      // A world's own tiers can put a level in a higher tier than the book's: the sheet's columns have no place for it.
      const printed = from <= tierOf(level) && Object.hasOwn(LEDGER, option ?? "") && !(lower === "tier2" && FROM_TIER_3.includes(option));
      const count = (lower ? picks[lower]?.[option] : picks[option]) ?? 0;
      const cost = DOUBLE_PICKS.includes(option) ? 2 : 1;
      // One level takes two picks on the sheet, even where the world's tiers allow more.
      if (!printed || count >= LEDGER[option] || spent + cost > PICKS_PER_LEVEL) trimmed = true;
      else {
        spent += cost;
        if (lower) picks[lower] = { ...picks[lower], [option]: count + 1 };
        else picks[option] = count + 1;
      }
    }
    if (trimmed) ctx.warn("LEDGER_TRIMMED", key);
    if (Object.keys(picks).length > 0) out[level] = picks;
  }
  return out;
}

/** The printed tiers: levels 2 to 4, 5 to 7, 8 to 10. */
function tierOf(level) {
  return level >= 8 ? 4 : level >= 5 ? 3 : 2;
}

/* ---- companion and story ---- */

/** The companion is an actor of its own, linked to the character; a link to a deleted one is no companion. */
function companionsOf(companion, state, ctx) {
  const ext = extOf(companion?.id);
  if (ext === null || !companion.system) return [];
  const sys = companion.system;
  const path = `companions[${ext}]`;
  const stressMax = bounded(sys.resources?.stress?.max, 0, MAX_COMPANION_STRESS, 3, `${path}.stressMax`, ctx);
  state.companions[ext] = { stress: whole(sys.resources?.stress?.value, 0, stressMax, 0) };
  return [{
    ext,
    name: line(companion.name, MAX_LABEL),
    evasion: bounded(sys.evasion, 0, MAX_EVASION, 10, `${path}.evasion`, ctx),
    stressMax,
    attack: {
      name: line(sys.attack?.name, MAX_LABEL),
      range: known(sys.attack?.range, RANGES, "melee", "RANGE_UNKNOWN", ext, ctx),
      die: damageOf(sys.attack, companion, companion, path, ctx).die,
    },
    experiences: experiencesOf(sys.experiences, MAX_LABEL, `${path}.experiences`, ctx),
  }];
}

/** One entry with an empty question: Foundry holds the class's questions and the answers in one text. */
function storyOf(sys, key, ctx) {
  const html = sys.biography?.[key];
  return isBlank(html) ? [] : [{ ext: key, question: "", answer: plain(html, MAX_TEXT, `story.${key}`, ctx) }];
}

/* ---- play state ---- */

function fillPlayState(actor, sys, defense, state, ctx) {
  const resources = sys.resources ?? {};
  // Hit Points, Stress and Armor count the marked slots in Foundry as on the sheet.
  state.hp = whole(resources.hitPoints?.value, 0, defense.hpMax, 0);
  state.stress = whole(resources.stress?.value, 0, defense.stressMax, 0);
  state.armor = whole(resources.armor?.value ?? sys.armorScore?.value, 0, defense.armorScore, 0);
  state.hope = bounded(resources.hope?.value, 0, MAX_HOPE, 0, "state.hope", ctx);
  state.scars = bounded(sys.scars, 0, MAX_HOPE, 0, "state.scars", ctx);
  const hopeMax = whole(resources.hope?.max, 0, 99, null);
  if (hopeMax !== null && hopeMax !== MAX_HOPE - state.scars) ctx.warn("HOPE_MAX", String(hopeMax));

  const gold = sys.gold ?? {};
  state.gold.handfuls = bounded(gold.handfuls, 0, 10, 0, "state.gold.handfuls", ctx);
  state.gold.bags = bounded(gold.bags, 0, 10, 0, "state.gold.bags", ctx);
  state.gold.chest = whole(gold.chests, 0, 1, 0);
  if (whole(gold.chests, 0, 2, 0) > 1) ctx.warn("CHESTS_CLAMPED");
  if (whole(gold.coins, 0, 1, 0) > 0) ctx.warn("COINS_DROPPED");

  const statuses = new Set(setOrArray(actor?.statuses));
  for (const condition of CONDITIONS) if (statuses.has(condition)) state.conditions[condition] = true;
  state.otherState = otherStates(actor);
}

/** The names of the active effects that carry another status (a death state, one of Foundry's own). */
function otherStates(actor) {
  const active = actor?.appliedEffects ?? valuesOf(actor?.effects).filter((effect) => effect && effect.disabled !== true);
  const names = setOrArray(active)
    .filter((effect) => setOrArray(effect?.statuses).some((status) => !CONDITIONS.includes(status)))
    .map((effect) => line(effect.name, MAX_LABEL));
  return line([...new Set(names)].filter(Boolean).join(", "), MAX_LABEL);
}

/* ---- formulas ---- */

const REFERENCE = /@([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)/gi;
const FUNCTIONS = {
  min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs, trunc: Math.trunc,
};

/**
 * A maximum such as `max(@system.traits.knowledge.value, 1)` as a whole number, or null when it holds anything
 * but arithmetic. Parsed here rather than run as code: anyone who can edit an item can type a formula.
 */
function evaluate(formula, rollData) {
  const text = formula.replace(REFERENCE, (_, path) => {
    const value = lookup(rollData(), path);
    return value === null ? "?" : `(${value})`;
  });
  const tokens = text.replace(/Math\./g, "").match(/\d+(?:\.\d+)?|[a-z]+|\S/gi) ?? [];
  let at = 0;
  const take = (token) => {
    if (tokens[at] !== token) return false;
    at += 1;
    return true;
  };
  const expect = (token) => {
    if (!take(token)) throw new SyntaxError(formula);
  };
  const sum = () => {
    let total = product();
    for (;;) {
      if (take("+")) total += product();
      else if (take("-")) total -= product();
      else return total;
    }
  };
  const product = () => {
    let total = factor();
    for (;;) {
      if (take("*")) total *= factor();
      else if (take("/")) total /= factor();
      else if (take("%")) total %= factor();
      else return total;
    }
  };
  const factor = () => {
    if (take("-")) return -factor();
    if (take("+")) return factor();
    if (take("(")) {
      const value = sum();
      expect(")");
      return value;
    }
    const token = tokens[at] ?? "";
    at += 1;
    if (/^\d/.test(token)) return Number(token);
    expect(Object.hasOwn(FUNCTIONS, token) ? "(" : undefined);
    const values = [sum()];
    while (take(",")) values.push(sum());
    expect(")");
    return FUNCTIONS[token](...values);
  };
  try {
    const total = sum();
    return at === tokens.length && Number.isFinite(total) ? Math.floor(total) + 0 : null;
  } catch {
    return null;
  }
}

/** A damage formula with its references as numbers: « 2d8 + 3 », not « @profd8 + 3 ». */
function readableFormula(formula, data) {
  return line(String(formula ?? "").replace(REFERENCE, (reference, path) => {
    const value = lookup(data, path);
    if (value !== null) return String(value);
    // `@profd8`: nothing separates the count from the die.
    const [, count, die] = /^(.+?)(d\d+)$/i.exec(path) ?? [];
    const dice = count ? lookup(data, count) : null;
    return dice === null ? reference : `${dice}${die}`;
  }), MAX_LINE);
}

/** The finite number at a dotted path, or null. */
function lookup(data, path) {
  let value = data;
  for (const key of path.split(".")) value = value?.[key];
  if (typeof value === "string" && value.trim() !== "") value = Number(value);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function rollDataOf(item, actor) {
  try {
    return item?.getRollData?.() ?? actor?.getRollData?.() ?? { system: actor?.system };
  } catch {
    return { system: actor?.system };
  }
}

/* ---- values ---- */

/** `whole`, with a warning when the number passes the sheet's bound. What is no number is the fallback. */
function bounded(value, min, max, fallback, path, ctx) {
  const free = whole(value, -1e9, 1e9, fallback);
  const kept = whole(free, min, max, fallback);
  if (kept !== free) ctx.warn("VALUE_CLAMPED", path);
  return kept;
}

/** `value` when it is one of the codes, or the fallback with a warning. */
function known(value, allowed, fallback, warning, ref, ctx) {
  if (allowed.includes(value)) return value;
  ctx.warn(warning, ref);
  return fallback;
}

/** The plain text of an HTML field, "" for an empty one. */
function plain(html, max, ref, ctx) {
  return isBlank(html) ? "" : ctx.text(html, { max, ref });
}

function isBlank(html) {
  return typeof html !== "string" || html.replace(/<[^>]*>|&nbsp;|\s/g, "") === "";
}

/** The items whose id can be sent as a reference: all of them, in a world whose ids Foundry made. */
function withExt(items) {
  return items.filter((item) => extOf(item.id) !== null);
}

/** A list cut to its cap, the entries in use kept before the others, in the list's own order. */
function keepFirst(items, max, inUse, name, ctx) {
  if (items.length <= max) return items;
  const kept = new Set(list([...items.filter(inUse), ...items.filter((item) => !inUse(item))], max, name, ctx));
  return items.filter((item) => kept.has(item));
}

/** The values of a collection, a list or a plain map. */
function valuesOf(value) {
  if (value instanceof Map) return [...value.values()];
  if (value === null || typeof value !== "object") return [];
  return typeof value[Symbol.iterator] === "function" ? [...value] : Object.values(value);
}

/** The `[key, value]` pairs of a plain map or a Map. */
function entriesOf(value) {
  if (value instanceof Map) return [...value.entries()];
  return value !== null && typeof value === "object" ? Object.entries(value) : [];
}
