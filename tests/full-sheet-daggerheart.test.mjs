// The Daggerheart full sheet: `build` on stub actors, then on actors captured from a live Foundry.
//
// `check` below is the API contract's own strictness written as a test: allowed keys, codes, types, lengths and
// counts. The site refuses a whole full sheet on one breach, so EVERY output of this file goes through it.
//
// The captured actors (fixtures/full-sheet/daggerheart.json) are the prepared values the converter reads, taken from
// characters built in Foundry 14.371 with daggerheart 2.13.4, their descriptions cut to a sentence. `revive` puts the
// links between documents back (the class getter, the worn armor, the companion).

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { build, system } from "../scripts/atlas/full-sheet/daggerheart.js";
import { FullSheetBlocked } from "../scripts/atlas/full-sheet/shared.js";

const TRAITS = ["agility", "strength", "finesse", "instinct", "presence", "knowledge"];
const DOMAINS = ["arcana", "blade", "bone", "codex", "dread", "grace", "midnight", "sage", "splendor", "valor"];
const RANGES = ["melee", "veryClose", "close", "far", "veryFar"];
const DICE = [4, 6, 8, 10, 12, 20];
const OPTIONS = ["trait", "hitPoint", "stress", "experience", "domainCard", "evasion", "subclass", "proficiency", "multiclass"];
const captured = JSON.parse(await readFile(new URL("./fixtures/full-sheet/daggerheart.json", import.meta.url), "utf8"));

/* ---- the contract ---- */

function keysOf(object, required, optional = []) {
  assert.equal(Object.prototype.toString.call(object), "[object Object]");
  const keys = Object.keys(object);
  for (const key of required) assert(keys.includes(key), `missing ${key}`);
  for (const key of keys) assert(required.includes(key) || optional.includes(key), `unknown key ${key}`);
}
const int = (value, min, max, at) => assert(Number.isInteger(value) && value >= min && value <= max, `${at}: ${value}`);
const text = (value, max, at) => assert(typeof value === "string" && value.length <= max, `${at}: ${JSON.stringify(value)}`);
const named = (value, max, at) => { text(value, max, at); assert.notEqual(value.trim(), "", at); };
const oneOf = (value, codes, at) => assert(codes.includes(value), `${at}: ${value}`);
const bool = (value, at) => assert.equal(typeof value, "boolean", at);
function entries(list, max, at, each) {
  assert(Array.isArray(list) && list.length <= max, at);
  for (const entry of list) {
    assert.match(entry.ext, /^[A-Za-z0-9._:-]{1,200}$/, at);
    each(entry, `${at}[${entry.ext}]`);
  }
  assert.equal(new Set(list.map(({ ext }) => ext)).size, list.length, `${at}: ext used twice`);
}
function counter(value, at) {
  if (value === null) return;
  keysOf(value, ["max", "recovery"]);
  int(value.max, 1, 20, at);
  oneOf(value.recovery, ["shortRest", "longRest", "session", "none"], at);
}
function picks(map, codes, at) {
  for (const option of Object.keys(map)) {
    oneOf(option, codes, at);
    int(map[option], 1, ["proficiency", "multiclass"].includes(option) ? 1 : 2, `${at}.${option}`);
  }
}

