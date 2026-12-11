import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";

import { build, system } from "../scripts/atlas/full-sheet/dnd5e.js";
import { labelsFor } from "../scripts/atlas/full-sheet/dnd5e-labels.js";
import { contractProblems, pageTotals } from "./fixtures/full-sheet/dnd5e-contract.mjs";

const FIXTURES = new URL("./fixtures/full-sheet/", import.meta.url);
const LOCALES = ["fr", "en", "es", "de", "it"];
const settings = { rulesVersion: "modern", levelingMode: "xp" };
const before = { game: globalThis.game, CONFIG: globalThis.CONFIG, dnd5e: globalThis.dnd5e };

beforeEach(() => {
  Object.assign(settings, { rulesVersion: "modern", levelingMode: "xp" });
  globalThis.game = { system: { id: "dnd5e", version: "6.1.2" }, settings: { get: (scope, key) => settings[key] } };
  globalThis.CONFIG = { DND5E: { alignments: { cg: "Chaotique et gentil" }, conditionTypes: { diseased: { name: "Malade" } }, damageTypes: { sonic: { label: "Sonique" } } } };
  globalThis.dnd5e = { documents: { Trait: { keyLabel: (key) => ({ lute: "Lute", longsword: "Longsword", ALL: "All languages" })[key] } } };
});
afterEach(() => Object.assign(globalThis, before));

/** The converter's output with the raw descriptions in place of the texts, checked against the contract. */
function convert(actor, { locale = "fr", strict = true } = {}) {
  const warnings = [];
  const sheet = build(actor, { locale, prepared: null, warn: (code, ref) => warnings.push(ref ? `${code}:${ref}` : code),
    text: (html, { after = "", max = 8000 } = {}) => `${html}${after}`.trim().slice(0, max) });
  if (strict) assert.deepEqual(contractProblems(sheet), []);
  return { sheet, warnings };
}

let nextId = 0;
const item = (type, name, data = {}, more = {}) => ({ id: `item${String(nextId += 1).padStart(12, "0")}`, type, name, sort: nextId, flags: {}, system: data, ...more });
const character = (data = {}, items = [], more = {}) => ({ id: "actor00000000001", type: "character", name: "Test", system: data, items, statuses: new Set(), ...more });

const fighter = (levels = 1, more = {}) => item("class", "Fighter", { identifier: "fighter", levels, hd: { denomination: "d10", spent: 0 }, spellcasting: { progression: "none" } }, more);
const attack = (toHit, formula, damageType, more = {}) => ({ id: "attack0000000001", type: "attack", name: "", labels: { toHit, damage: [{ formula, damageType }] },
  damage: { includeBase: true, parts: [] }, ...more });
const longsword = (more = {}) => item("weapon", "Longsword", {
  equipped: true, attackType: "melee", type: { value: "martialM", baseItem: "longsword" }, mastery: "sap", properties: new Set(["ver"]),
  range: { value: null, long: null, reach: 5, units: "ft" }, weight: { value: 3, units: "lb" }, price: { value: 15, denomination: "gp" },
  damage: { base: { number: 1, denomination: 8, types: new Set(["slashing"]) }, versatile: { number: null, denomination: null } },
  activities: [attack("+5", "1d8 + 3", "slashing")], ...more,
});
const saveSpell = (name, data = {}, more = {}) => item("spell", name, {
  level: 1, school: "evo", prepared: 1, method: "spell", sourceItem: "class:fighter", range: { value: 60, units: "ft" }, activation: { type: "action", value: 1 },
  duration: { units: "inst" }, properties: new Set(["vocal"]),
  activities: [{ id: "save000000000001", type: "save", labels: { damage: [{ formula: "8d6", damageType: null }] }, save: { ability: new Set(["dex"]), dc: { value: 15 } },
    damage: { onSave: "half", parts: [{ types: new Set(["fire", "cold"]) }] } }], ...data,
}, more);

test("the converter names its system, and an empty character gives a valid sheet in every language and edition", () => {
  assert.equal(system, "dnd5e");
  for (const rulesVersion of ["modern", "legacy"]) {
    settings.rulesVersion = rulesVersion;
    for (const locale of LOCALES) {
      const { sheet, warnings } = convert(character(), { locale });
      assert.equal(sheet.edition, rulesVersion === "modern" ? "2024" : "2014");
      assert.deepEqual(warnings, []);
    }
  }
  convert({}); // not even a system
});

test("the edition is the one the push states: 2014 when the setting does not exist, and then nothing of 2024", () => {
  globalThis.game.settings.get = () => { throw new Error("not registered"); };
  const { sheet } = convert(character({}, [item("feat", "Alert", { type: { value: "feat", subtype: "origin" } }), longsword()]));
  assert.equal(sheet.edition, "2014");
  assert.ok(!("originFeat" in sheet.identity) && !("masteries" in sheet.proficiencies) && !("mastery" in sheet.attacks[0]));
  assert.equal(sheet.identity.milestone, false);
});

