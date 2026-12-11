/**
 * Full sheet of a Mongoose Traveller 2e character. The fixtures are actors prepared by mgt2 0.2.18 in a live world, reduced
 * to the fields the converter reads (descriptions cut to a sentence), next to the full sheet the module really built for
 * them there: Capitaine Vance, with damage, a spent magazine, a powered suit, containers and a psionic talent, and a marine
 * under the world's single pool of hit points. Every output goes through `checkSheet`, the API contract's shape.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { build, system } from "../scripts/atlas/full-sheet/mgt2.js";
import { FULL_SHEET_SYSTEMS, fullSheetFingerprintData, useFullSheetConverters } from "../scripts/atlas/full-sheet/index.js";
import { withCodes } from "../scripts/atlas/full-sheet/shared.js";
import { stubConverters } from "./full-sheet-stub.mjs";

const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/full-sheet/mgt2-${name}.json`, import.meta.url), "utf8"));

// What the page holds when the converter runs: the game's labels, one world rule and the system's own names.
const LABELS = { ap: "AP", scope: "Scope", auto: "Auto" };
let magazines = true;
beforeEach(() => {
  magazines = true;
  globalThis.game = {
    i18n: { lang: "en", has: key => key.startsWith("MGT2.Traits."), localize: key => LABELS[key.replace("MGT2.Traits.", "")] ?? key },
    settings: { get: (module, key) => (module === "mgt2" && key === "rule.magazines" ? magazines : undefined) },
  };
  globalThis.CONFIG = { MGT2: { Untrained: { skills: ["Jack-of-All-Trades", "Polyvalent"] } } };
});
afterEach(() => { delete globalThis.game; delete globalThis.CONFIG; });

// A prepared actor again, from a fixture.
function revive(captured) {
  const items = new Map(captured.items.map(item => [item.id, { ...item, system: { ...item.system } }]));
  const shown = new Set(captured.system.shown);
  return {
    id: captured.id, name: captured.name, type: captured.type, items,
    system: { ...captured.system, isCharacteristicShown: key => shown.has(key) },
  };
}

function convert(actor, { fingerprint = false, texts = [] } = {}) {
  const warnings = new Set();
  const ctx = {
    locale: "en", prepared: fingerprint ? null : {},
    warn: (code, ref) => { warnings.add(ref ? `${code}:${ref}` : code); },
    text: (html, { max = 8000, ref } = {}) => {
      const plain = String(html ?? "").replace(/<[^>]*>/g, "");
      if (plain.length > max) { warnings.add(`TEXT_TRUNCATED:${ref}`); texts.push(ref); }
      return plain.slice(0, max);
    },
  };
  const sheet = build(actor, ctx);
  checkSheet(sheet);
  return { sheet, warnings: [...warnings] };
}

const convertFixture = (name, options) => {
  const { captured, expected } = fixture(name);
  return { ...convert(revive(captured), options), expected, captured };
};

// The API contract's shape: allowed keys, codes, bounds. One failure there refuses the whole sheet.

const CORE = ["strength", "dexterity", "endurance", "intellect", "education", "social"];
const OPTIONAL = ["morale", "luck", "sanity", "charm", "psionic", "other", "reputation"];
const int = (min, max) => (value, path) => assert.ok(Number.isInteger(value) && !Object.is(value, -0) && value >= min && value <= max, `${path}: ${value}`);
const number = (min, max) => (value, path) => assert.ok(typeof value === "number" && Number.isFinite(value) && value >= min && value <= max, `${path}: ${value}`);
const text = (max, { lines = false, required = false } = {}) => (value, path) => {
  assert.equal(typeof value, "string", path);
  assert.ok(value.length <= max && (!required || value.trim()) && (lines || !/[\r\n]/.test(value)), `${path}: ${value.slice(0, 80)}`);
};
const bool = (value, path) => assert.equal(typeof value, "boolean", path);
const ext = (value, path) => assert.match(value, /^[A-Za-z0-9._:-]{1,200}$/, path);
const DAMAGE = /^(?:[1-9]|1\d|2[0-4])(?:D|DD)(?:[+-]\d{1,3})?$/;

function object(value, shape, path) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), `${path} is an object`);
  assert.deepEqual(Object.keys(value).sort(), Object.keys(shape).sort(), `${path}: keys`);
  for (const [key, check] of Object.entries(shape)) check(value[key], `${path}.${key}`);
}
const list = (max, shape) => (value, path) => {
  assert.ok(Array.isArray(value) && value.length <= max, `${path}: ${value?.length} entries, ${max} at most`);
  value.forEach((entry, index) => object(entry, shape, `${path}[${index}]`));
  assert.equal(new Set(value.map(entry => entry.ext)).size, value.length, `${path}: duplicate ext`);
};

function checkSheet(sheet) {
  const { state, ...sections } = sheet;
  object(sections, {
    identity: (v, p) => object(v, { title: text(40), species: text(40), homeworld: text(40), age: text(12) }, p),
    characteristics: (v, p) => {
      assert.ok(CORE.every(key => key in v), `${p}: the six core scores`);
      for (const [key, score] of Object.entries(v)) { assert.ok([...CORE, ...OPTIONAL].includes(key), `${p}.${key}`); int(0, 35)(score, `${p}.${key}`); }
    },
    jackOfAllTrades: int(0, 3),
    loadBonus: int(0, 99),
    skills: list(48, { ext, name: text(32, { required: true }), spec: text(32), level: int(0, 15), characteristic: (v, p) => assert.ok(v === "" || [...CORE, ...OPTIONAL].includes(v), p) }),
    talents: list(12, { ext, name: text(40, { required: true }) }),
    careers: list(8, { ext, name: text(40, { required: true }), assignment: text(40), terms: int(0, 20), rank: int(0, 12), title: text(40) }),
    weapons: list(24, {
      ext, name: text(60, { required: true }), skill: (v, p) => assert.ok(v === "" || sheet.skills.some(skill => skill.ext === v), `${p}: ${v}`),
      characteristic: (v, p) => assert.ok(v === "" || [...CORE, ...OPTIONAL].includes(v), p), melee: bool, range: text(40),
      damage: (v, p) => assert.ok(v === "" || DAMAGE.test(v), `${p}: ${v}`), magazine: int(0, 999), traits: text(200), mass: number(0, 99999), worn: bool,
    }),
    armour: list(12, { ext, name: text(60, { required: true }), protection: int(0, 99), rads: int(0, 999), mass: number(0, 99999), worn: bool, requires: text(40) }),
    items: list(100, { ext, name: text(60, { required: true }), qty: int(0, 9999), mass: number(0, 99999), carried: bool, text: text(400) }),
    notes: (v, p) => object(v, { contacts: text(8000, { lines: true }), biography: text(8000, { lines: true }), notes: text(8000, { lines: true }) }, p),
  }, "sheet");
  object(state, {
    damage: (v, p) => { for (const [key, taken] of Object.entries(v)) { assert.ok(CORE.concat(OPTIONAL).includes(key) && key !== "psionic", `${p}.${key}`); int(1, 35)(taken, `${p}.${key}`); assert.ok(taken <= sheet.characteristics[key], `${p}.${key} within the score`); } },
    psiSpent: (v, p) => { int(0, 35)(v, p); assert.ok(v <= (sheet.characteristics.psionic ?? 0), `${p} within the psionic score`); },
    rads: int(0, 99999), fatigue: bool, firstAid: bool,
    ammo: (v, p) => { for (const [key, used] of Object.entries(v)) { const weapon = sheet.weapons.find(entry => entry.ext === key); assert.ok(weapon, `${p}.${key}`); int(1, weapon.magazine)(used, `${p}.${key}`); } },
    credits: int(0, 999_999_999),
    hits: (v, p) => object(v, { value: int(0, 999), max: int(0, 999) }, p),
  }, "state");
}

const SOURCE_OF_TRUTH = new Set(["version", "system", "origin", "warnings"]);

/** An actor with the fixture's body and a few things changed. */
function vance(change) {
  const { captured } = fixture("vance");
  const actor = revive(captured);
  change?.(actor);
  return actor;
}
const addItem = (actor, item) => actor.items.set(item.id, item);
const physical = (id, type, name, system = {}) => ({ id, type, name, sort: 0, system: { quantity: 1, weight: 1, ...system } });