function check(sheet) {
  assert.deepEqual(JSON.parse(JSON.stringify(sheet)), sheet, "plain JSON: no undefined, no -0, no document");
  keysOf(sheet, ["identity", "traits", "defense", "proficiency", "experiences", "weapons", "armor", "features", "cards", "items",
    "levelUps", "companions", "story", "state"]);

  const { identity, traits, defense, armor, story, state } = sheet;
  keysOf(identity, ["level", "pronouns", "class", "subclass", "multiclass", "multiclassSubclass", "ancestry", "community", "domains",
    "spellcastTrait", "subclassStage"]);
  int(identity.level, 1, 10, "level");
  for (const key of ["pronouns", "class", "subclass", "multiclass", "multiclassSubclass", "ancestry", "community"]) text(identity[key], 40, key);
  assert(identity.domains.length <= 3 && new Set(identity.domains).size === identity.domains.length);
  for (const domain of identity.domains) oneOf(domain, DOMAINS, "domains");
  oneOf(identity.spellcastTrait, ["", ...TRAITS], "spellcastTrait");
  int(identity.subclassStage, 1, 3, "subclassStage");
  keysOf(traits, TRAITS);
  for (const trait of TRAITS) {
    keysOf(traits[trait], ["value", "marked"]);
    int(traits[trait].value, -10, 10, trait);
    bool(traits[trait].marked, trait);
  }
  keysOf(defense, ["evasion", "armorScore", "major", "severe", "hpMax", "stressMax", "massiveDamage"]);
  for (const [key, max] of Object.entries({ evasion: 40, armorScore: 20, major: 199, severe: 199, hpMax: 30, stressMax: 30 })) int(defense[key], 0, max, key);
  bool(defense.massiveDamage, "massiveDamage");
  int(sheet.proficiency, 0, 10, "proficiency");

  entries(sheet.experiences, 8, "experiences", (entry, at) => {
    keysOf(entry, ["ext", "name", "value"]);
    named(entry.name, 40, at);
    int(entry.value, -10, 10, at);
  });
  entries(sheet.weapons, 12, "weapons", (entry, at) => {
    keysOf(entry, ["ext", "name", "slot", "trait", "range", "die", "bonus", "damageType", "feature"], ["burden"]);
    text(entry.name, 120, at);
    oneOf(entry.slot, ["primary", "secondary", "pack"], at);
    oneOf(entry.trait, TRAITS, at);
    oneOf(entry.range, RANGES, at);
    oneOf(entry.die, DICE, at);
    int(entry.bonus, -20, 20, at);
    oneOf(entry.damageType, ["physical", "magical"], at);
    if ("burden" in entry) oneOf(entry.burden, ["oneHanded", "twoHanded"], at);
    text(entry.feature, 300, at);
  });
  for (const slot of ["primary", "secondary"]) assert(sheet.weapons.filter((weapon) => weapon.slot === slot).length <= 1, slot);
  keysOf(armor, ["name", "baseMajor", "baseSevere", "baseScore", "feature"]);
  text(armor.name, 120, "armor");
  int(armor.baseMajor, 0, 199, "armor");
  int(armor.baseSevere, 0, 199, "armor");
  int(armor.baseScore, 0, 20, "armor");
  text(armor.feature, 300, "armor");
  entries(sheet.features, 60, "features", (entry, at) => {
    keysOf(entry, ["ext", "name", "source", "text", "counter"], ["stage", "hopeCost"]);
    text(entry.name, 120, at);
    oneOf(entry.source, ["hope", "class", "subclass", "ancestry", "community", "multiclass", "other"], at);
    text(entry.text, 8000, at);
    counter(entry.counter, at);
    if ("stage" in entry) int(entry.stage, 1, 3, at);
    if ("hopeCost" in entry) int(entry.hopeCost, 1, 6, at);
  });
  entries(sheet.cards, 20, "cards", (entry, at) => {
    keysOf(entry, ["ext", "name", "domain", "level", "type", "recall", "text", "counter"]);
    named(entry.name, 40, at);
    oneOf(entry.domain, ["", ...DOMAINS], at);
    int(entry.level, 1, 10, at);
    oneOf(entry.type, ["ability", "spell", "grimoire"], at);
    int(entry.recall, 0, 10, at);
    text(entry.text, 8000, at);
    counter(entry.counter, at);
  });
  entries(sheet.items, 100, "items", (entry, at) => {
    keysOf(entry, ["ext", "name", "qty", "note"]);
    text(entry.name, 120, at);
    int(entry.qty, 0, 9999, at);
    text(entry.note, 300, at);
  });

  for (const [key, map] of Object.entries(sheet.levelUps)) {
    const level = Number(key);
    assert(String(level) === key && level >= 2 && level <= 10, `levelUps.${key}`);
    const { tier2, tier3, ...own } = map;
    picks(own, OPTIONS, `levelUps.${key}`);
    if (tier2 !== undefined) {
      assert(level >= 5, "tier2 below level 5");
      picks(tier2, OPTIONS.slice(0, 6), `levelUps.${key}.tier2`);
    }
    if (tier3 !== undefined) {
      assert(level >= 8, "tier3 below level 8");
      picks(tier3, OPTIONS, `levelUps.${key}.tier3`);
    }
  }
  entries(sheet.companions, 2, "companions", (entry, at) => {
    keysOf(entry, ["ext", "name", "evasion", "stressMax", "attack", "experiences"]);
    text(entry.name, 120, at);
    int(entry.evasion, 0, 40, at);
    int(entry.stressMax, 0, 12, at);
    keysOf(entry.attack, ["name", "range", "die"]);
    text(entry.attack.name, 120, at);
    oneOf(entry.attack.range, RANGES, at);
    oneOf(entry.attack.die, DICE, at);
    entries(entry.experiences, 8, at, (experience) => {
      keysOf(experience, ["ext", "name", "value"]);
      named(experience.name, 120, at);
      int(experience.value, -10, 10, at);
    });
  });
  keysOf(story, ["background", "connections"]);
  for (const key of ["background", "connections"]) {
    entries(story[key], 1, key, (entry) => {
      keysOf(entry, ["ext", "question", "answer"]);
      assert.equal(entry.ext, key);
      assert.equal(entry.question, "");
      text(entry.answer, 8000, key);
    });
  }

  keysOf(state, ["hp", "stress", "armor", "hope", "scars", "gold", "conditions", "otherState", "loadout", "counters", "companions"]);
  int(state.hp, 0, defense.hpMax, "hp");
  int(state.stress, 0, defense.stressMax, "stress");
  int(state.armor, 0, defense.armorScore, "armor");
  int(state.hope, 0, 6, "hope");
  int(state.scars, 0, 6, "scars");
  keysOf(state.gold, ["handfuls", "bags", "chest"]);
  int(state.gold.handfuls, 0, 10, "handfuls");
  int(state.gold.bags, 0, 10, "bags");
  int(state.gold.chest, 0, 1, "chest");
  for (const [condition, on] of Object.entries(state.conditions)) {
    oneOf(condition, ["hidden", "restrained", "vulnerable"], "conditions");
    assert.equal(on, true);
  }
  text(state.otherState, 120, "otherState");
  assert.doesNotMatch(state.otherState, /[\r\n]/);
  const cards = sheet.cards.map(({ ext }) => ext);
  for (const [ext, on] of Object.entries(state.loadout)) {
    oneOf(ext, cards, "loadout");
    assert.equal(on, true);
  }
  const counted = Object.fromEntries([...sheet.features, ...sheet.cards].filter((entry) => entry.counter).map((entry) => [entry.ext, entry.counter.max]));
  for (const [ext, spent] of Object.entries(state.counters)) {
    assert(ext in counted, `counters.${ext} names nothing`);
    int(spent, 1, counted[ext], `counters.${ext}`);
  }
  assert.deepEqual(Object.keys(state.companions), sheet.companions.map(({ ext }) => ext));
  for (const companion of sheet.companions) {
    keysOf(state.companions[companion.ext], ["stress"]);
    int(state.companions[companion.ext].stress, 0, companion.stressMax, companion.ext);
  }
  return sheet;
}