test("a save, a skill and a tool print Foundry's total, whatever ability or bonus is behind it", () => {
  const { sheet } = convert(character({
    abilities: { str: { value: 16, save: { value: 5, prof: { multiplier: 1 } } }, dex: { value: 14, save: { value: 4, prof: { multiplier: 0 } } }, int: { value: 8 } },
    // Stealth on Intelligence, Perception with half a proficiency rounded up and a passive score of its own.
    skills: { ste: { value: 1, total: 1, passive: 11 }, prc: { value: 0.5, total: 2, passive: 17 }, ins: { value: 0, total: 0, passive: 10 } },
    tools: { lute: { value: 2, total: 9 }, thief: { value: 0, total: 2 } },
  }, [fighter(5)]));
  const page = pageTotals(sheet);
  assert.deepEqual([page.saves.str, page.saves.dex, page.skills.ste, page.skills.prc, page.passives.prc, page.tools.lute], [5, 4, 1, 2, 17, 9]);
  assert.deepEqual(sheet.abilities.str, { score: 16, save: 1, saveBonus: -1 });
  assert.deepEqual(sheet.passives, { prc: 17 }, "a passive score is sent only when it is not 10 + the skill");
  assert.deepEqual(sheet.proficiencies.tools, [{ ext: "tool:lute", name: "Lute", prof: 2, bonus: 3 }]);
});

test("lengths are in metres, and a sense the site cannot hold in whole metres is written out", () => {
  const attributes = { movement: { speeds: { walk: 25, fly: 60, swim: 0, climb: 15, jump: 12 }, units: "ft", hover: true },
    senses: { ranges: { darkvision: 60, blindsight: 15 }, units: "ft", special: "Smell" } };
  const { sheet } = convert(character({ attributes, traits: { languages: { value: new Set(["common"]), communication: { telepathy: { value: 60, units: "ft" } } } } }));
  assert.equal(sheet.combat.speed, 7.5);
  assert.equal(sheet.combat.otherSpeeds, "vol 18 m (stationnaire), escalade 4,5 m");
  assert.deepEqual(sheet.combat.senses, { darkvision: 18 });
  assert.equal(sheet.combat.sensesNote, "vision aveugle 4,5 m, Smell");
  assert.equal(sheet.proficiencies.languages.custom, "télépathie 18 m");
  assert.equal(convert(character({ attributes }), { locale: "en" }).sheet.combat.otherSpeeds, "fly 18 m (hover), climb 4.5 m");
  assert.equal(convert(character({ attributes: { movement: { speeds: { walk: 9 }, units: "m" } } })).sheet.combat.speed, 9, "a world in metres is sent as it is");
});

test("older releases: flat speeds and senses, plain saves, hit dice and preparation under their older names", () => {
  const { sheet } = convert(character({
    abilities: { wis: { value: 16, proficient: 1, save: 5, dc: 13, attack: 5 } },
    attributes: { movement: { walk: 30, units: "ft" }, senses: { darkvision: 60, units: "ft" }, hp: { max: 10, tempmax: 2, value: 4 } },
  }, [
    item("class", "Cleric", { identifier: "cleric", levels: 1, hitDice: "d8", hitDiceUsed: 1, spellcasting: { progression: "full", ability: "wis" } }, { id: "cleric0000000001" }),
    item("spell", "Bless", { level: 1, school: "enc", preparation: { mode: "prepared", prepared: true }, sourceClass: "cleric" }),
    item("spell", "Bane", { level: 1, school: "enc", preparation: { mode: "prepared", prepared: false } }),
    item("spell", "Hex", { level: 1, school: "enc", preparation: { mode: "pact" } }),
    item("spell", "Aid", { level: 2, school: "abj", preparation: { mode: "always" } }),
    item("backpack", "Sack", { currency: { gp: 4 } }),
  ]));
  assert.deepEqual([sheet.combat.speed, sheet.combat.senses.darkvision, sheet.combat.hpMax, sheet.state.hitDice[8]], [9, 18, 12, 1]);
  assert.deepEqual([sheet.classes[0].hitDie, sheet.classes[0].spellDc, sheet.classes[0].spellAttack], [8, 13, 5]);
  assert.equal(pageTotals(sheet).saves.wis, 5);
  assert.deepEqual(sheet.spells.map((entry) => entry.prep), ["prepared", "no", "prepared", "always"]);
  assert.equal(sheet.spells[0].castingClassExt, "cleric0000000001");
  assert.equal(sheet.coins.gp, 4);
});

test("what has no code on the site goes to the free text, and a resistance says what passes through it", () => {
  const { sheet } = convert(character({ traits: {
    dr: { value: new Set(["fire", "slashing", "falling", "sonic"]), bypasses: new Set(["mgc"]), custom: "Doom; Gloom" },
    di: { value: new Set(["ALL"]) }, dm: { amount: { slashing: "-3", cold: "" } }, ci: { value: new Set(["charmed", "exhaustion", "diseased"]) },
    weaponProf: { value: new Set(["sim", "longsword"]), mastery: { value: new Set(["longsword"]), bonus: new Set(["push"]) } },
    languages: { value: new Set(["common", "ALL"]), custom: "Argot" },
  } }));
  assert.deepEqual(sheet.combat.resist, { value: ["fire", "slashing", "falling"], custom: "Sonique, Doom, Gloom, dégâts physiques sauf ceux des armes magiques, -3 tranchant" });
  assert.deepEqual(sheet.combat.immune, { value: [], custom: "tous les dégâts" });
  assert.deepEqual(sheet.combat.conditionImmune, { value: ["charmed", "exhaustion"], custom: "Malade" });
  assert.deepEqual(sheet.proficiencies.weapons, { value: ["sim"], custom: "épée longue" });
  assert.deepEqual(sheet.proficiencies.masteries, ["épée longue"]);
  assert.deepEqual(sheet.proficiencies.languages, { value: ["common"], custom: "All languages, Argot" });
});

