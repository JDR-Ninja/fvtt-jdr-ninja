// Unit tests for the mgt2 converter. Run with:
//   node --test scripts/atlas/converters/__tests__/mgt2.test.mjs
//
// Pure Node, no Foundry: `buildSheet` only reads the prepared actor's `system` and `itemTypes`, so a stub shaped like
// the Traveller actor of mgt2 0.2.18 (read live) is the whole fixture.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { buildSheet } from "../mgt2.js";

beforeEach(() => { globalThis.game = { i18n: { lang: "en" } }; });
afterEach(() => { delete globalThis.game; });

const score = (max, damage = 0) => ({ base: max, max, damage, value: max - damage });
const skill = (name, level, spec = "", extra = {}) => ({ name, system: { subType: "skill", level, skill: { speciality: spec }, ...extra } });
const psionic = name => ({ name, system: { subType: "psionic" } });
const career = (name, system = {}) => ({ name, system: { kind: "career", assignment: "", terms: 1, rank: 0, ladder: "", rankLadders: [], ...system } });

/** The live character: Capitaine Vance, with psionics on and one extra characteristic. */
function vance(overrides = {}) {
  const shown = new Set(["morale", "psionic"]);
  return {
    name: "Capitaine Vance",
    type: "character",
    system: {
      personal: { title: "Capitaine", species: { name: "Humain" }, homeworld: "Terra", age: 34 },
      characteristics: { strength: score(8, 2), dexterity: score(7), endurance: score(10, 3), intellect: score(10), education: score(8), social: score(5), morale: score(6, 1), psionic: score(7, 2), luck: score(9) },
      isCharacteristicShown: key => shown.has(key),
    },
    itemTypes: {
      talent: [skill("Gun Combat (slug)", 2, "slug"), skill("Pilot", 0), skill("Pilot (spacecraft)", 1, "spacecraft"), psionic("Telepathy")],
      career: [
        career("Quay Hands", { assignment: "Dockhand", terms: 2, rank: 1 }),
        career("Harbour Cadet School", { kind: "preCareer", terms: 1 }),
        career("Reach Guard", { terms: 3, rank: 2, ladder: "ratings", rankLadders: [{ id: "wardens", rows: [{ rank: 2, title: "Warden" }] }, { id: "ratings", rows: [{ rank: 1, title: "Guard" }, { rank: 2, title: "Leading Guard" }] }] }),
      ],
    },
    ...overrides,
  };
}

test("the sheet has the eight keys, in order, and the scores are the maximum, never lowered by damage", () => {
  const sheet = buildSheet(vance());
  assert.deepEqual(Object.keys(sheet), ["title", "species", "homeworld", "age", "characteristics", "skills", "talents", "careers"]);
  assert.deepEqual(sheet.characteristics, { strength: 8, dexterity: 7, endurance: 10, intellect: 10, education: 8, social: 5, morale: 6, psionic: 7 });
  assert.deepEqual([sheet.title, sheet.species, sheet.homeworld, sheet.age], ["Capitaine", "Humain", "Terra", "34"]);
});

test("an optional characteristic the table does not show is left out (luck here), a core one is always sent", () => {
  const sheet = buildSheet(vance());
  assert.equal("luck" in sheet.characteristics, false);
  const bare = vance();
  bare.system.isCharacteristicShown = () => false;
  assert.deepEqual(Object.keys(buildSheet(bare).characteristics), ["strength", "dexterity", "endurance", "intellect", "education", "social"]);
});

test("a speciality is shown apart from the name, and the same skill twice keeps the higher level", () => {
  const actor = vance();
  actor.itemTypes.talent.push(skill("Pilot", 2));
  const { skills } = buildSheet(actor);
  assert.deepEqual(skills, [{ name: "Gun Combat", spec: "slug", level: 2 }, { name: "Pilot", spec: "", level: 2 }, { name: "Pilot", spec: "spacecraft", level: 1 }]);
});

test("a psionic talent is a talent, a skill is not, and duplicates and the cap hold", () => {
  const actor = vance();
  actor.itemTypes.talent = [psionic("Telepathy"), psionic("telepathy"), ...Array.from({ length: 15 }, (_, n) => psionic(`Don ${n}`))];
  const { talents, skills } = buildSheet(actor);
  assert.equal(talents.length, 12);
  assert.equal(talents[0], "Telepathy");
  assert.deepEqual(skills, []);
});

test("careers: a pre-career comes first, the rank title is the career's ladder row, the last eight stay", () => {
  const { careers } = buildSheet(vance());
  assert.deepEqual(careers.map(entry => entry.name), ["Harbour Cadet School", "Quay Hands", "Reach Guard"]);
  assert.equal(careers[2].title, "Leading Guard");
  assert.equal(careers[1].title, "");
  const many = vance();
  many.itemTypes.career = Array.from({ length: 11 }, (_, n) => career(`Carrière ${n}`));
  const kept = buildSheet(many).careers;
  assert.equal(kept.length, 8);
  assert.equal(kept.at(-1).name, "Carrière 10");
});

test("values are clamped and texts cut, with an actor of nothing still giving a sheet", () => {
  const actor = vance();
  actor.system.characteristics.strength = score(90);
  actor.system.personal.title = "t".repeat(60);
  actor.system.personal.age = "a".repeat(30);
  actor.itemTypes.talent = [skill("S".repeat(50), 40)];
  actor.itemTypes.career = [career("c", { terms: 99, rank: 99 })];
  const sheet = buildSheet(actor);
  assert.equal(sheet.characteristics.strength, 35);
  assert.equal(sheet.title.length, 40);
  assert.equal(sheet.age.length, 12);
  assert.deepEqual([sheet.skills[0].name.length, sheet.skills[0].level], [32, 15]);
  assert.deepEqual([sheet.careers[0].terms, sheet.careers[0].rank], [20, 12]);
  const blank = buildSheet({ name: "x", system: {}, itemTypes: {} });
  assert.equal(blank.characteristics.strength, 0);
  assert.deepEqual([blank.skills, blank.talents, blank.careers], [[], [], []]);
});