/* ---- stubs ---- */

/** Runs `build` with the context `index.js` gives, its texts reduced to a tag strip, and checks the result. */
function run(actor) {
  const warnings = [];
  const sheet = build(actor, {
    locale: "fr", prepared: null,
    warn: (code, ref) => warnings.push(ref === undefined ? code : `${code}:${ref}`),
    text: (html, { max }) => html.replace(/<[^>]*>/g, "").trim().slice(0, max),
  });
  return { sheet: check(sheet), state: sheet.state, warnings };
}

let nextId = 0;
const item = (type, name, sys = {}, more = {}) => ({ id: `item${++nextId}`, type, name, sort: nextId, system: sys, ...more });
const weapon = (name, sys = {}, value = {}) => item("weapon", name, {
  equipped: false, secondary: false, burden: "oneHanded",
  attack: { range: "melee", roll: { trait: "agility" }, damage: { main: { type: new Set(["physical"]), value: { multiplier: "prof", dice: "d8", bonus: null, custom: { enabled: false, formula: "" }, ...value } } } },
  itemFeatures: {}, ...sys,
});
const feature = (name, granter, sys = {}) => item("feature", name, { granter, description: `<p>${name}.</p>`, resource: null, actions: new Map(), ...sys });
const card = (name, sys = {}) => item("domainCard", name, { domain: "arcana", level: 1, type: "spell", recallCost: 1, inVault: false, description: "", ...sys });

/** A prepared character with nothing but the numbers the system always prepares. */
function character(items = [], sys = {}, more = {}) {
  const traits = Object.fromEntries(TRAITS.map((trait) => [trait, { value: 0, tierMarked: false }]));
  return {
    id: "actor1", name: "Ysaline", type: "character", items, effects: [], appliedEffects: [], statuses: new Set(),
    system: {
      levelData: { level: { current: 1, changed: 1 }, levelups: {} }, class: {}, multiclass: {}, ancestry: null, community: null, domains: [],
      traits, proficiency: 1, evasion: 10, armorScore: { max: 0, value: 0 }, damageThresholds: { major: 1, severe: 2 },
      resources: { hitPoints: { value: 0, max: 6 }, stress: { value: 0, max: 6 }, hope: { value: 2, max: 6 }, armor: { value: 0, max: 0 } },
      experiences: {}, gold: { coins: 0, handfuls: 1, bags: 0, chests: 0 }, scars: 0, companion: null,
      biography: { background: "", connections: "", characteristics: { pronouns: "" } }, armor: undefined,
      ...sys,
    },
    ...more,
  };
}

const LABELS = { brutal: "Brutal", reliable: "Reliable", heavy: "Heavy" };
beforeEach(() => {
  const table = Object.fromEntries(Object.keys(LABELS).map((key) => [key, { label: `DAGGERHEART.${key}` }]));
  globalThis.CONFIG = { DH: { ITEM: { allWeaponFeatures: () => table, allArmorFeatures: () => table, weaponFeatures: table } } };
  globalThis.game = { i18n: { localize: (key) => LABELS[key.split(".")[1]] ?? key }, settings: { get: () => ({ massiveDamage: { enabled: false } }) } };
});
afterEach(() => {
  delete globalThis.CONFIG;
  delete globalThis.game;
});

/* ---- tests ---- */

test("names the system it converts", () => assert.equal(system, "daggerheart"));

test("a blank character, an actor with no section at all and no actor give a valid sheet", () => {
  const { sheet, state, warnings } = run(character());
  assert.deepEqual(warnings, []);
  assert.deepEqual(sheet.armor, { name: "", baseMajor: 0, baseSevere: 0, baseScore: 0, feature: "" });
  assert.deepEqual(sheet.story, { background: [], connections: [] });
  assert.equal(state.hope, 2);
  for (const actor of [{}, { system: {} }, { system: null, items: null }, null, { system: { class: null, traits: null, levelData: null, gold: null }, items: [null, {}] }]) {
    const odd = run(actor).sheet;
    assert.equal(odd.identity.level, 1);
    assert.equal(odd.defense.stressMax, 6);
  }
});

test("identity reads the items of the getters, the main Spellcast trait first, and drops a homebrew domain", () => {
  const sys = {
    class: { value: { name: "Guerrier" }, subclass: { name: "Appel du Tueur", system: { spellcastingTrait: null, featureState: 2 } } },
    multiclass: { value: { name: "Magicien" }, subclass: { name: "École du Savoir", system: { spellcastingTrait: "knowledge", featureState: 1 } } },
    ancestry: { name: "Elfe/Orc" }, community: { name: "x".repeat(60) }, domains: ["blade", "bone", "sang", "codex", "blade"],
    biography: { characteristics: { pronouns: " elle \n ael " } },
  };
  const { sheet, warnings } = run(character([], sys));
  assert.deepEqual(sheet.identity, {
    level: 1, pronouns: "elle ael", class: "Guerrier", subclass: "Appel du Tueur", multiclass: "Magicien", multiclassSubclass: "École du Savoir",
    ancestry: "Elfe/Orc", community: "x".repeat(40), domains: ["blade", "bone", "codex"], spellcastTrait: "knowledge", subclassStage: 2,
  });
  assert.deepEqual(warnings, ["DOMAIN_UNKNOWN:sang"]);
  sys.class.subclass.system.spellcastingTrait = "presence";
  assert.equal(run(character([], sys)).sheet.identity.spellcastTrait, "presence");
});