test("a free alignment is matched in the world's words and the site's; an unknown one is left out with a warning", () => {
  const aligned = (alignment) => convert(character({ details: { alignment } }));
  const typed = ["True neutral", "Neutral", "neutre bon", "CHAOTIQUE ET GENTIL", "Unaligned", ""];
  assert.deepEqual(typed.map((text) => aligned(text).sheet.identity.alignment), ["tn", "tn", "ng", "cg", "unaligned", null]);
  const odd = aligned("Mostly harmless");
  assert.equal(odd.sheet.identity.alignment, null);
  assert.deepEqual(odd.warnings, ["CODE_UNKNOWN:identity.alignment"]);
});

test("classes: the subclass by the class it names, a third caster, the scales, odd dice and levels", () => {
  settings.levelingMode = "noxp";
  const base = fighter(7, { id: "fighter000000001", advancement: { byType: { ScaleValue: [{ identifier: "second-wind", name: "Second Wind" },
    { identifier: "aura", title: "Aura", configuration: { type: "distance", distance: { units: "" } } }] } } });
  const knight = item("subclass", "Eldritch Knight", { identifier: "eldritch-knight", classIdentifier: "fighter", spellcasting: { progression: "third", ability: "int", preparation: { max: 5 } } });
  const other = item("class", "Commoner", { identifier: "commoner", levels: 25, hd: { denomination: "d4", spent: 1 } });
  const { sheet, warnings } = convert(character({
    details: { originalClass: base.id }, abilities: { int: { value: 16, dc: 14, attack: { value: 6 } } },
    scale: { fighter: { "second-wind": { display: "3" }, aura: { display: "10 ft", value: 10 } }, "eldritch-knight": { die: { display: "1d8" } }, elf: { x: { display: "1" } } },
  }, [base, knight, other]));
  assert.equal(sheet.identity.milestone, true);
  assert.deepEqual(sheet.classes[0], { ext: base.id, name: "Fighter", subclass: "Eldritch Knight", level: 7, hitDie: 10, original: true, castingAbility: "int",
    scales: [{ name: "Second Wind", value: "3" }, { name: "Aura", value: "3 m" }, { name: "die", value: "1d8" }], spellDc: 14, spellAttack: 6, preparedMax: 5 });
  assert.deepEqual([sheet.classes[1].level, sheet.classes[1].hitDie], [20, null]);
  assert.deepEqual(warnings, ["CODE_UNKNOWN:classes.hitDie", "VALUE_CLAMPED:classes.level"]);
});

test("attacks: the weapons in hand, two lines for a versatile one, and the rest in the note", () => {
  const sword = longsword();
  const bolts = { toHit: "+4 + 1d4", damage: [{ formula: "1d8 + 2", damageType: "piercing" }, { formula: "2d6", damageType: "radiant" }] };
  const bow = item("weapon", "Light Crossbow", { equipped: true, attackType: "ranged", properties: new Set(["amm", "lod", "two"]), range: { value: 80, long: 320, units: "ft" },
    damage: { base: { number: 1, denomination: 8, types: new Set(["piercing"]) } }, activities: [attack("", "", "", { labels: bolts })] });
  const axe = item("weapon", "Handaxe", { equipped: true, attackType: "melee", properties: new Set(["lgt", "thr"]), range: { value: 20, long: 60, units: "ft" },
    activities: [attack("- 1", "1d6 - 1", "slashing")] });
  const net = item("weapon", "Net", { equipped: true, activities: [attack("+2", "", null, { labels: { toHit: "+2", damage: [] } })] });
  const { sheet } = convert(character({ traits: { weaponProf: { mastery: { value: new Set(["longsword"]) } } } }, [sword, bow, axe, longsword({ equipped: false }), net]));
  const id = (weapon) => `${weapon.id}.attack0000000001`;
  assert.deepEqual(sheet.attacks, [
    { ext: id(sword), name: "Longsword", kind: "attack", bonus: 5, damage: "1d8+3", damageType: "tranchant", note: "Corps à corps", mastery: "sap" },
    { ext: `${id(sword)}.v`, name: "Longsword (à deux mains)", kind: "attack", bonus: 5, damage: "1d10+3", damageType: "tranchant", note: "Corps à corps", mastery: "sap" },
    { ext: id(bow), name: "Light Crossbow", kind: "attack", bonus: 4, damage: "1d8+2", damageType: "perforant", note: "24/96 m, munitions, chargement, à deux mains, +1d4 au jet d’attaque, + 2d6 radiant" },
    { ext: id(axe), name: "Handaxe", kind: "attack", bonus: -1, damage: "1d6-1", damageType: "tranchant", note: "Corps à corps, lancer 6/18 m, légère" },
  ]);
  const german = convert(character({}, [bow]), { locale: "de" }).sheet.attacks[0];
  assert.deepEqual([german.damage, german.note], ["1d8+2", "24/96 m, Geschosse, laden, zweihändig, +1W4 auf den Angriffswurf, + 2W6 Gleißend"], "only the printed dice are translated");
});