// ---- the live fixtures ----

test("mgt2 is a full sheet system", () => {
  assert.equal(system, "mgt2");
  assert.ok(FULL_SHEET_SYSTEMS.includes("mgt2"));
});

for (const name of ["vance", "pool"]) {
  test(`${name}: the converter gives the sheet Foundry showed in the live world, and no warning but the told ones`, () => {
    const { sheet, warnings, expected } = convertFixture(name);
    const body = Object.fromEntries(Object.entries(expected).filter(([key]) => !SOURCE_OF_TRUTH.has(key)));
    assert.deepEqual(sheet, body);
    assert.deepEqual(warnings.sort(), expected.warnings.sort());
  });
}

test("vance: what the live character holds", () => {
  const { sheet, warnings } = convertFixture("vance");
  assert.deepEqual(sheet.identity, { title: "Capitaine", species: "Demo — Sophont", homeworld: "Terra", age: "34" });
  // The score is Foundry's `max`: the species and ageing changes in, the damage out. Endurance 9 + 1, Social 6 - 1.
  assert.equal(sheet.characteristics.endurance, 10);
  assert.equal(sheet.characteristics.social, 5);
  assert.deepEqual(Object.keys(sheet.characteristics), ["strength", "dexterity", "endurance", "intellect", "education", "social", "morale", "psionic"]);
  assert.equal(sheet.jackOfAllTrades, 2);
  assert.equal(sheet.loadBonus, 2);
  // A speciality is one item whose name ends with it: the sheet shows the two apart, and the two Vacc Suit items are one skill.
  assert.deepEqual(sheet.skills.map(skill => [skill.name, skill.spec, skill.level]), [["Athletics", "strength", 2], ["Gun Combat", "slug", 2], ["Jack-of-All-Trades", "", 2],
    ["Pilot", "", 0], ["Pilot", "spacecraft", 1], ["Vacc Suit", "", 1]]);
  assert.deepEqual(sheet.talents.map(talent => talent.name), ["Telepathy"]);
  assert.deepEqual(sheet.careers.map(career => [career.name, career.terms, career.rank, career.title]), [
    ["Demo — Harbour Cadet School", 1, 0, ""], ["Demo — Quay Hands", 2, 1, ""], ["Demo — Reach Guard", 3, 2, "Leading Guard"]]);
  assert.deepEqual(sheet.state.damage, { strength: 2, endurance: 3, morale: 1 });
  assert.equal(sheet.state.psiSpent, 2);
  assert.deepEqual([sheet.state.rads, sheet.state.fatigue, sheet.state.firstAid, sheet.state.credits], [120, true, true, 12500]);
  assert.deepEqual(sheet.state.hits, { value: 0, max: 0 });
  assert.deepEqual(warnings.sort(), ["FORMULA_CUSTOM:jtAb2n7Io13kG2VE", "MASS_ADAPTED:zvBU0nDw40gsBlsZ"]);
});