test("a number past its bound is clamped and told", () => {
  const actor = character([], { evasion: 55, proficiency: 2.9, scars: 1 });
  actor.system.traits.agility = { value: 14, tierMarked: true };
  actor.system.levelData.level.current = 12;
  actor.system.resources.hope = { value: 7, max: 7 };
  const { sheet, state, warnings } = run(actor);
  assert.deepEqual(sheet.traits.agility, { value: 10, marked: true });
  assert.equal(sheet.defense.evasion, 40);
  assert.equal(sheet.proficiency, 2);
  assert.equal(sheet.identity.level, 10);
  assert.equal(state.hope, 6);
  assert.deepEqual(warnings.sort(), ["HOPE_MAX:7", "VALUE_CLAMPED:defense.evasion", "VALUE_CLAMPED:identity.level", "VALUE_CLAMPED:state.hope", "VALUE_CLAMPED:traits.agility.value"]);
});

test("the massive damage rule follows the world's setting, and a setting that cannot be read is off", () => {
  globalThis.game.settings.get = (scope, key) => (scope === "daggerheart" && key === "VariantRules" ? { massiveDamage: { enabled: true } } : null);
  assert.equal(run(character()).sheet.defense.massiveDamage, true);
  globalThis.game.settings.get = () => { throw new Error("not registered"); };
  assert.equal(run(character()).sheet.defense.massiveDamage, false);
});

test("experiences keep the map's order, skip a blank name and stop at eight", () => {
  const experiences = { a1: { name: "Archiviste", value: 2 }, b2: { name: "  ", value: 2 }, "c d": { name: "Pistage", value: 15 } };
  const { sheet, warnings } = run(character([], { experiences }));
  assert.deepEqual(sheet.experiences, [{ ext: "a1", name: "Archiviste", value: 2 }, { ext: "experience-2", name: "Pistage", value: 10 }]);
  assert.deepEqual(warnings, ["NAME_BLANK:b2", "VALUE_CLAMPED:experiences[experience-2].value"]);
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`e${i}`, { name: `E${i}`, value: 1 }]));
  const cut = run(character([], { experiences: many }));
  assert.equal(cut.sheet.experiences.length, 8);
  assert.deepEqual(cut.warnings, ["LIST_CUT:experiences"]);
});

test("each active slot holds one weapon, in the sheet's order", () => {
  const late = weapon("Second", { equipped: true });
  const first = weapon("Premier", { equipped: true });
  const off = weapon("Bouclier", { equipped: true, secondary: true });
  [first.sort, late.sort, off.sort] = [1, 2, 3];
  const { sheet, warnings } = run(character([late, off, first, weapon("Sac")]));
  assert.deepEqual(sheet.weapons.map(({ name, slot }) => [name, slot]), [["Premier", "primary"], ["Second", "pack"], ["Bouclier", "secondary"], ["Sac", "pack"]]);
  assert.deepEqual(warnings, [`SLOT_TAKEN:${late.id}`]);
});

test("more than twelve weapons keep the equipped ones", () => {
  const { sheet, warnings } = run(character([...Array.from({ length: 13 }, (_, i) => weapon(`Sac ${i}`)), weapon("En main", { equipped: true })]));
  assert.equal(sheet.weapons.length, 12);
  assert.equal(sheet.weapons.at(-1).name, "En main");
  assert.deepEqual(warnings, ["LIST_CUT:weapons"]);
});

test("a weapon's rule trait is resolved, its feature names localized, and the old feature list read", () => {
  const staff = weapon("Bâton", { itemFeatures: { brutal: { value: "brutal" }, gone: { value: "gone" } } }, { dice: "d10", bonus: 3 });
  staff.system.attack.roll.trait = "spellcast";
  staff.system.attack.damage.main.type = new Set(["magical", "physical"]);
  const old = weapon("Ancienne", { itemFeatures: undefined, weaponFeatures: [{ value: "reliable" }, { value: "heavy" }] });
  old.system.attack.damage = { parts: { hitPoints: { type: ["physical"], value: { multiplier: "prof", dice: "d12", bonus: -1 } } } };
  const actor = character([staff, old], { resolveTrait: (trait) => (trait === "spellcast" ? "instinct" : null) });
  const { sheet, warnings } = run(actor);
  assert.deepEqual(sheet.weapons, [
    { ext: staff.id, name: "Bâton", slot: "pack", trait: "instinct", range: "melee", die: 10, bonus: 3, damageType: "magical", burden: "oneHanded", feature: "Brutal" },
    { ext: old.id, name: "Ancienne", slot: "pack", trait: "agility", range: "melee", die: 12, bonus: -1, damageType: "physical", burden: "oneHanded", feature: "Reliable · Heavy" },
  ]);
  assert.deepEqual(warnings, [`DAMAGE_TYPES:${staff.id}`, `CODE_UNKNOWN:${staff.id}`]);
});

test("damage that is not Proficiency dice is written in the feature line, with the codes' defaults told", () => {
  const custom = weapon("Orbe", { itemFeatures: { brutal: { value: "brutal" } } }, { custom: { enabled: true, formula: "@profd6 + @system.traits.agility.value" } });
  const flat = weapon("Lance", {}, { multiplier: "flat", flatMultiplier: 2, dice: "d10", bonus: 4 });
  const odd = weapon("Étrange", { burden: "none" }, { dice: "d3" });
  Object.assign(odd.system.attack, { range: "self", roll: { trait: null } });
  odd.system.attack.damage.main.type = new Set();
  const bare = item("weapon", "Vide", {});
  const actor = character([custom, flat, odd, bare], {}, { getRollData: () => ({ prof: 3, system: { traits: { agility: { value: 2 } } } }) });
  const { sheet, warnings } = run(actor);
  assert.deepEqual(sheet.weapons.map(({ die, bonus, feature: line }) => [die, bonus, line]), [[6, 0, "3d6 + 2 · Brutal"], [10, 4, "2d10 + 4"], [6, 0, ""], [6, 0, ""]]);
  assert.deepEqual(warnings.slice(0, 2), [`FORMULA_CUSTOM:${custom.id}`, `FORMULA_CUSTOM:${flat.id}`]);
  assert.deepEqual(new Set(warnings.filter((code) => code.endsWith(`:${odd.id}`))), new Set([`DIE_UNKNOWN:${odd.id}`, `CODE_UNKNOWN:${odd.id}`, `RANGE_UNKNOWN:${odd.id}`]));
});