test("attacks: what Foundry does to the dice is printed, and the page gets dice it can roll", () => {
  const glaive = item("weapon", "Glaive", { equipped: true, attackType: "melee", activities: [attack("+9", "1d10min3 + 2d6min3 + 5", "slashing")] });
  const [line] = convert(character({}, [glaive])).sheet.attacks;
  assert.deepEqual([line.damage, line.note], ["1d10+2d6+5", "1d10min3+2d6min3+5, Corps à corps"]);
  const long = item("weapon", "Pile", { equipped: true, attackType: "melee", activities: [attack("+9", Array(20).fill("1d10").join(" + "), "slashing")] });
  const [pile] = convert(character({}, [long])).sheet.attacks;
  assert.ok(!("damage" in pile) && pile.note.startsWith("1d10+1d10"), "a formula over the length is printed only");
});

test("attacks: a prepared spell with a save, the favourites first, the cap with a warning", () => {
  const ready = saveSpell("Fireball");
  const breath = item("feat", "Breath Weapon", { activities: saveSpell("x").system.activities });
  const favorites = [{ type: "item", id: `.Item.${ready.id}`, sort: 2 }, { type: "activity", id: `.Item.${breath.id}.Activity.save000000000001`, sort: 1 }];
  const { sheet } = convert(character({ favorites }, [longsword(), saveSpell("Ice Storm", { prepared: 0 }), ready, breath, fighter()]));
  assert.deepEqual(sheet.attacks.map((entry) => entry.name), ["Breath Weapon", "Fireball", "Longsword", "Longsword (à deux mains)"]);
  assert.deepEqual(sheet.attacks[1], { ext: `${ready.id}.save000000000001`, name: "Fireball", kind: "save", saveAbility: "dex", dc: 15, damage: "8d6", damageType: "feu, froid",
    note: "18 m, moitié en cas de réussite" });
  const many = convert(character({}, Array.from({ length: 30 }, () => longsword())));
  assert.equal(many.sheet.attacks.length, 40);
  assert.deepEqual(many.warnings, ["LIST_CUT:attacks"]);
});

test("an unidentified item shows its other name and text, and nothing its identification would reveal", () => {
  const flaming = { toHit: "+5", damage: [{ formula: "1d8 + 3", damageType: "slashing" }, { formula: "2d6", damageType: "fire" }] };
  const sword = longsword({ identified: false, unidentified: { name: "Old sword", description: "<p>Rusty.</p>" }, description: { value: "<p>SECRET</p>" }, attuned: true, uses: { max: 3, spent: 1 },
    activities: [attack("", "", "", { name: "SECRET slash", labels: flaming }), ...saveSpell("x").system.activities] });
  sword.name = "SECRET Flame Tongue";
  // A world that typed no name for that state leaves the real one on the item.
  const nameless = item("loot", "SECRET Orb", { identified: false, price: { value: 5000, denomination: "gp" } });
  const spell = saveSpell("SECRET bolt", {}, { flags: { dnd5e: { cachedFor: `.Item.${sword.id}.Activity.save000000000001` } } });
  const bag = item("container", "SECRET Bag of Holding", { identified: false });
  const { sheet } = convert(character({ favorites: [{ id: `.Item.${sword.id}` }] }, [sword, nameless, spell, bag], { concentration: { items: new Set([sword]) } }));
  assert.doesNotMatch(JSON.stringify(sheet), /SECRET|2d6|5000|8d6/);
  assert.deepEqual(sheet.items.map((entry) => [entry.name, entry.text, entry.value, entry.attuned, entry.uses]),
    [["Old sword", "<p>Rusty.</p>", "", false, undefined], ["Objet non identifié", "", "", false, undefined]]);
  assert.deepEqual(sheet.attacks.map((entry) => entry.name), ["Old sword", "Old sword (à deux mains)"]);
  assert.deepEqual([sheet.groups[1].name, sheet.spells, sheet.state.concentration.text], ["Objet non identifié", [], "Old sword"]);
});