test("vance: the weapons, with the magazine spent, the damage as the sheet writes it and the traits of the world's language", () => {
  const { sheet } = convertFixture("vance");
  const [sidearm, shotgun, knife, cannon] = sheet.weapons;
  assert.deepEqual(sidearm, { ext: "oztH5Fj8WysQqdAg", name: "Demo — Sidearm", skill: sheet.skills.find(skill => skill.name === "Gun Combat").ext, characteristic: "dexterity",
    melee: false, range: "20 m", damage: "3D", magazine: 12, traits: "AP (3), Scope", mass: 0.8, worn: true });
  assert.equal(sheet.state.ammo[sidearm.ext], 5, "12 rounds, 7 left");
  assert.deepEqual(Object.keys(sheet.state.ammo), [sidearm.ext], "a magazine that was never fired is full: nothing to say");
  // A D3 die is not a sheet damage: it goes among the traits, and the GM is told.
  assert.deepEqual([shotgun.damage, shotgun.traits, shotgun.range, shotgun.magazine], ["", "3D3, AP (2)", "5 km", 6]);
  assert.deepEqual([knife.melee, knife.range, knife.damage, knife.traits], [true, "", "2D+1", "Lame de 20 cm"]);
  assert.deepEqual([cannon.damage, cannon.mass, cannon.worn], ["3DD", 40, true], "two of 20 kg");
});