/** The prepared unarmed attack, as the Brawler's class feature changes it. */
const unarmed = (formula, more = {}) => ({ name: "Brawler's Strike", range: "melee", roll: { trait: "highest" },
  damage: { main: { type: new Set(["physical"]), value: { custom: { enabled: true, formula } } } }, ...more });
const fighter = (items, attack) => character(items, { attack, resolveTrait: (trait) => (trait === "highest" ? "finesse" : null) }, { getRollData: () => ({ prof: 3 }) });

test("an unarmed attack with dice of its own is the primary weapon, its whole formula in the feature line", () => {
  const { sheet, warnings } = run(fighter([weapon("Dague")], unarmed("@profd8 + @profd6")));
  assert.deepEqual(sheet.weapons[0], { ext: "unarmed", name: "Brawler's Strike", slot: "primary", trait: "finesse", range: "melee", die: 8, bonus: 0,
    damageType: "physical", feature: "3d8 + 3d6" });
  assert.deepEqual(sheet.weapons.map(({ name, slot }) => [name, slot]), [["Brawler's Strike", "primary"], ["Dague", "pack"]]);
  assert.deepEqual(warnings, ["FORMULA_CUSTOM:weapons[unarmed]"]);
});

test("the unarmed attack is not sent as everyone has it, nor with a weapon in hand, nor when there is none", () => {
  for (const actor of [fighter([], unarmed("@profd4")), fighter([], unarmed(" @profd4 ")), fighter([], unarmed("")), fighter([], undefined)]) {
    const { sheet, warnings } = run(actor);
    assert.deepEqual([sheet.weapons, warnings], [[], []]);
  }
  for (const secondary of [false, true]) {
    const { sheet, warnings } = run(fighter([weapon("Dague", { equipped: true, secondary })], unarmed("@profd8 + @profd6")));
    assert.deepEqual([sheet.weapons.map(({ name }) => name), warnings], [["Dague"], []]);
  }
});

test("an unarmed attack changed in its trait, range or type alone is sent, with nothing to add to its dice", () => {
  const type = { damage: { main: { type: new Set(["magical"]), value: { custom: { enabled: true, formula: "@profd4" } } } } };
  for (const [more, key, value] of [[{ roll: { trait: "presence" } }, "trait", "presence"], [{ range: "close", roll: { trait: "strength" } }, "range", "close"], [type, "damageType", "magical"]]) {
    const { sheet, warnings } = run(fighter([], unarmed("@profd4", more)));
    assert.deepEqual([sheet.weapons[0][key], sheet.weapons[0].die, sheet.weapons[0].feature, warnings], [value, 4, "", []]);
  }
  const { sheet, warnings } = run(fighter([], unarmed("@profd10 + 2")));
  assert.deepEqual([sheet.weapons[0].die, sheet.weapons[0].bonus, sheet.weapons[0].feature, warnings], [10, 2, "", []]);
});

test("the unarmed attack counts among the twelve weapons", () => {
  const { sheet, warnings } = run(fighter(Array.from({ length: 12 }, (_, i) => weapon(`Sac ${i}`)), unarmed("@profd8 + @profd6")));
  assert.equal(sheet.weapons.length, 12);
  assert.equal(sheet.weapons[0].ext, "unarmed");
  assert.deepEqual(new Set(warnings), new Set(["FORMULA_CUSTOM:weapons[unarmed]", "LIST_CUT:weapons"]));
});

test("a name made of characters that cannot travel is a blank name, never an empty one the site refuses", () => {
  const { sheet, warnings } = run(character([item("domainCard", "\u0001\u0002"), weapon("Da\u0007gue")]));
  assert.deepEqual([sheet.cards, sheet.weapons[0].name], [[], "Dague"]);
  assert.ok(warnings.some((warning) => warning.startsWith("NAME_BLANK")), warnings.join());
});

test("the worn armor is the armor, another one is an item noted in figures", () => {
  const worn = item("armor", "Cuir", { equipped: true, baseThresholds: { major: 6, severe: 13 }, armor: { max: 3, current: 1 }, itemFeatures: { heavy: { value: "heavy" } } });
  const spare = item("armor", "Plates", { equipped: false, baseThresholds: { major: 8, severe: 17 }, armor: { max: 4, current: 0 }, quantity: 2 });
  const potion = item("consumable", "Potion", { quantity: 0, description: "<p>Soigne</p>\n<p>1d4 Points de vie.</p>" });
  const rope = item("loot", "Corde", { quantity: 12000, description: null });
  const { sheet, warnings } = run(character([worn, spare, potion, rope], { armor: worn }));
  assert.deepEqual(sheet.armor, { name: "Cuir", baseMajor: 6, baseSevere: 13, baseScore: 3, feature: "Heavy" });
  assert.deepEqual(sheet.items.map(({ name, qty, note }) => [name, qty, note.replace(/ +/g, " ")]),
    [["Plates", 2, "8 / 17 · 4"], ["Potion", 0, "Soigne 1d4 Points de vie."], ["Corde", 9999, ""]]);
  assert.deepEqual(warnings, [`VALUE_CLAMPED:items[${rope.id}].qty`]);
});