test("features: where they come from, their class, and what their uses say", () => {
  const base = fighter(3, { id: "fighter000000001" });
  const champion = item("subclass", "Champion", { identifier: "champion", classIdentifier: "fighter" }, { id: "champion00000001" });
  const elf = item("race", "Elf", {}, { id: "elf0000000000001" });
  const from = (id) => ({ flags: { dnd5e: { advancementOrigin: `${id}.adv` } } });
  const style = item("feat", "Manoeuvres", { type: { value: "class" } }, { id: "manoeuvres000001", ...from(champion.id) });
  const use = (max, ...recovery) => ({ uses: { max, spent: 1, recovery } });
  const all = (period) => ({ period, type: "recoverAll" });
  const { sheet } = convert(character({ resources: { primary: { label: "Doom", value: 2, max: 5, lr: true }, secondary: { label: "", max: 3 }, tertiary: { label: "Off", max: 0 } } }, [base, champion, elf,
    item("feat", "Second Wind", { type: { value: "class" }, ...use(2, all("lr"), { period: "sr", type: "formula", formula: "1" }) }, from(base.id)), style,
    item("feat", "Trip", {}, from(style.id)),
    item("feat", "Lineage", use(1, all("sr"), all("lr")), from(elf.id)),
    item("feat", "Alert", { type: { value: "feat", subtype: "origin" } }, from(elf.id)),
    item("feat", "Homebrew", use(3, all("dusk"))),
    item("feat", "Breath", { type: { value: "race" }, ...use(1, { period: "recharge", formula: "5" }) }),
    item("feat", "Charges", use(7, { period: "dawn", type: "formula", formula: "1d6 + 1" })),
    item("feat", "Formula", use("@prof")),
    item("feat", "Resolved", use(4, { period: "sr", type: "formula", formula: "@prof" }), { getRollData: () => ({ prof: 3 }) }),
    item("feat", "Unknown", use(4, { period: "sr", type: "formula", formula: "@scale.monk.x" }, { period: "@scale.monk.y", type: "recoverAll" })),
  ]));
  const shown = sheet.features.map((entry) => [entry.name, entry.source, entry.classExt ?? null, ...(entry.uses ? [entry.uses.max, entry.uses.recovery, entry.uses.partial ?? null, entry.uses.note] : [])]);
  assert.deepEqual(shown, [
    ["Doom", "other", null, 5, "lr", null, ""],
    ["Manoeuvres", "subclass", base.id],
    ["Second Wind", "class", base.id, 2, "lr", 1, "2 par repos long, 1 récupérée après un repos court"],
    ["Trip", "subclass", base.id],
    ["Lineage", "species", null, 1, "sr", null, ""],
    ["Alert", "feat", null],
    ["Homebrew", "other", null, 3, "none", null, "Toutes récupérées au crépuscule"],
    ["Breath", "species", null, 1, "none", null, "Recharge 5-6"],
    ["Charges", "other", null, 7, "none", null, "1d6+1 récupérées à l’aube"],
    ["Formula", "other", null],
    ["Resolved", "other", null, 4, "none", null, "3 récupérées après un repos court"],
    ["Unknown", "other", null, 4, "none", null, ""],
  ]);
  assert.equal(sheet.identity.originFeat, "Alert");
  assert.equal(sheet.state.uses["resource:primary"], 3);
});

test("a class at level 0 is not a class of the character yet", () => {
  const { sheet, warnings } = convert(character({}, [item("class", "Fighter", { identifier: "fighter", levels: 4 }), item("class", "Wizard", { identifier: "wizard", levels: 0 })]));
  assert.deepEqual([sheet.classes.map(({ name, level }) => [name, level]), warnings], [[["Fighter", 4]], []]);
});

test("a weapon shows its mastery only to a character trained in it", () => {
  const mastered = (value) => convert(character({ traits: { weaponProf: { mastery: { value: new Set(value) } } } }, [longsword()])).sheet.attacks.map(({ mastery }) => mastery ?? null);
  assert.deepEqual([mastered(["longsword"]), mastered(["dagger"]), mastered([])], [["sap", "sap"], [null, null], [null, null]]);
});