test("vance: armour, with a powered suit that runs weighing nothing, and the load the way Foundry counts it", () => {
  const { sheet } = convertFixture("vance");
  assert.deepEqual(sheet.armour.map(piece => [piece.name, piece.protection, piece.rads, piece.mass, piece.worn, piece.requires]), [
    ["Demo — Deck Vest", 6, 20, 4, true, "Vacc Suit 1"],
    ["Combinaison assistée", 12, 0, 0, true, "Vacc Suit 1 / Battle Dress 0"],
    ["Gilet de rechange", 4, 0, 3, false, ""]]);
  // The container on the character carries its content, the one left on the ship does not.
  const carried = Object.fromEntries(sheet.items.map(item => [item.name, item.carried]));
  assert.deepEqual([carried.Ration, carried["Outil lourd"], carried.Corde], [true, false, true]);
  // The mass of a weightless item is nothing, and the unit mass is not rounded away (three rations of 0.333).
  const mass = Object.fromEntries(sheet.items.map(item => [item.name, item.mass]));
  assert.deepEqual([mass.Corde, mass.Ration], [0, 0.333]);
});

test("pool: under the single pool the wounds are the pool's, and the pool is sent with what is left", () => {
  const { sheet } = convertFixture("pool");
  assert.deepEqual(sheet.state.hits, { value: 13, max: 19 });
  assert.deepEqual(sheet.state.damage, {}, "no wound on a characteristic");
});

test("a pool that is not in force sends nothing", () => {
  const actor = vance(a => { a.system.hitsInForce = false; });
  assert.deepEqual(convert(actor).sheet.state.hits, { value: 0, max: 0 });
});

test("the fingerprint is the sheet, in codes, with no warning text and no change in what the GM's language says", () => {
  const { captured } = fixture("vance");
  const plain = withCodes(() => convert(revive(captured), { fingerprint: true }).sheet);
  assert.equal(plain.weapons[0].traits, "ap (3), scope");
  globalThis.game.i18n.lang = "fr";
  LABELS.ap = "PA";
  const french = withCodes(() => convert(revive(captured), { fingerprint: true }).sheet);
  delete LABELS.ap;
  assert.deepEqual(french, plain);
});

test("the full sheet is built for mgt2 through the entry point, and the fingerprint answers for it", () => {
  useFullSheetConverters(stubConverters());
  try {
    const data = fullSheetFingerprintData(revive(fixture("vance").captured), "mgt2");
    assert.ok(data !== null && typeof data === "object");
  } finally { useFullSheetConverters({}); }
});

// ---- bounds ----

test("a score past the sheet's bound is brought to it and told, and damage deeper than the score is the score", () => {
  const actor = vance(a => {
    a.system.characteristics.strength.max = 80;
    a.system.characteristics.strength.damage = 90;
    a.system.characteristics.dexterity.max = -2;
  });
  const { sheet, warnings } = convert(actor);
  assert.equal(sheet.characteristics.strength, 35);
  assert.equal(sheet.characteristics.dexterity, 0);
  assert.equal(sheet.state.damage.strength, 35);
  assert.ok(warnings.includes("VALUE_CLAMPED:abilities"));
});

test("an optional characteristic the table does not show is not sent, and the psionic damage is the points spent", () => {
  const actor = vance(a => { a.system.shown = a.system.shown.filter(key => key !== "psionic" && key !== "morale"); });
  const revived = revive({ ...fixture("vance").captured, system: { ...actor.system, shown: ["strength"] } });
  const { sheet } = convert(revived);
  assert.deepEqual(Object.keys(sheet.characteristics), CORE);
  assert.equal(sheet.state.psiSpent, 0);
  assert.equal(sheet.state.damage.morale, undefined);
});

test("rads and credits past their bound are brought to it, and told", () => {
  const actor = vance(a => { a.system.health.radiations = 400000; a.system.finance.credits = 5_000_000_000; });
  const { sheet, warnings } = convert(actor);
  assert.deepEqual([sheet.state.rads, sheet.state.credits], [99999, 999_999_999]);
  assert.ok(warnings.includes("VALUE_CLAMPED:state"));
});