test("a feature's source and stage come from what granted it", () => {
  const granted = [
    ["hope", { type: "class", identifier: "hope" }], ["class", { type: "class", identifier: "class" }], ["ancestry", { type: "ancestry", identifier: "primary" }],
    ["community", { type: "community" }], ["other", { type: "transformation" }], ["other", null], ["multiclass", { type: "class", multiclass: true }],
  ];
  const stages = [["foundation", 1], ["specialization", 2], ["mastery", 3]];
  const later = feature("Plus tard", { type: "subclass", identifier: "specialization", multiclass: true });
  const strange = feature("Étrange", { type: "subclass", identifier: "autre" });
  const items = [...granted.map(([source, granter], i) => feature(`${source} ${i}`, granter)), ...stages.map(([identifier]) => feature(identifier, { type: "subclass", identifier })),
    feature("Acquis", { type: "subclass", identifier: "foundation", multiclass: true }), later, strange,
    feature("Ancien", undefined, { originItemType: "subclass", identifier: "mastery", multiclassOrigin: false })];
  items.forEach((entry, index) => { entry.sort = index; });
  const { sheet, warnings } = run(character(items, { class: { subclass: { system: { featureState: 1 } } }, multiclass: { subclass: { system: { featureState: 1 } } } }));
  assert.deepEqual(sheet.features.slice(0, granted.length).map(({ source, stage }) => [source, stage]), granted.map(([source]) => [source, undefined]));
  assert.deepEqual(sheet.features.slice(granted.length).map(({ name, source, stage }) => [name, source, stage]), [
    // Above the character's stage and kept: the sheet draws them as not gained yet.
    ["foundation", "subclass", 1], ["specialization", "subclass", 2], ["mastery", "subclass", 3],
    // The sheet cannot draw a multiclass feature as not gained: « Plus tard » waits.
    ["Acquis", "multiclass", 1], ["Étrange", "subclass", 1], ["Ancien", "subclass", 3],
  ]);
  assert.deepEqual(warnings, [`CODE_UNKNOWN:${strange.id}`]);
});

test("counters: the two progressions, an action's uses, the recoveries and the Hope price", () => {
  const simple = (more) => ({ type: "simple", value: 1, max: "3", recovery: "longRest", progression: "increasing", ...more });
  const action = (more) => new Map([["a1", { cost: [{ key: "stress", value: 1 }] }], ["a2", { cost: [{ key: "hope", value: 3 }], ...more }]]);
  const up = feature("Monte", null, { resource: simple() });
  const down = feature("Descend", null, { resource: simple({ progression: "decreasing", recovery: "scene" }) });
  const full = feature("Intact", null, { resource: simple({ progression: "decreasing", value: 3, recovery: null }) });
  const uses = feature("Action", null, { actions: action({ uses: { value: 1, max: "1", recovery: "shortRest" } }) });
  const unused = feature("Jamais", null, { resource: simple({ max: null, value: 0 }), actions: action({ uses: { value: null, max: "2", recovery: "session" } }) });
  const dice = feature("Dés", null, { resource: simple({ type: "diceValue" }) });
  const none = feature("Aucune", null, { resource: simple({ max: "@traits.agility.value" }) });
  const { sheet, state, warnings } = run(character([up, down, full, uses, unused, dice, none], {}, { getRollData: () => ({ traits: { agility: { value: 0 } } }) }));
  assert.deepEqual(sheet.features.map(({ counter: value }) => value && [value.max, value.recovery]),
    [[3, "longRest"], [3, "none"], [3, "none"], [1, "shortRest"], [2, "session"], null, null]);
  assert.deepEqual(state.counters, { [up.id]: 1, [down.id]: 2, [uses.id]: 1 });
  assert.deepEqual(sheet.features.map(({ hopeCost }) => hopeCost), [undefined, undefined, undefined, 3, 3, undefined, undefined]);
  assert.deepEqual(warnings, []);
});

test("a maximum is arithmetic on the roll data, never code", () => {
  const data = { prof: 4, level: 7, system: { traits: { knowledge: { value: -1 }, presence: { value: "3" } } } };
  const cases = {
    "max(@system.traits.knowledge.value, 1)": 1, "@system.traits.presence.value + 1": 4, "ceil(@level / 2)": 4, "@prof * 2 - (1 + 1)": 6,
    "Math.floor(@level/2)": 3, "min(9, @prof, 5)": 4, "-@system.traits.knowledge.value": 1, "@level % 4": 3, " 2 ": 2,
    "1d4": null, "@missing": null, "globalThis.x = 1": null, "constructor(1)": null, "max(": null, "1 1": null, "(2": null, "1/0": null, 25: null, "0 - 2": undefined,
  };
  for (const [max, expected] of Object.entries(cases)) {
    const one = card("Carte", { resource: { type: "simple", value: 0, max, progression: "increasing" } });
    one.getRollData = () => data;
    const { sheet, warnings } = run(character([one]));
    assert.equal(sheet.cards[0].counter?.max ?? null, expected ?? null, max);
    assert.deepEqual(warnings, expected === null ? [`COUNTER_DROPPED:${one.id}`] : [], max);
  }
  const loose = card("Jetons", { resource: { type: "simple", value: 4, max: null, progression: "increasing" } });
  assert.deepEqual(run(character([loose])).warnings, [`COUNTER_DROPPED:${loose.id}`]);
  const broken = card("Panne", { resource: { type: "simple", value: 0, max: "@prof" } });
  broken.getRollData = () => { throw new Error("no data"); };
  assert.deepEqual(run(character([broken])).warnings, [`COUNTER_DROPPED:${broken.id}`]);
});