test("spells: the printed fields, the rolls under the text, the preparation and the origin", () => {
  const wizard = item("class", "Wizard", { identifier: "wizard", levels: 5 }, { id: "wizard0000000001" });
  const domain = item("subclass", "Evoker", { classIdentifier: "wizard" }, { id: "evoker0000000001" });
  const cast = (last, more = {}) => ({ id: `cast00000000000${last}`, type: "cast", ...more });
  const feature = item("feat", "Drow Magic", { type: { value: "race" }, activities: [cast(1, { spell: { spellbook: true } })] });
  const scroll = item("consumable", "Spell Scroll", { quantity: 1, activities: [cast(1)] });
  const staff = item("equipment", "Staff of Fire", { activities: [cast(1, { displayInSpellbook: true }), cast(2, { displayInSpellbook: false })] });
  const copied = (owner, last = 1) => ({ flags: { dnd5e: { cachedFor: `.Item.${owner.id}.Activity.cast00000000000${last}` } } });
  const { sheet, warnings } = convert(character({}, [wizard, domain, feature, scroll, staff,
    saveSpell("Shield", { activation: { type: "reaction", value: 1, condition: "when hit" }, range: { units: "self" }, duration: { units: "round", value: 1 }, sourceItem: "class:wizard",
      description: { value: "<p>Text.</p>" }, properties: new Set(["vocal", "material", "ritual"]), materials: { value: "diamonds", cost: 300, consumed: true } }),
    saveSpell("Revivify", { activation: { type: "minute", value: 10 }, range: { units: "touch" }, duration: { units: "disp" }, activities: undefined, properties: new Set(["material"]),
      materials: { value: "a diamond worth 1,000+ GP, which the spell consumes", cost: 1000, consumed: true } }),
    saveSpell("Domain", { prepared: 2, sourceItem: "class:wizard", duration: { units: "hour", value: 8 }, range: { value: 1, units: "mi" } }, { flags: { dnd5e: { advancementOrigin: `${domain.id}.x` } } }),
    saveSpell("Initiate", { level: 0, prepared: 0, sourceItem: "feat:magic-initiate" }),
    saveSpell("Innate", { method: "innate", prepared: 0, sourceItem: "", school: "odd" }, { id: "innate0000000001" }),
    saveSpell("Faerie Fire", { sourceItem: "" }, copied(feature)), saveSpell("Scrolled", {}, copied(scroll)), saveSpell("Fire Bolt", { sourceItem: "" }, copied(staff)), saveSpell("Unseen", {}, copied(staff, 2)),
  ]));
  assert.deepEqual(sheet.spells.map((entry) => [entry.name, entry.prep, entry.origin, entry.castingClassExt ?? null]), [
    ["Shield", "prepared", null, wizard.id], ["Revivify", "prepared", null, null], ["Domain", "always", "subclass", wizard.id], ["Initiate", "prepared", "feat", null],
    ["Innate", "always", null, null], ["Faerie Fire", "always", "species", null], ["Fire Bolt", "always", "item", null]]);
  assert.deepEqual(warnings, ["CODE_UNKNOWN:innate0000000001"]);
  const [shield, revivify, granted] = sheet.spells;
  assert.deepEqual([shield.time, shield.range, shield.duration, shield.components, shield.material, shield.ritual, shield.concentration],
    ["1 réaction, when hit", "personnelle", "1 round", ["v", "m"], "diamonds (300 po, composante détruite)", true, false]);
  assert.equal(shield.text, "<p>Text.</p>\nSauvegarde : Dextérité, DD 15. Dégâts : 8d6 feu, froid");
  assert.deepEqual([revivify.time, revivify.range, revivify.duration, revivify.material], ["10 minutes", "contact", "jusqu’à dissipation", "a diamond worth 1,000+ GP, which the spell consumes"]);
  assert.deepEqual([granted.range, granted.duration], ["1,5 km", "8 heures"]);
});

test("the bag: one group per nearest container, the coins added up, the weights in kilograms, the notes", () => {
  const pack = item("container", "Backpack", { currency: { gp: 10, sp: 5 } });
  const pouch = item("container", "Pouch", { container: pack.id, currency: { gp: 1 } });
  const heal = [{ id: "heal000000000001", type: "heal", labels: { damage: [{ formula: "2d4 + 2", damageType: "healing" }] } }];
  const { sheet, warnings } = convert(character({ currency: { gp: 4, cp: 7 } }, [pack, pouch, longsword(),
    item("consumable", "Potion", { container: pouch.id, quantity: 1, uses: { max: 1, autoDestroy: true }, activities: heal, weight: { value: 0.5, units: "lb" }, price: { value: 50, denomination: "gp" } }),
    item("equipment", "Chain Mail", { equipped: true, type: { value: "heavy" }, armor: { value: 16 }, weight: { value: 55, units: "lb" } }),
    item("equipment", "Shield", { type: { value: "shield" }, armor: { value: 2 } }),
    item("equipment", "Cloak", { type: { value: "clothing" }, armor: { value: 10 } }),
    item("loot", "Rope", { container: "gone000000000001", quantity: 2, weight: { value: 2, units: "kg" } }),
    item("facility", "Garden"), item("renown", "Guild")]));
  assert.deepEqual(sheet.groups, [{ ext: "loose", name: "Sur moi" }, { ext: pack.id, name: "Backpack" }, { ext: pouch.id, name: "Pouch" }]);
  assert.deepEqual(sheet.coins, { pp: 0, gp: 15, ep: 0, sp: 5, cp: 7 });
  assert.deepEqual(sheet.items.map((entry) => [entry.name, entry.groupExt, entry.qty ?? null, entry.note, entry.weight, entry.value, entry.worn]), [
    ["Longsword", "loose", null, "1d8 tranchant, Corps à corps", "1,5 kg", "15 po", true],
    ["Potion", pouch.id, 1, "2d4+2 soins", "0,25 kg", "50 po", false],
    ["Chain Mail", "loose", null, "CA 16", "27,5 kg", "", true],
    ["Shield", "loose", null, "CA +2", "", "", false],
    ["Cloak", "loose", null, "", "", "", false],
    ["Rope", "loose", 2, "", "2 kg", "", false]]);
  assert.ok(!sheet.items.some((entry) => entry.uses));
  assert.deepEqual(warnings, ["BASTION_DROPPED", "ITEM_KIND_DROPPED:renown"]);
});

test("slots, pact magic and the state of play", () => {
  const { sheet } = convert(character({
    attributes: { hp: { value: 30, max: 25, effectiveMax: 25, temp: null }, death: { success: 1, failure: 5 }, exhaustion: 2, inspiration: true },
    spells: { spell1: { max: 4, value: 1 }, spell2: { max: 0, value: 0 }, pact: { max: 2, value: 1, level: 3 } },
  }, [fighter(3), item("class", "Warlock", { identifier: "warlock", levels: 5, hd: { denomination: "d8", spent: 2 } }), item("class", "Bard", { identifier: "bard", levels: 2, hd: { denomination: "d8", spent: 1 } })],
  { statuses: new Set(["poisoned", "flying", "concentrating", "encumbered"]), concentration: { items: new Set([{ name: "Hex" }]) } }));
  assert.deepEqual([sheet.slots, sheet.pact], [{ 1: 4 }, { level: 3, total: 2 }]);
  assert.deepEqual(sheet.state, { hp: { current: 25, temp: 0 }, hitDice: { 8: 3, 10: 0 }, death: { success: 1, failure: 3 }, exhaustion: 2, inspiration: true, slots: { 1: 3 }, pact: 1,
    uses: {}, conditions: { poisoned: true }, concentration: { text: "Hex" } });
});