test("a list over its cap is cut and told, and what is worn or carried stays", () => {
  const actor = vance(a => {
    for (let n = 0; n < 130; n += 1) addItem(a, physical(`bulk${n}`, "item", `Objet ${n}`, { container: { id: n < 110 ? "Caisse" : "" } }));
    for (let n = 0; n < 30; n += 1) addItem(a, { id: `gun${n}`, type: "weapon", name: `Arme ${n}`, sort: 0, system: { quantity: 1, weight: 1, equipped: n === 29, damage: "1d6" } });
    for (let n = 0; n < 15; n += 1) addItem(a, { id: `plate${n}`, type: "armor", name: `Plaque ${n}`, sort: 0, system: { quantity: 1, weight: 1, equipped: n === 14, protection: 3 } });
    for (let n = 0; n < 60; n += 1) addItem(a, { id: `skill${n}`, type: "talent", name: `Compétence ${String(n).padStart(2, "0")}`, sort: 0, system: { subType: "skill", level: n === 59 ? 5 : 0 } });
    for (let n = 0; n < 15; n += 1) addItem(a, { id: `psi${n}`, type: "talent", name: `Don ${n}`, sort: 0, system: { subType: "psionic" } });
    for (let n = 0; n < 10; n += 1) addItem(a, { id: `career${n}`, type: "career", name: `Carrière ${n}`, sort: 0, system: { kind: "career", terms: n } });
  });
  const { sheet, warnings } = convert(actor);
  assert.equal(sheet.items.length, 100);
  assert.equal(sheet.weapons.length, 24);
  assert.equal(sheet.armour.length, 12);
  assert.equal(sheet.skills.length, 48);
  assert.equal(sheet.talents.length, 12);
  assert.equal(sheet.careers.length, 8);
  for (const list of ["items", "weapons", "armour", "skills", "talents", "careers"]) assert.ok(warnings.includes(`LIST_CUT:${list}`), list);
  assert.ok(sheet.weapons.some(weapon => weapon.name === "Arme 29" && weapon.worn), "the equipped weapon is kept");
  assert.ok(sheet.armour.some(piece => piece.name === "Plaque 14" && piece.worn), "the worn armour is kept");
  assert.ok(sheet.skills.some(skill => skill.name === "Compétence 59" && skill.level === 5), "the highest skills are kept");
  assert.equal(sheet.careers.at(-1).name, "Carrière 9", "the last careers are kept");
});

test("a text over its bound is cut and told", () => {
  const long = "x".repeat(500);
  const actor = vance(a => {
    a.system.personal.title = long;
    a.items.get("oztH5Fj8WysQqdAg").name = long;
    a.system.notes = `<p>${"y".repeat(9000)}</p>`;
  });
  const texts = [];
  const { sheet, warnings } = convert(actor, { texts });
  assert.equal(sheet.identity.title.length, 40);
  assert.equal(sheet.weapons.find(weapon => weapon.ext === "oztH5Fj8WysQqdAg").name.length, 60);
  assert.ok(warnings.includes("TEXT_TRUNCATED:identity") && warnings.includes("TEXT_TRUNCATED:oztH5Fj8WysQqdAg"));
  assert.ok(warnings.includes("TEXT_TRUNCATED:story"));
});

test("an item without a name is left out, and told", () => {
  const actor = vance(a => { addItem(a, physical("nameless", "item", "  ")); addItem(a, { id: "blankskill", type: "talent", name: "", sort: 0, system: { subType: "skill", level: 1 } }); });
  const { sheet, warnings } = convert(actor);
  assert.ok(!sheet.items.some(item => item.ext === "nameless"));
  assert.ok(warnings.includes("NAME_BLANK:nameless") && warnings.includes("NAME_BLANK:blankskill"));
});

test("a damage the sheet writes is converted, and one it cannot write is kept among the traits", () => {
  const damages = {};
  const actor = vance(a => {
    for (const [index, formula] of ["1d6", "3D6", "2d6+3", "3DD", "4D3", "30D6", "2d6*2", "", "2D-1"].entries()) {
      addItem(a, { id: `f${index}`, type: "weapon", name: `Arme ${index}`, sort: 99, system: { quantity: 1, weight: 0, damage: formula, effective: { damage: formula, magazine: 0, traits: [] } } });
      damages[`f${index}`] = formula;
    }
  });
  const { sheet, warnings } = convert(actor);
  const byId = id => sheet.weapons.find(weapon => weapon.ext === id);
  assert.deepEqual(Object.keys(damages).map(id => byId(id).damage), ["1D", "3D", "2D+3", "3DD", "", "", "", "", "2D-1"]);
  assert.equal(byId("f4").traits, "4D3");
  assert.equal(byId("f5").traits, "30D6");
  assert.ok(warnings.includes("FORMULA_CUSTOM:f4") && warnings.includes("FORMULA_CUSTOM:f6") && !warnings.includes("FORMULA_CUSTOM:f7"));
});