test("cards: the loadout mark is in the state, a homebrew domain is blank, a nameless card is left out", () => {
  const hand = card("Main");
  const vault = card("Coffre", { inVault: true, domain: "sang", level: 14, type: "rituel", recallCost: 2 });
  const blank = card("  ");
  const { sheet, state, warnings } = run(character([hand, vault, blank]));
  assert.deepEqual(state.loadout, { [hand.id]: true });
  assert.deepEqual(sheet.cards[1], { ext: vault.id, name: "Coffre", domain: "", level: 10, type: "ability", recall: 2, text: "", counter: null });
  assert.deepEqual(warnings, [`NAME_BLANK:${blank.id}`, `VALUE_CLAMPED:cards[${vault.id}].level`, `CODE_UNKNOWN:${vault.id}`]);

  const cut = run(character([...Array.from({ length: 22 }, (_, i) => card(`Coffre ${i}`, { inVault: true })), hand]));
  assert.equal(cut.sheet.cards.length, 20);
  assert.deepEqual(cut.state.loadout, { [hand.id]: true });
  assert.deepEqual(cut.warnings, ["LIST_CUT:cards"]);
});

test("the ledger counts each level's options and files a lower tier's under that tier", () => {
  const took = (...options) => ({ achievements: null, selections: options.map(([type, tier], i) => ({ type, tier, checkboxNr: i + 1 })) });
  const levelups = {
    2: took(["trait", 2], ["trait", 2]), 3: took(), 5: took(["multiclass", 3]), 6: took(["trait", 3], ["hitPoint", 2]), 7: took(["proficiency", 3]),
    8: took(["stress", 2], ["subclass", 3]), 9: took(["evasion", 4], ["evasion", 3]),
  };
  const { sheet, warnings } = run(character([], { levelData: { level: { current: 9 }, levelups } }));
  assert.deepEqual(sheet.levelUps, {
    2: { trait: 2 }, 5: { multiclass: 1 }, 6: { trait: 1, tier2: { hitPoint: 1 } }, 7: { proficiency: 1 }, 8: { tier2: { stress: 1 }, tier3: { subclass: 1 } },
    9: { evasion: 1, tier3: { evasion: 1 } },
  });
  assert.deepEqual(warnings, []);

  const homebrew = { 4: took(["dice", 2], ["stress", 2], ["stress", 2], ["stress", 2]), 6: took(["proficiency", 2], ["proficiency", 3], ["proficiency", 3]), 8: took(["dice", 4]), 11: took(["trait", 4]) };
  const trimmed = run(character([], { levelData: { level: { current: 10 }, levelups: homebrew } }));
  assert.deepEqual(trimmed.sheet.levelUps, { 4: { stress: 2 }, 6: { proficiency: 1 } });
  assert.deepEqual(trimmed.warnings, ["LEDGER_TRIMMED:4", "LEDGER_TRIMMED:6", "LEDGER_TRIMMED:8", "LEDGER_TRIMMED:11"]);

  // A world's own tiers: tier 2 ends at level 3 with three options, tier 3 runs 4 to 6, tier 4 starts at 7. A pick
  // the book prints in a lower tier stays; one from a higher tier, and a third pick, have no place on the sheet.
  const tiers = { 3: took(["trait", 2], ["hitPoint", 2], ["stress", 2]), 4: took(["evasion", 3], ["hitPoint", 3]), 6: took(["trait", 3], ["experience", 2]), 7: took(["proficiency", 4]) };
  const custom = run(character([], { levelData: { level: { current: 7 }, levelups: tiers } }));
  assert.deepEqual(custom.sheet.levelUps, { 3: { trait: 1, hitPoint: 1 }, 6: { trait: 1, tier2: { experience: 1 } } });
  assert.deepEqual(custom.warnings, ["LEDGER_TRIMMED:3", "LEDGER_TRIMMED:4", "LEDGER_TRIMMED:7"]);
});

test("the companion is another actor, and a broken link is none", () => {
  const companion = {
    id: "compagnon1", name: "Braise", system: {
      evasion: 12, resources: { stress: { value: 2, max: 4 } }, experiences: { experience1: { name: "Flair", value: 3 }, experience2: { name: "", value: 2 } },
      attack: { name: "Crocs", range: "close", damage: { main: { type: new Set(["physical"]), value: { multiplier: "prof", dice: "d8" } } } },
    },
  };
  const { sheet, state, warnings } = run(character([], { companion }));
  assert.deepEqual(sheet.companions, [{ ext: "compagnon1", name: "Braise", evasion: 12, stressMax: 4, attack: { name: "Crocs", range: "close", die: 8 }, experiences: [{ ext: "experience1", name: "Flair", value: 3 }] }]);
  assert.deepEqual(state.companions, { compagnon1: { stress: 2 } });
  assert.deepEqual(warnings, ["NAME_BLANK:experience2"]);
  for (const broken of ["Actor.gone", {}, { id: "x" }]) assert.deepEqual(run(character([], { companion: broken })).sheet.companions, []);
});

test("the story is one entry per text, none for a text with only empty tags", () => {
  const biography = { background: "<p>Née au port.</p>", connections: "<p>&nbsp;</p>\n<p></p>" };
  assert.deepEqual(run(character([], { biography })).sheet.story, { background: [{ ext: "background", question: "", answer: "Née au port." }], connections: [] });
});