test("the personality: four blocks in 2014, one with headings in 2024", () => {
  const details = { trait: "I quote.", ideal: " ", flaw: "I trust." };
  assert.deepEqual(convert(character({ details })).sheet.personality, { traits: "Traits de personnalité\nI quote.\n\nDéfaut\nI trust.", ideals: "", bonds: "", flaws: "" });
  const german = convert(character({ details: { trait: "<p>I quote.</p>" } }), { locale: "de" });
  assert.equal(german.sheet.personality.traits, "<p>Persönlichkeitsmerkmale</p><div><p>I quote.</p></div>");
  settings.rulesVersion = "legacy";
  assert.deepEqual(convert(character({ details })).sheet.personality, { traits: "I quote.", ideals: "", bonds: "", flaws: "I trust." });
});

test("everything over a bound is cut or clamped before it is sent, with a warning", () => {
  const long = "x".repeat(400);
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  const { sheet, warnings } = convert(character({
    abilities: { str: { value: 45, save: { value: 90 } } }, details: { eyes: long, xp: { value: -5 } }, currency: { gp: 1e9 },
    attributes: { ac: { value: 99 }, hp: { effectiveMax: 9999 }, movement: { speeds: { walk: 9999 }, units: "ft" } },
  }, [...many(12, () => fighter()), ...many(22, (index) => item("container", `Bag ${index}`)), item("loot", long, { quantity: 1e6 }, { id: "long000000000001" }),
    ...many(160, () => item("feat", "Feat")), ...many(210, () => saveSpell("Spell", { activities: [] })), ...many(310, () => item("loot", "Thing"))]));
  assert.deepEqual([sheet.classes.length, sheet.groups.length, sheet.features.length, sheet.spells.length, sheet.items.length], [10, 20, 150, 200, 300]);
  for (const expected of ["TEXT_TRUNCATED:identity.eyes", "TEXT_TRUNCATED:long000000000001", "VALUE_CLAMPED:long000000000001", "VALUE_CLAMPED:combat.ac", "VALUE_CLAMPED:combat.hpMax",
    "VALUE_CLAMPED:combat.speed", "VALUE_CLAMPED:abilities.str.score", "VALUE_CLAMPED:abilities.str.saveBonus", "VALUE_CLAMPED:identity.xp", "VALUE_CLAMPED:coins.gp",
    "LIST_CUT:classes", "LIST_CUT:groups", "LIST_CUT:features", "LIST_CUT:spells", "LIST_CUT:items"]) assert.ok(warnings.includes(expected), expected);
});

test("odd data never throws", () => {
  const types = ["class", "subclass", "race", "background", "feat", "spell", "weapon", "equipment", "consumable", "tool", "loot", "container"];
  const itemFields = ["activities", "activation", "armor", "damage", "description", "duration", "hd", "levels", "level", "materials", "price", "properties", "quantity", "range", "spellcasting",
    "type", "uses", "weight", "sourceItem", "unidentified", "currency", "container"];
  const fields = ["abilities", "attributes", "currency", "details", "favorites", "resources", "scale", "skills", "spells", "tools", "traits"];
  const filled = (keys, value) => Object.fromEntries(keys.map((key) => [key, value]));
  for (const value of [null, undefined, "", "text", 12, NaN, true, [], [null], {}, new Set(["x"])]) {
    for (const identified of [true, false]) {
      const items = types.map((type) => item(type, value, { ...filled(itemFields, value), identified, equipped: true }));
      assert.doesNotThrow(() => convert(character(filled(fields, value), items, { concentration: value, statuses: value }), { strict: false }), String(value));
    }
    assert.doesNotThrow(() => convert({ id: "a", system: value, items: value }, { strict: false }), String(value));
  }
});

test("the five languages have the same words, with no dash used as punctuation", () => {
  const shapeOf = (value) => {
    if (Array.isArray(value)) return "pair";
    return typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shapeOf(child)])) : "text";
  };
  const { weapons, ...expected } = shapeOf(labelsFor("fr"));
  for (const locale of LOCALES) {
    const { weapons: names, ...words } = shapeOf(labelsFor(locale));
    assert.deepEqual(words, expected, locale);
    if (Object.keys(names).length) assert.deepEqual(names, weapons, locale);
    assert.doesNotMatch(JSON.stringify(labelsFor(locale)), /—|–| - /, locale);
  }
  assert.equal(labelsFor("pt"), labelsFor("fr"));
});