test("the magazines rule off means no counting, a ship's weapon has no magazine to count", () => {
  magazines = false;
  const off = convert(vance()).sheet;
  assert.ok(off.weapons.every(weapon => weapon.magazine === 0));
  assert.deepEqual(off.state.ammo, {});
  magazines = true;
  const ship = convert(vance(a => { a.items.get("oztH5Fj8WysQqdAg").system.scale = "spacecraft"; })).sheet;
  assert.equal(ship.weapons[0].magazine, 0);
  assert.deepEqual(ship.state.ammo, {});
});

test("a weapon's skill is the entry its item became, even when the duplicate was folded in", () => {
  const actor = vance(a => {
    addItem(a, { id: "dupe", type: "talent", name: "Gun Combat (slug)", sort: 50, system: { subType: "skill", level: 1, skill: { speciality: "slug" } } });
    a.items.get("oztH5Fj8WysQqdAg").system.roll = { skill: "dupe", characteristic: "strength" };
  });
  const { sheet } = convert(actor);
  assert.equal(sheet.skills.filter(skill => skill.name === "Gun Combat").length, 1);
  const kept = sheet.skills.find(skill => skill.name === "Gun Combat");
  assert.equal(sheet.weapons[0].skill, kept.ext);
  assert.equal(kept.level, 2, "the higher level is kept");
  assert.equal(sheet.weapons[0].characteristic, "strength");
});

test("a weapon whose skill is not on the sheet has none, and an unknown characteristic is empty", () => {
  const actor = vance(a => { Object.assign(a.items.get("oztH5Fj8WysQqdAg").system.roll, { skill: "gone", characteristic: "nonsense" }); });
  const { sheet } = convert(actor);
  assert.deepEqual([sheet.weapons[0].skill, sheet.weapons[0].characteristic], ["", ""]);
});

test("a container left off the character hides what it holds, one inside another follows the outer one", () => {
  const actor = vance(a => {
    addItem(a, { id: "outer", type: "container", name: "Malle", sort: 0, system: { onHand: false } });
    addItem(a, { id: "inner", type: "container", name: "Boîte", sort: 0, system: { onHand: true, container: { id: "outer" } } });
    addItem(a, physical("deep", "item", "Au fond", { container: { id: "inner" } }));
  });
  assert.equal(convert(actor).sheet.items.find(item => item.ext === "deep").carried, false);
  const onHand = vance(a => {
    addItem(a, { id: "outer", type: "container", name: "Malle", sort: 0, system: { onHand: true } });
    addItem(a, { id: "inner", type: "container", name: "Boîte", sort: 0, system: { onHand: false, container: { id: "outer" } } });
    addItem(a, physical("deep", "item", "Au fond", { container: { id: "inner" } }));
  });
  assert.equal(convert(onHand).sheet.items.find(item => item.ext === "deep").carried, true);
});

test("a container that holds itself does not loop", () => {
  const actor = vance(a => {
    addItem(a, { id: "loop", type: "container", name: "Boucle", sort: 0, system: { container: { id: "loop" } } });
    addItem(a, physical("held", "item", "Pris", { container: { id: "loop" } }));
  });
  assert.equal(convert(actor).sheet.items.find(item => item.ext === "held").carried, false);
});

test("the load bonus falls back to the skills the system flags when the getter is missing", () => {
  const actor = vance(a => { delete a.system.encumbranceSkillBonus; });
  assert.equal(convert(actor).sheet.loadBonus, 2);
});

test("an actor with nothing is a valid blank sheet", () => {
  const { sheet, warnings } = convert({ id: "empty", type: "character", items: new Map(), system: { characteristics: {}, isCharacteristicShown: () => false } });
  assert.deepEqual(Object.keys(sheet.characteristics), CORE);
  assert.ok(Object.values(sheet.characteristics).every(score => score === 0));
  assert.deepEqual([sheet.skills, sheet.weapons, sheet.armour, sheet.items], [[], [], [], []]);
  assert.deepEqual(warnings, []);
});