test("play state: marked slots, gold, the three conditions and the other statuses by name", () => {
  const effects = [
    { name: "Vulnerable", statuses: new Set(["vulnerable"]) }, { name: "Restrained", statuses: new Set(["restrain"]) }, { name: "Prone", statuses: new Set(["prone"]) },
    { name: "Prone", statuses: new Set(["prone"]) }, { name: "Bénédiction", statuses: new Set() },
  ];
  const actor = character([], {
    armorScore: { max: 3, value: 2 }, scars: 2, gold: { coins: 4, handfuls: 12, bags: 3, chests: 2 },
    resources: { hitPoints: { value: 4, max: 6 }, stress: { value: 9, max: 7 }, hope: { value: 3, max: 4 }, armor: { value: 2, max: 3 } },
  }, { statuses: new Set(["vulnerable", "restrain", "prone"]), effects, appliedEffects: effects });
  const { state, warnings } = run(actor);
  assert.deepEqual(state, {
    hp: 4, stress: 7, armor: 2, hope: 3, scars: 2, gold: { handfuls: 10, bags: 3, chest: 1 }, conditions: { vulnerable: true }, otherState: "Restrained, Prone",
    loadout: {}, counters: {}, companions: {},
  });
  assert.deepEqual(warnings, ["VALUE_CLAMPED:state.gold.handfuls", "CHESTS_CLAMPED", "COINS_DROPPED"]);
});

test("an active beastform blocks the sheet, a switched-off one does not", () => {
  const beast = { type: "beastform", disabled: false, statuses: new Set() };
  const isBlocked = (error) => error instanceof FullSheetBlocked && error.reason === "BEASTFORM";
  assert.throws(() => run(character([], {}, { effects: [beast] })), isBlocked);
  assert.throws(() => run(character([], { activeBeastform: beast })), isBlocked);
  assert.doesNotThrow(() => run(character([], {}, { effects: [{ ...beast, disabled: true }] })));
});

/* ---- captured actors ---- */

/** A captured actor with its documents linked again, as the system's getters link them. */
function revive(source) {
  const actor = structuredClone(source);
  const byId = new Map(actor.items.map((entry) => [entry.id, entry]));
  const linked = (id) => byId.get(id);
  const { system: sys } = actor;
  for (const key of ["class", "multiclass"]) sys[key] = { value: linked(sys[key].value), subclass: linked(sys[key].subclass) };
  for (const key of ["ancestry", "community", "armor"]) sys[key] = linked(sys[key]) ?? null;
  for (const effect of actor.appliedEffects) effect.statuses = new Set(effect.statuses);
  actor.statuses = new Set(actor.statuses);
  actor.getRollData = () => ({ ...sys, system: sys, prof: sys.proficiency, level: sys.levelData.level.current, tier: actor.tier, cast: actor.cast });
  return actor;
}

for (const [name, { actor, weaponFeatures, armorFeatures, expected, warnings: expectedWarnings }] of Object.entries(captured.characters)) {
  test(`captured from Foundry: ${name}`, () => {
    Object.assign(globalThis.CONFIG.DH.ITEM, { allWeaponFeatures: () => weaponFeatures, allArmorFeatures: () => armorFeatures });
    globalThis.game.i18n.localize = (key) => key;
    const { sheet, warnings } = run(revive(actor));
    assert.deepEqual(sheet, expected);
    assert.deepEqual(warnings, expectedWarnings);
  });
}

test("a weapon's and an armor's features say what they do", () => {
  const table = { paired: { label: "Paired", description: "@Resolve[@item.tier + 1|sign]{Tier + 1} to primary weapon damage" }, own: { label: "Homemade", description: "" }, bare: { label: "Bare", description: "DAGGERHEART.missing" } };
  globalThis.CONFIG.DH.ITEM.allWeaponFeatures = () => table;
  const { sheet } = run(character([weapon("Dague", { itemFeatures: { paired: { value: "paired" }, own: { value: "own" }, bare: { value: "bare" } } })]));
  assert.equal(sheet.weapons[0].feature, "Paired: Tier + 1 to primary weapon damage · Homemade · Bare");
});

test("uses that come back together are one counter, the others are not added", () => {
  const uses = (max, value, recovery = "longRest") => ({ uses: { max: String(max), value, recovery } });
  const songs = feature("Gifted Performer", null, { actions: new Map([["a", uses(1, 1)], ["b", uses(1, 0)], ["c", uses(1, 1)], ["d", uses(2, 2, "shortRest")]]) });
  const { sheet, state, warnings } = run(character([songs]));
  assert.deepEqual([sheet.features[0].counter, state.counters, warnings], [{ max: 3, recovery: "longRest" }, { [songs.id]: 2 }, [`COUNTER_DROPPED:${songs.id}`]]);
  const both = feature("Dark Army", null, { resource: { type: "simple", max: "4", value: 1, recovery: "longRest", progression: "increasing" }, actions: new Map([["a", uses(1, 1)]]) });
  const army = run(character([both]));
  assert.deepEqual([army.sheet.features[0].counter.max, army.state.counters, army.warnings], [4, { [both.id]: 1 }, [`COUNTER_DROPPED:${both.id}`]]);
});

test("a feature line too long keeps every name, and a rule only Foundry can fill in is left out", () => {
  const long = "word ".repeat(50).trim();
  globalThis.CONFIG.DH.ITEM.allWeaponFeatures = () => ({ a: { label: "First", description: long }, b: { label: "Second", description: long }, c: { label: "Versatile", description: "As @Lookup[@item.x]{Trait}" } });
  const { sheet, warnings } = run(character([weapon("Lame", { itemFeatures: { a: { value: "a" }, b: { value: "b" }, c: { value: "c" } } })]));
  const { ext, feature: shown } = sheet.weapons[0];
  assert.match(shown, /^First: (word )+word… · Second: (word )+word… · Versatile$/);
  assert.ok(shown.length > 250 && shown.length <= 300);
  assert.deepEqual(warnings, [`TEXT_TRUNCATED:${ext}`]);
});