// Prepared characters captured from Foundry 14.371 and dnd5e 6.1.2, with the totals Foundry rolls. Their SRD texts are cut to a sentence.
function revive(value) {
  if (Array.isArray(value)) return value.map(revive);
  if (value === null || typeof value !== "object") return value;
  if (value.$set) return new Set(value.$set);
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, revive(child)]));
}

for (const file of readdirSync(FIXTURES).filter((name) => /^dnd5e-.*\.json$/.test(name))) {
  test(`a live character prints Foundry's numbers: ${file}`, () => {
    const { facts, rulesVersion, ...actor } = revive(JSON.parse(readFileSync(new URL(file, FIXTURES), "utf8")));
    settings.rulesVersion = rulesVersion;
    actor.items = actor.items.map(({ scaleTitles, ...entry }) => ({ ...entry, advancement: { byType: { ScaleValue: scaleTitles } } }));
    for (const locale of LOCALES) {
      const { sheet } = convert(actor, { locale });
      const page = pageTotals(sheet);
      assert.deepEqual(page.saves, facts.saves);
      assert.deepEqual(page.skills, facts.skills);
      assert.deepEqual(page.passives, facts.passives);
      for (const [key, total] of Object.entries(page.tools)) assert.equal(total, facts.tools[key], key);
      assert.deepEqual([page.initiative, sheet.combat.ac, sheet.combat.hpMax], [facts.init, facts.ac, facts.hpMax]);
      assert.ok(sheet.attacks.length);
      for (const entry of sheet.attacks) {
        const { hit, dc, damage } = facts.attacks[entry.ext];
        assert.equal(entry.damage, damage.replace(/min3|x\d+=8/g, ""), entry.name);
        if (entry.kind === "attack") assert.equal(entry.bonus, hit, entry.name);
        else assert.equal(entry.dc, dc, entry.name);
      }
    }
  });
}

test("a recovery formula is worked out, and one with an unknown value says nothing", () => {
  globalThis.dnd5e = { utils: { simplifyBonus: (formula) => (/^[\d+*/()-]+$/.test(formula) ? Function(`return ${formula}`)() : 0) } };
  try {
    const data = { prof: { toString: () => "3" }, abilities: { cha: { mod: -1 } }, plain: {} };
    const note = (formula) => convert(character({}, [item("feat", "Pool", { uses: { max: 9, spent: 0, recovery: [{ period: "dawn", type: "formula", formula }] } }, { getRollData: () => data })])).sheet.features[0].uses.note;
    assert.equal(note("@prof + 2"), "5 récupérées à l’aube");
    assert.equal(note("(@prof)d4"), "3d4 récupérées à l’aube");
    assert.equal(note("@prof - 1"), "2 récupérées à l’aube");
    for (const formula of ["@scale.x.y + 2", "@abilities.cha.mod", "@plain + 1"]) assert.equal(note(formula), "", formula);
  } finally { delete globalThis.dnd5e; }
});

test("a spell with casts of its own is also a counter, and a feat's spell is not a class spell", () => {
  const feat = item("feat", "Magic Initiate", { type: { value: "feat" } });
  const command = saveSpell("Command", { prepared: 2, sourceItem: "class:cleric", uses: { max: 1, spent: 1, recovery: [{ period: "lr", type: "recoverAll" }] } }, { flags: { dnd5e: { advancementOrigin: `${feat.id}.x` } } });
  const { sheet } = convert(character({}, [item("class", "Cleric", { identifier: "cleric", levels: 1 }), feat, command, saveSpell("Bless")]));
  assert.deepEqual(sheet.spells.map(({ name, origin }) => [name, origin]), [["Command", "feat"], ["Bless", null]]);
  assert.deepEqual(sheet.features.at(-1), { ext: `spell:${command.id}`, name: "Command", source: "feat", text: "", uses: { max: 1, recovery: "lr", note: "" } });
  assert.deepEqual([sheet.features.length, sheet.state.uses], [2, { [`spell:${command.id}`]: 1 }]);
});

test("ammunition shows its bonus and its own damage, and a level 0 class no hit die", () => {
  const arrow = (name, more) => item("consumable", name, { type: { value: "ammo" }, quantity: 5, ...more });
  const { sheet } = convert(character({}, [arrow("Arrow"), arrow("Arrow +1", { magicalBonus: 1, properties: new Set(["mgc"]) }),
    arrow("Fire Arrow", { magicalBonus: 1, damage: { base: { number: 1, denomination: 6, types: new Set(["fire"]) } } }), item("class", "Wizard", { identifier: "wizard", levels: 0, hd: { denomination: "d6", spent: 0 } })]));
  assert.deepEqual([sheet.items.map(({ note }) => note), sheet.state.hitDice], [["", "+1", "1d6 feu"], {}]);
});

test("a feature type named as a key every object has is an ordinary unknown type", () => {
  for (const value of ["__proto__", "constructor", "toString"]) assert.equal(convert(character({}, [item("feat", "Odd", { type: { value } })])).sheet.features[0].source, "other", value);
});

test("the public biography is sent, never the private one", () => {
  const sent = biography => convert(character({ details: { biography } })).sheet.identity.biography;
  assert.equal(sent({ value: "My secret.", public: "A quiet smith." }), "A quiet smith.");
  assert.ok(!sent({ value: "My secret.", public: "" }));
});
