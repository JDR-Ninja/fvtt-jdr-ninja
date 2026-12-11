/**
 * Full sheet of a Pathfinder 2e character, and of a Starfinder 2e one (the same converter with another variant, see the end
 * of this file). The fixtures are actors prepared by pf2e 8.7.2 in a live world, reduced to what
 * the converter reads (descriptions cut to a sentence), with the numbers Foundry showed for them before any condition:
 * Kyra dying, with conditions, expended slots and persistent damage; Valeros with a raised shield and an armor too heavy for
 * him; Seoni with spent slots and an innate entry. Every output goes through `checkSheet`, the API contract's shape.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PF2E, build, damageOf, prepare, system } from "../scripts/atlas/full-sheet/pf2e.js";
import * as starfinder from "../scripts/atlas/full-sheet/sf2e.js";
import { fullSheetFingerprintData } from "../scripts/atlas/full-sheet/index.js";

const fixture = (name, game = "pf2e") => JSON.parse(readFileSync(new URL(`./fixtures/full-sheet/${game}-${name}.json`, import.meta.url), "utf8"));
const PLAYED = ["kyra", "valeros", "seoni"];

// A prepared actor again, from a fixture or from the few fields a test needs.

const light = units => ({ value: units / 10, normal: Math.floor(units / 10), toLightUnits: () => units });
const modifiers = list => (list ?? []).map(({ from, ...modifier }) => ({ ...modifier, ...(from ? { rule: { item: { type: from } } } : {}) }));
const statistic = value => value && { ...value, check: { modifiers: modifiers(value.check?.modifiers) }, dc: { ...value.dc, modifiers: modifiers(value.dc?.modifiers) } };
const strike = action => ({ ...action, modifiers: modifiers(action.modifiers), altUsages: (action.altUsages ?? []).map(strike) });
const map = (record, change) => Object.fromEntries(Object.entries(record ?? {}).map(([key, value]) => [key, change(value)]));

function revive(captured) {
  const items = new Map((captured.items ?? []).map(({ light: units, ignoredLight, ...item }) => [item.id, {
    ...item,
    ...(units === undefined ? {} : { bulk: light(units) }),
    ...(ignoredLight === undefined ? {} : { bulkIgnored: light(ignoredLight) }),
    ...(item.statistic ? { statistic: statistic(item.statistic) } : {}),
  }]));
  const { attributes = {}, actions = [], ...data } = captured.data ?? {};
  const physical = [...items.values()].filter(item => item.quantity !== undefined);
  return {
    ...captured, items,
    system: { ...data, attributes: { ...attributes, hp: { ...attributes.hp, modifiers: modifiers(attributes.hp?.modifiers) } }, actions: actions.map(strike) },
    movement: { speeds: map(captured.speeds, speed => ({ ...speed, modifiers: modifiers(speed.modifiers) })) },
    armorClass: captured.armorClass && { ...captured.armorClass, modifiers: modifiers(captured.armorClass.modifiers) },
    saves: map(captured.saves, statistic), skills: map(captured.skills, statistic), classDC: statistic(captured.classDC),
    perception: captured.perception && { ...statistic(captured.perception), senses: captured.perception.senses },
    wornArmor: items.get(captured.wornArmor) ?? null, heldShield: items.get(captured.heldShield) ?? null,
    conditions: { active: captured.conditions ?? [] },
    inventory: { contents: physical, currency: captured.coins, ...(captured.bulk ? { bulk: { ...captured.bulk, value: light(captured.bulk.light) } } : {}) },
  };
}

function convert(actor, { locale = "fr", formulas = {}, fingerprint = false, converter = { build }, shape = SHEET } = {}) {
  const warnings = new Set();
  const ctx = {
    locale, prepared: fingerprint ? null : { formulas },
    warn: (code, ref) => { warnings.add(ref ? `${code}:${ref}` : code); },
    text: (html, { max = 8000 } = {}) => String(html ?? "").replace(/<[^>]*>/g, "").slice(0, max),
  };
  const sheet = converter.build(actor, ctx);
  checkSheet(sheet, shape);
  return { sheet, warnings: [...warnings] };
}

const convertFixture = (name, options) => {
  const { captured, formulas, expected } = fixture(name);
  return { ...convert(revive(captured), { formulas, ...options }), expected, captured };
};

// The API contract's shape: allowed keys, codes, bounds. One failure there refuses the whole sheet.

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const SKILLS = {
  acrobatics: "dex", arcana: "int", athletics: "str", crafting: "int", deception: "cha", diplomacy: "cha", intimidation: "cha", medicine: "wis",
  nature: "wis", occultism: "int", performance: "cha", religion: "wis", society: "int", stealth: "dex", survival: "wis", thievery: "dex",
};
const VALUED = ["clumsy", "drained", "enfeebled", "frightened", "sickened", "slowed", "stunned", "stupefied"];
const PLAIN = ["blinded", "concealed", "confused", "controlled", "dazzled", "deafened", "encumbered", "fascinated", "fatigued", "fleeing", "grabbed",
  "hidden", "immobilized", "invisible", "off-guard", "paralyzed", "petrified", "prone", "quickened", "restrained", "unconscious", "undetected"];

const int = (min, max) => (value, path) => assert.ok(Number.isInteger(value) && !Object.is(value, -0) && value >= min && value <= max, `${path}: ${value}`);
const text = (max, { lines = false, required = false } = {}) => (value, path) => {
  assert.equal(typeof value, "string", path);
  assert.ok(value.length <= max && (!required || value.trim()) && (lines || !/[\r\n]/.test(value)), `${path}: ${value.slice(0, 80)}`);
};
const oneOf = (...codes) => (value, path) => assert.ok(codes.includes(value), `${path}: ${value}`);
const bool = (value, path) => assert.equal(typeof value, "boolean", path);
const nullable = check => (value, path) => value === null || check(value, path);
const optional = check => Object.assign((value, path) => check(value, path), { optional: true });
const ext = (value, path) => assert.match(String(value), /^[A-Za-z0-9._:-]{1,200}$/, path);
const object = shape => (value, path) => {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), path);
  for (const key of Object.keys(value)) assert.ok(key in shape, `${path}.${key} is not in the contract`);
  for (const [key, check] of Object.entries(shape)) {
    if (value[key] === undefined) assert.ok(check.optional, `${path}.${key} is missing`);
    else check(value[key], `${path}.${key}`);
  }
};
const array = (max, check, unique) => (value, path) => {
  assert.ok(Array.isArray(value) && value.length <= max, path);
  value.forEach((entry, index) => check(entry, `${path}[${index}]`));
  if (unique) assert.equal(new Set(value.map(unique)).size, value.length, `${path}: duplicates`);
};
const record = (key, check, max = Infinity) => (value, path) => {
  assert.ok(Object.keys(value).length <= max, path);
  for (const [name, entry] of Object.entries(value)) { assert.match(name, key, `${path}.${name}`); check(entry, `${path}.${name}`); }
};
const keyed = (keys, check) => object(Object.fromEntries(keys.map(key => [key, check])));

const EXT = /^[A-Za-z0-9._:-]{1,200}$/;
const rank = int(0, 4);
const box = { rank, item: int(-9, 9) };
const counter = nullable(object({ max: int(1, 20), per: oneOf("day", "hour", "tenMinutes", "none") }));
const cost = oneOf("1", "2", "3", "reaction", "free", "passive");
const byExt = entry => entry.ext;
const STORY = ["ethnicity", "nationality", "birthplace", "age", "gender", "height", "weight", "attitude", "edicts", "anathema", "likes", "dislikes", "catchphrases"];

/** The shape of a full sheet of one game of the family: its skills, its purse, its damage types, its magazine. */
const shapeOf = ({ skills: allowed, coins, coinMax, damageTypes, magazine }) => object({
  identity: object({ level: int(1, 20), xp: int(0, 9999), ancestry: text(80), heritage: text(80), background: text(80), class: text(80),
    size: oneOf("tiny", "sm", "med", "lg", "huge", "grg"), keyAbility: oneOf(...ABILITIES), deity: text(300) }),
  abilities: keyed(ABILITIES, object({ mod: int(-5, 9), partial: bool })),
  hpMax: int(0, 999),
  bulkBonus: object({ encumbered: int(0, 99), max: int(0, 99) }),
  speed: object({ land: int(0, 999), fly: int(0, 999), swim: int(0, 999), climb: int(0, 999), burrow: int(0, 999), notes: text(300) }),
  perception: object({ ...box, initiative: optional(int(-20, 20)), notes: text(300) }),
  senses: array(8, object({ type: text(40, { required: true }), acuity: optional(oneOf("precise", "imprecise", "vague")), range: optional(int(1, 999)) }), sense => sense.type),
  languages: object({ value: array(24, text(32, { required: true })), custom: text(200) }),
  saves: object({ fortitude: object(box), reflex: object(box), will: object(box), notes: text(300) }),
  ac: object({ item: int(-9, 9) }),
  defenses: keyed(["unarmored", "light", "medium", "heavy"], rank),
  attacks: keyed(["simple", "martial", "advanced", "unarmed"], rank),
  armor: object({ ext: optional(ext), name: text(120), category: oneOf("unarmored", "light", "medium", "heavy"), bonus: int(0, 10), dexCap: nullable(int(0, 9)),
    checkPenalty: int(-5, 0), speedPenalty: int(-20, 0), strength: int(-5, 9), penalises: bool, flexible: bool, group: text(300), traits: text(300) }),
  shield: nullable(object({ ext, name: text(120), bonus: int(0, 5), hardness: int(0, 30), hpMax: int(0, 300), bt: int(0, 300) })),
  iwr: keyed(["resistances", "weaknesses", "immunities"], text(300)),
  classDc: object(box),
  computed: object({ ac: int(0, 99), classDc: optional(int(0, 99)) }),
  skills: record(new RegExp(`^(${Object.keys(allowed).join("|")})$`), object(box)),
  lores: array(12, object({ ext, name: text(40, { required: true }), ...box }), byExt),
  skillNotes: text(300), attackNotes: text(300), wealthNotes: text(300),
  strikes: array(12, object({ ext, name: text(120), ability: oneOf("str", "dex"), ...box, agile: bool, ranged: bool, range: int(0, 999), dice: int(1, 9),
    die: oneOf(4, 6, 8, 10, 12), bonus: int(-9, 99), damageType: optional(oneOf(...Object.values(damageTypes))), damageNotes: text(300), traits: text(300),
    ...(magazine ? { capacity: int(0, 999), expend: int(1, 99) } : {}) }), byExt),
  feats: array(120, object({ ext, name: text(120), category: oneOf("ancestry", "class", "skill", "general", "bonus", "ancestryfeature", "classfeature"),
    level: int(1, 20), cost, traits: text(300), text: text(8000, { lines: true }), counter }), byExt),
  boosts: keyed(["5", "10", "15", "20"], array(4, oneOf(...ABILITIES), code => code)),
  actions: array(60, object({ ext, name: text(120), kind: oneOf("encounter", "exploration", "downtime"), cost, traits: text(300), trigger: text(300),
    text: text(8000, { lines: true }), counter }), byExt),
  items: array(150, object({ ext, name: text(120), qty: int(0, 9999), bulk: (value, path) => assert.match(value, /^(0|L|[1-9]|[1-4]\d|50)$/, path),
    carry: oneOf("worn", "held", "stowed", "dropped"), investable: bool, consumable: bool, notes: text(300) }), byExt),
  spellcasting: array(6, object({ ext, name: text(120), tradition: oneOf("arcane", "divine", "occult", "primal"), type: oneOf("prepared", "spontaneous", "innate", "focus"),
    ability: oneOf(...ABILITIES), ...box, slots: record(/^(\d|10)$/, int(0, 9)),
    spells: array(120, object({ ext, name: text(120), rank: int(0, 10), cost: text(300), traits: text(300), text: text(8000, { lines: true }), prepared: int(0, 9),
      signature: bool, uses: optional(int(1, 9)) })) }), byExt),
  focus: object({ max: int(0, 3) }),
  rituals: array(20, object({ ext, name: text(120), rank: int(0, 10), cost: text(300) }), byExt),
  story: object({ ...Object.fromEntries(STORY.map(key => [key, text(300)])), ...Object.fromEntries(["allies", "enemies", "organizations"].map(key => [key, text(300, { lines: true })])),
    ...Object.fromEntries(["appearance", "campaignNotes", "backstory"].map(key => [key, text(8000, { lines: true })])) }),
  state: object({ hp: int(0, 999), temp: int(0, 999), heroPoints: int(0, 3), dying: rank, wounded: rank, doomed: int(0, 3),
    conditions: (value, path) => { for (const [slug, entry] of Object.entries(value)) (VALUED.includes(slug) ? int(1, 4) : (_, at) => assert.ok(PLAIN.includes(slug) && entry === true, at))(entry, `${path}.${slug}`); },
    persistent: text(120), shield: optional(object({ hp: int(0, 300), raised: bool })), focus: int(0, 3),
    slots: record(EXT, record(/^([1-9]|10)$/, int(1, 9))), casts: record(EXT, int(1, 9)), counters: record(EXT, int(1, 20)),
    coins: keyed(coins, int(0, coinMax)), invested: record(EXT, value => assert.equal(value, true), 10),
    ...(magazine ? { ammoUsed: record(EXT, int(1, 999)) } : {}) }),
});
const SHEET = shapeOf(PF2E);
const SF2E_SHEET = shapeOf(starfinder.SF2E);

function checkSheet(sheet, shape = SHEET) {
  shape(sheet, "fullSheet");
  const { state } = sheet;
  const spells = sheet.spellcasting.flatMap(entry => entry.spells.map(spell => ({ ...spell, entry })));
  assert.equal(new Set(spells.map(byExt)).size, spells.length, "a spell's reference is unique across the sheet");
  // Every key of a state map names an entry that can spend that much.
  for (const [id, spent] of Object.entries(state.casts)) {
    const spell = spells.find(entry => entry.ext === id);
    assert.ok(spell && spent <= (spell.entry.type === "innate" ? spell.uses : spell.entry.type === "prepared" && spell.rank > 0 ? spell.prepared : 0), `casts.${id}`);
  }
  for (const [id, ranks] of Object.entries(state.slots)) {
    const entry = sheet.spellcasting.find(candidate => candidate.ext === id);
    assert.equal(entry?.type, "spontaneous");
    for (const [slot, spent] of Object.entries(ranks)) assert.ok(spent <= entry.slots[slot], `slots.${id}.${slot}`);
  }
  for (const [id, spent] of Object.entries(state.counters)) assert.ok([...sheet.feats, ...sheet.actions].find(entry => entry.ext === id)?.counter.max >= spent, `counters.${id}`);
  for (const id of Object.keys(state.invested)) assert.ok(sheet.items.find(entry => entry.ext === id)?.investable, `invested.${id}`);
  assert.equal(sheet.shield === null, state.shield === undefined);
  // A magazine's used rounds name a strike of the sheet and never pass its capacity.
  for (const [id, used] of Object.entries(state.ammoUsed ?? {})) assert.ok(used <= sheet.strikes.find(entry => entry.ext === id)?.capacity, `ammoUsed.${id}`);
}

/** The sums the site's page prints from the sheet. */
function sums(sheet, skills = SKILLS) {
  const { level, keyAbility } = sheet.identity;
  const mod = ability => sheet.abilities[ability].mod;
  const proficiency = value => (value > 0 ? level + 2 * value : 0);
  const total = (entry, ability) => mod(ability) + proficiency(entry?.rank ?? 0) + (entry?.item ?? 0);
  const { armor, shield } = sheet;
  const spared = slug => armor.flexible && ["acrobatics", "athletics"].includes(slug);
  const penalty = slug => (armor.penalises && ["acrobatics", "athletics", "stealth", "thievery", "piloting"].includes(slug) && !spared(slug) ? armor.checkPenalty : 0);
  const ac = 10 + Math.min(mod("dex"), armor.dexCap ?? Infinity) + proficiency(sheet.defenses[armor.category]) + armor.bonus + sheet.ac.item;
  const bulk = sheet.items.filter(item => item.carry !== "dropped").reduce((all, item) => all + ({ 0: 0, L: 1 }[item.bulk] ?? 10 * Number(item.bulk)) * item.qty, 0);
  return {
    ac, raised: ac + (shield?.bonus ?? 0), hpMax: sheet.hpMax, land: sheet.speed.land, perception: total(sheet.perception, "wis"),
    saves: { fortitude: total(sheet.saves.fortitude, "con"), reflex: total(sheet.saves.reflex, "dex"), will: total(sheet.saves.will, "wis") },
    skills: Object.fromEntries(Object.entries(skills).map(([slug, ability]) => [slug, total(sheet.skills[slug], ability) + penalty(slug)])),
    lores: Object.fromEntries(sheet.lores.map(lore => [lore.name, total(lore, "int")])),
    classDc: sheet.classDc.rank > 0 ? 10 + total(sheet.classDc, keyAbility) : null,
    entries: Object.fromEntries(sheet.spellcasting.map(entry => [entry.ext, total(entry, entry.ability)])),
    strikes: sheet.strikes.map(entry => {
      const first = total(entry, entry.ability);
      const step = entry.agile ? 4 : 5;
      return { name: entry.name, hits: [first, first - step, first - 2 * step] };
    }),
    bulk: Math.floor(bulk / 10),
    // The page's two Bulk limits: 5 and 10 plus Strength, plus the typed bonus.
    bulkLimits: { encumbered: 5 + mod("str") + sheet.bulkBonus.encumbered, max: 10 + mod("str") + sheet.bulkBonus.max },
  };
}

const modifier = (slug, type, value, more = {}) => ({ slug, type, modifier: value, enabled: true, ignored: false, ...more });
const byCondition = { rule: { item: { type: "condition" } } };
const weaponStrike = (id, { ability = "str", mod = 0, proficiency = 3, label = "Blade", ...more } = {}, item = {}) => ({
  slug: label.toLowerCase(), label, type: "strike", ready: true, totalModifier: mod + proficiency,
  modifiers: [modifier(ability, "ability", mod, { ability }), modifier("proficiency", "proficiency", proficiency)], variants: [{ penalty: 0 }, { penalty: -5 }, { penalty: -10 }],
  options: ["item:proficiency:rank:1"], altUsages: [], item: { id, isMelee: true, system: { damage: { dice: 1, die: "d8", damageType: "slashing" }, traits: { value: [] } }, ...item }, ...more,
});

test("the converter is Pathfinder's", () => assert.equal(system, "pf2e"));

for (const name of PLAYED) {
  test(`${name}: every total of the page is Foundry's, conditions and raised shield left out`, () => {
    const { sheet, expected, captured, warnings } = convertFixture(name);
    const { strikes, bulkLimits, ...totals } = sums(sheet);
    const { strikes: shown, ...numbers } = expected.numbers;
    assert.deepEqual(totals, numbers);
    assert.deepEqual(strikes, shown);
    assert.equal(sheet.computed.ac, numbers.ac);
    assert.equal(sheet.computed.classDc, numbers.classDc);
    // The two Bulk limits of the page are Foundry's, with nothing to warn about.
    assert.deepEqual(bulkLimits, { encumbered: captured.bulk.encumberedAfter, max: captured.bulk.max });
    assert.ok(!warnings.some(warning => warning.startsWith("BULK_DIFFERS:limits")));
  });

  test(`${name}: the fixture really holds numbers that play moved`, () => {
    const { captured, sheet } = convertFixture(name);
    const moved = [captured.armorClass.value !== sums(sheet).ac, captured.perception.mod !== sums(sheet).perception, captured.data.actions[0].totalModifier !== sums(sheet).strikes[0].hits[0]];
    assert.ok(moved.some(Boolean));
  });

  test(`${name}: the play state`, () => {
    const { sheet, expected } = convertFixture(name);
    assert.deepEqual(sheet.state, expected.state);
  });

  test(`${name}: a fingerprint needs no damage formula and does not move with play`, () => {
    const { captured } = fixture(name);
    const { state, ...sections } = convert(revive(captured), { fingerprint: true }).sheet;
    const rested = revive({ ...captured, data: { ...captured.data, attributes: { ...captured.data.attributes, hp: { ...captured.data.attributes.hp, value: 1, temp: 9 } } } });
    const { state: other, ...again } = convert(rested, { fingerprint: true }).sheet;
    assert.deepEqual(again, sections);
    assert.notDeepEqual(other, state);
  });
}

test("Kyra: a spell prepared above its rank is a line of that rank, a cantrip is rank 0", () => {
  const { sheet } = convertFixture("kyra");
  const font = sheet.spellcasting.find(entry => /Font/.test(entry.name));
  assert.deepEqual(font.slots, { 3: 5 });
  assert.deepEqual(font.spells.map(({ ext: id, rank: at, prepared }) => [/\.r3$/.test(id), at, prepared]), [[true, 3, 5]]);
  const cantrips = sheet.spellcasting[0].spells.filter(spell => /cantrip/i.test(spell.traits));
  assert.ok(cantrips.length && cantrips.every(spell => spell.rank === 0 && spell.prepared === 1));
  assert.equal(sheet.rituals.length, 1);
  assert.ok(sheet.spellcasting.every(entry => entry.spells.every(spell => spell.ext !== sheet.rituals[0].ext)));
  // Blinded makes immune to visual effects for as long as it lasts.
  assert.equal(sheet.iwr.immunities, "");
});

test("Valeros: a strike has its own rank, an armor too heavy penalises, a potency rune is the item bonus", () => {
  const { sheet } = convertFixture("valeros");
  assert.equal(sheet.attacks.martial, 2);
  assert.equal(sheet.strikes[0].rank, 3);
  assert.equal(sheet.armor.penalises, true);
  assert.equal(sheet.ac.item, 1);
  assert.equal(sheet.shield.bonus, 2);
  assert.equal(sheet.abilities.str.partial, true);
  const { dice, die, bonus, damageType, damageNotes } = sheet.strikes[0];
  assert.deepEqual({ dice, die, bonus, damageType, damageNotes }, { dice: 2, die: 8, bonus: 7, damageType: "S", damageNotes: "" });
});

test("a flexible armor too heavy spares Acrobatics and Athletics, as Foundry does", () => {
  const { captured, formulas, expected } = fixture("valeros");
  const armor = captured.items.find(item => item.id === captured.wornArmor);
  armor.system.traits.value.push("flexible");
  for (const slug of ["acrobatics", "athletics"]) {
    const check = captured.skills[slug].check;
    const penalty = check.modifiers.find(modifier => modifier.slug === "armor-check-penalty");
    check.modifiers = check.modifiers.filter(modifier => modifier !== penalty);
    captured.skills[slug].mod -= penalty.modifier;
  }
  const { sheet, warnings } = convert(revive(captured), { formulas });
  assert.equal(sheet.armor.flexible, true);
  assert.equal(sheet.armor.penalises, true);
  assert.deepEqual(warnings.filter(code => code.startsWith("BONUS_FOLDED:skills.")), []);
  const skills = sums(sheet).skills;
  assert.equal(skills.athletics, expected.numbers.skills.athletics + 3);
  assert.equal(skills.acrobatics, expected.numbers.skills.acrobatics + 3);
  assert.equal(skills.stealth, expected.numbers.skills.stealth);
});

test("Valeros: what is in a container says so in the site's language, the rest in the world's", () => {
  const inside = locale => convertFixture("valeros", { locale }).sheet.items.map(item => item.notes).find(notes => /Backpack/.test(notes));
  assert.match(inside("fr"), /^dans : Backpack/);
  assert.match(inside("en"), /^in: Backpack/);
  assert.match(inside("es"), /^en: Backpack/);
  assert.match(convertFixture("valeros", { locale: "de" }).sheet.attackNotes, /\(Meister\)/);
});

test("an actor with nothing on it still makes a valid sheet", () => {
  for (const actor of [{}, { system: {} }, { system: { details: { level: { value: 0 } }, actions: [null, {}] }, items: new Map() }]) {
    const { sheet } = convert(actor);
    assert.equal(sheet.identity.level, 1);
    assert.equal(sheet.armor.ext, undefined);
    assert.equal(sheet.computed.ac, 10);
    assert.equal(sheet.computed.classDc, undefined);
  }
});

test("a condition's penalty that hid another one gives it back", () => {
  const actor = { level: 1, system: { abilities: { wis: { mod: 2 } } }, conditions: { active: [{ slug: "frightened", value: 2, type: "condition" }] },
    perception: { rank: 1, mod: 3, check: { modifiers: [modifier("wis", "ability", 2), modifier("proficiency", "proficiency", 3), modifier("frightened", "status", -2, byCondition),
      modifier("curse", "status", -1, { enabled: false }), modifier("unmet", "status", 4, { enabled: false, ignored: true })] } } };
  const { sheet, warnings } = convert(actor);
  assert.deepEqual(sheet.perception, { rank: 1, item: -1, notes: "" });
  assert.deepEqual(sheet.state.conditions, { frightened: 2 });
  assert.ok(warnings.includes("BONUS_FOLDED:perception"));
});

test("a bonus past the box is told, and proficiency without the level fits in it", () => {
  const saves = { will: { rank: 1, mod: 30, check: { modifiers: [] } }, reflex: { rank: 1, mod: 2, check: { modifiers: [modifier("proficiency", "proficiency", 2)] } } };
  const { sheet, warnings } = convert({ level: 5, system: {}, saves });
  assert.equal(sheet.saves.will.item, 9);
  assert.equal(sheet.saves.reflex.item, -5);
  assert.ok(warnings.includes("BONUS_CLAMPED:saves.will") && warnings.includes("BONUS_FOLDED:saves.reflex"));
});

test("strikes of one item have distinct references", () => {
  const thrown = weaponStrike("AAAAAAAAAAAAAAAA", { label: "Dagger" }, { isMelee: false, altUsageType: "thrown", range: { increment: 10 } });
  const actions = [
    weaponStrike("AAAAAAAAAAAAAAAA", { label: "Dagger", altUsages: [thrown] }),
    weaponStrike("BBBBBBBBBBBBBBBB", { label: "Claw" }), weaponStrike("BBBBBBBBBBBBBBBB", { label: "Jaws" }), weaponStrike("BBBBBBBBBBBBBBBB", { label: "Jaws" }),
    weaponStrike("xxPF2ExUNARMEDxx", { label: "Fist", ready: false }, { category: "unarmed" }),
    { ...weaponStrike("CCCCCCCCCCCCCCCC"), type: "area-fire" }, { ...weaponStrike("DDDDDDDDDDDDDDDD"), visible: false },
  ];
  const { sheet } = convert({ level: 1, system: { actions } });
  assert.deepEqual(sheet.strikes.map(byExt), ["AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAA.thrown", "BBBBBBBBBBBBBBBB", "BBBBBBBBBBBBBBBB.jaws", "BBBBBBBBBBBBBBBB.jaws.2", "unarmed"]);
  assert.deepEqual([sheet.strikes[0].range, sheet.strikes[1].range, sheet.strikes[1].ranged], [0, 10, true]);
});

test("a strike on another attribute keeps its total", () => {
  const actor = { level: 1, system: { abilities: { str: { mod: 1 }, cha: { mod: 4 } }, actions: [weaponStrike("AAAAAAAAAAAAAAAA", { ability: "cha", mod: 4 })] } };
  const { sheet, warnings } = convert(actor);
  assert.deepEqual([sheet.strikes[0].ability, sheet.strikes[0].item], ["str", 3]);
  assert.equal(sums(sheet).strikes[0].hits[0], 7);
  assert.deepEqual(warnings, ["STRIKE_ADJUSTED:AAAAAAAAAAAAAAAA"]);
});

test("a strike whose formula could not be read shows the weapon's own dice, and says so", () => {
  const actor = { level: 1, system: { abilities: { str: { mod: 4 } }, actions: [weaponStrike("AAAAAAAAAAAAAAAA", { ability: "str", mod: 4 })] } };
  assert.deepEqual(convert(actor).warnings, ["STRIKE_ADJUSTED:AAAAAAAAAAAAAAAA"]);
  assert.deepEqual(convert(actor, { formulas: { AAAAAAAAAAAAAAAA: "1d8 + 4 slashing" } }).warnings, []);
});

test("damage formulas", () => {
  const sword = { dice: 1, die: "d8", damageType: "slashing" };
  const read = (formula, weapon = sword) => { const { dice, die, bonus, type, notes, adjusted } = damageOf(formula, weapon); return [`${dice}d${die}`, bonus, type, notes, adjusted]; };
  assert.deepEqual(read("2d8 + 4 slashing"), ["2d8", 4, "S", "", false]);
  assert.deepEqual(read("1d4 - 1 bludgeoning", { damageType: "bludgeoning" }), ["1d4", -1, "B", "", false]);
  assert.deepEqual(read("(2d8 + 4) slashing + 1d6 fire + 1d6 persistent fire"), ["2d8", 4, "S", "+ 1d6 fire + 1d6 persistent fire", false]);
  assert.deepEqual(read("1d8 + 1 + 1d4 + 1 piercing", { damageType: "piercing" }), ["1d8", 2, "P", "+ 1d4 piercing", false]);
  assert.deepEqual(read("(1d8 + 1) fire + 1 persistent fire", { damageType: "fire" }), ["1d8", 1, null, "fire + 1 persistent fire", true]);
  // A blowgun has no die: the sheet cannot print « 1 », the notes do.
  assert.deepEqual(read("1 piercing", { damageType: "piercing" }), ["1d4", 0, "P", "1 piercing", true]);
  assert.deepEqual(read("(1 + 1) acid + 1d6 persistent acid", { damageType: "acid" }), ["1d4", 0, null, "(1 + 1) acid + 1d6 persistent acid", true]);
  assert.deepEqual(read(undefined), ["1d8", 0, "S", "", false]);
  // A rule changed the type of the weapon's damage.
  assert.deepEqual(read("1d8 + 4 piercing"), ["1d8", 4, "P", "", false]);
  globalThis.CONFIG = { PF2E: { damageTypes: { fire: "Feu", piercing: "Perforant" } } };
  try {
    assert.deepEqual(read("1d8 + 4 feu"), ["1d8", 4, null, "feu", true]);
    assert.deepEqual(read("1d8 + 4 perforant"), ["1d8", 4, "P", "", false]);
    assert.deepEqual(read("1d8 + 4 anything"), ["1d8", 4, "S", "", false]);
  } finally { delete globalThis.CONFIG; }
});

test("the formulas are asked for without a roll, and on a copy free of conditions", async () => {
  const asked = [];
  const strikeOf = formula => ({ ...weaponStrike("AAAAAAAAAAAAAAAA"), damage: async options => { asked.push(options); return formula; } });
  const clean = { system: { actions: [strikeOf("1d8 + 4 slashing")] } };
  const actor = {
    system: { actions: [strikeOf("1d8 + 2 slashing")] }, items: new Map([["c", { id: "c", type: "condition", slug: "enfeebled" }]]),
    toObject: () => ({ items: [{ _id: "c", type: "condition" }, { _id: "w", type: "weapon" }] }),
    clone: ({ items }, options) => { assert.deepEqual(items, [{ _id: "w", type: "weapon" }]); assert.equal(options.keepId, true); return clean; },
  };
  assert.deepEqual(await prepare(actor), { formulas: { AAAAAAAAAAAAAAAA: "1d8 + 4 slashing" } });
  assert.deepEqual(asked, [{ getFormula: true, target: { document: null } }]);
  assert.deepEqual(await prepare({ ...actor, clone: () => { throw new Error("no copy"); } }), { formulas: { AAAAAAAAAAAAAAAA: "1d8 + 2 slashing" } });
});

const item = (id, type, data = {}, more = {}) => ({ id, name: id, type, sort: 0, system: { quantity: 1, bulk: { value: 0 }, equipped: { carryType: "worn" }, ...data }, ...more });
const pack = (...items) => ({ level: 1, system: {}, items: new Map(items.map(entry => [entry.id, entry])) });

const limits = (encumberedAfter, max, str = 3) => convert({ system: { abilities: { str: { mod: str } } }, inventory: { bulk: { encumberedAfter, max, value: light(0) } } });

test("the Bulk limits above the page's own are sent as a bonus, with no warning", () => {
  const { sheet, warnings } = limits(11, 18);
  assert.deepEqual(sheet.bulkBonus, { encumbered: 3, max: 5 });
  assert.deepEqual(warnings, []);
  assert.deepEqual(limits(8, 13).sheet.bulkBonus, { encumbered: 0, max: 0 });
  assert.deepEqual(convert({ system: {} }).sheet.bulkBonus, { encumbered: 0, max: 0 });
});

test("a Bulk limit below the page's own sends 0 and says the limits differ", () => {
  const { sheet, warnings } = limits(6, 15);
  assert.deepEqual(sheet.bulkBonus, { encumbered: 0, max: 2 });
  assert.deepEqual(warnings, ["BULK_DIFFERS:limits"]);
});

test("a Bulk bonus past 99 is brought to the bound, clamped and said to differ", () => {
  const { sheet, warnings } = limits(8, 200);
  assert.deepEqual(sheet.bulkBonus, { encumbered: 0, max: 99 });
  assert.deepEqual(warnings.sort(), ["BULK_DIFFERS:limits", "VALUE_CLAMPED:bulkBonus.max"]);
});

test("a backpack takes off the first Bulk it holds, and the notes keep the real one", () => {
  const { sheet } = convert(pack(
    item("pack", "backpack", { bulk: { value: 0.1, ignored: 2 }, stowing: true }),
    item("pouch", "backpack", { bulk: { value: 0.1, ignored: 0 }, stowing: true, containerId: "pack" }),
    item("rope", "equipment", { bulk: { value: 0.1 }, containerId: "pouch" }),
    item("tent", "equipment", { bulk: { value: 1 }, containerId: "pack" }),
    item("anvil", "equipment", { bulk: { value: 4 }, containerId: "pack" }),
    item("arrows", "ammo", { quantity: 20, bulk: { value: 0.1, per: 10 } }),
  ));
  const row = id => { const { bulk, carry, notes } = sheet.items.find(entry => entry.ext === id); return [bulk, carry, notes]; };
  assert.deepEqual(row("pack"), ["L", "worn", ""]);
  assert.deepEqual(row("rope"), ["0", "stowed", "dans : pouch, Encombrement L"]);
  assert.deepEqual(row("tent"), ["0", "stowed", "dans : pack, Encombrement 1"]);
  assert.deepEqual(row("anvil"), ["4", "stowed", "dans : pack"]);
  assert.equal(row("arrows")[0], "0");
});

test("what lies on the ground is dropped with its content, coins are not items, an unidentified item cannot be invested", () => {
  const { sheet } = convert(pack(
    item("chest", "backpack", { equipped: { carryType: "dropped" }, stowing: true }), item("gem", "treasure", { containerId: "chest" }),
    item("gold", "treasure", { category: "coin", quantity: 40 }),
    item("ring", "equipment", { equipped: { carryType: "worn", invested: true } }, { isIdentified: false }), item("cloak", "equipment", { equipped: { carryType: "attached", invested: true } }),
  ));
  assert.deepEqual(sheet.items.map(({ ext: id, carry, investable }) => [id, carry, investable]), [["chest", "dropped", false], ["gem", "dropped", false], ["ring", "worn", false], ["cloak", "worn", true]]);
  assert.deepEqual(sheet.state.invested, { cloak: true });
});

test("a container that holds itself does not loop", () => {
  const { sheet } = convert(pack(item("a", "backpack", { containerId: "b" }), item("b", "backpack", { containerId: "a" })));
  assert.equal(sheet.items.length, 2);
});

test("a feat's level is its slot's, its uses are counted by the period the sheet knows", () => {
  const feat = (id, data, more) => item(id, "feat", { category: "class", level: { value: 4 }, ...data }, more);
  const { sheet } = convert(pack(
    feat("slot", { location: "class-6" }), feat("archetype", { location: "archetype-8", category: "deityboon" }), feat("granted", { location: "Kq3vYh2mPz81LsWd", level: { value: 4, taken: 2 } }),
    feat("feature", { level: { value: 0 } }), feat("gone", {}, { suppressed: true }),
    feat("daily", { frequency: { max: 3, value: 1, per: "day" }, actionType: { value: "action" }, actions: { value: 2 } }), feat("weekly", { frequency: { max: 1, value: 1, per: "P1W" }, actionType: { value: "reaction" } }),
  ));
  assert.deepEqual(sheet.feats.map(({ ext: id, level, category }) => [id, level, category]),
    [["slot", 6, "class"], ["archetype", 8, "bonus"], ["granted", 2, "class"], ["feature", 1, "class"], ["daily", 4, "class"], ["weekly", 4, "class"]]);
  assert.deepEqual(sheet.feats.slice(4).map(({ cost: at, counter: uses }) => [at, uses]), [["2", { max: 3, per: "day" }], ["reaction", { max: 1, per: "none" }]]);
  assert.deepEqual(sheet.state.counters, { daily: 2 });
});

test("a flexible caster spends common slots; wand and ritual entries are no entries", () => {
  const entry = (id, value, more = {}) => item(id, "spellcastingEntry", { prepared: { value, ...more }, tradition: { value: "arcane" }, ability: { value: "int" }, proficiency: { value: 1 }, slots: { slot1: { max: 3, value: 1, prepared: [] } } });
  const spell = item("spell", "spell", { location: { value: "flexible", signature: true }, level: { value: 1 }, traits: { value: [] } });
  const { sheet } = convert(pack(entry("flexible", "prepared", { flexible: true }), entry("wand", "items"), entry("ritual", "ritual"), spell));
  assert.deepEqual(sheet.spellcasting.map(({ ext: id, type }) => [id, type]), [["flexible", "spontaneous"]]);
  assert.equal(sheet.spellcasting[0].spells[0].signature, true);
  assert.deepEqual(sheet.state.slots, { flexible: { 1: 2 } });
});

test("at most ten invested items are sent: an eleventh would refuse the whole sheet", () => {
  const worn = count => pack(...Array.from({ length: count }, (_, index) => item(`ring${index}`, "equipment", { equipped: { carryType: "worn", invested: true } })));
  const ten = convert(worn(10));
  assert.equal(Object.keys(ten.sheet.state.invested).length, 10);
  assert.ok(!ten.warnings.includes("LIST_CUT:invested"));
  const eleven = convert(worn(11));
  assert.deepEqual(Object.keys(eleven.sheet.state.invested), Array.from({ length: 10 }, (_, index) => `ring${index}`));
  assert.equal(eleven.sheet.items.length, 11);
  assert.ok(eleven.warnings.includes("LIST_CUT:invested"));
});

const innate = item("innate", "spellcastingEntry", { prepared: { value: "innate" }, tradition: { value: "arcane" }, ability: { value: "cha" }, proficiency: { value: 1 } });
const innateSpell = (id, uses) => item(id, "spell", { location: { value: "innate", ...(uses ? { uses } : {}) }, level: { value: 2 }, traits: { value: [] } });

test("an optional number without a value is left out, a feat's level is never 0", () => {
  const { sheet, warnings } = convert(pack(innate, innateSpell("none"), innateSpell("zero", { max: 0, value: 0 }), innateSpell("two", { max: 2, value: 2 }),
    ...[0, null, undefined].map((max, index) => item(`feat${index}`, "feat", { level: { value: 0 }, frequency: { max, value: 0, per: "day" } })),
    item("slot", "feat", { location: "class-0", level: { value: 0 } }), item("action", "action", { frequency: { max: 0, value: 0, per: "day" } })));
  assert.deepEqual(sheet.spellcasting[0].spells.map(spell => ["uses" in spell, spell.uses]), [[false, undefined], [false, undefined], [true, 2]]);
  assert.ok([...sheet.feats, ...sheet.actions].every(entry => entry.counter === null));
  assert.deepEqual(sheet.feats.map(feat => feat.level), [1, 1, 1, 1]);
  assert.deepEqual(sheet.state.counters, {});
  assert.ok(!warnings.some(warning => warning.startsWith("VALUE_CLAMPED")));
});

test("the state maps are keyed by the reference of an entry sent, and hold what is spent only", () => {
  const spontaneous = item("sorcerer", "spellcastingEntry", { prepared: { value: "spontaneous" }, tradition: { value: "arcane" }, ability: { value: "cha" }, proficiency: { value: 1 },
    slots: { slot1: { max: 3, value: 3 }, slot2: { max: 2, value: 0 } } });
  const rested = item("rested", "spellcastingEntry", { ...spontaneous.system, slots: { slot1: { max: 3, value: 3 } } });
  const wizard = item("wizard", "spellcastingEntry", { ...spontaneous.system, prepared: { value: "prepared" },
    slots: { slot1: { max: 1, prepared: [{ id: "bolt", expended: false }] }, slot3: { max: 2, prepared: [{ id: "bolt", expended: true }, { id: "bolt", expended: false }] } } });
  const uses = (id, value) => item(id, "feat", { frequency: { max: 2, value, per: "day" } });
  const { sheet } = convert(pack(spontaneous, rested, wizard, item("bolt", "spell", { location: { value: "wizard" }, level: { value: 1 }, traits: { value: [] } }),
    innate, innateSpell("fresh", { max: 2, value: 2 }), innateSpell("cast", { max: 2, value: 1 }), uses("unused", 2), uses("used", 0),
    item("worn", "equipment", { equipped: { carryType: "worn", invested: true } }), item("idle", "equipment", { equipped: { carryType: "worn", invested: false } })));
  const { slots, casts, counters, invested } = sheet.state;
  assert.deepEqual({ slots, casts, counters, invested }, { slots: { sorcerer: { 2: 2 } }, casts: { "bolt.r3": 1, cast: 1 }, counters: { used: 2 }, invested: { worn: true } });
});

test("conditions the sheet does not list are told, the valued ones are bounded", () => {
  const active = [{ slug: "cursebound", value: 1 }, { slug: "stunned", value: 7 }, { slug: "dying", value: 1 }, { slug: "prone" },
    { slug: "persistent-damage", system: { persistent: { formula: "1d6", damageType: "fire" } } }, { slug: "persistent-damage", system: { persistent: { formula: "2d4", damageType: "bleed" } } }];
  const { sheet, warnings } = convert({ system: {}, conditions: { active } });
  assert.deepEqual(sheet.state.conditions, { stunned: 4, prone: true });
  assert.equal(sheet.state.persistent, "1d6 fire, 2d4 bleed");
  assert.deepEqual(warnings.sort(), ["CODE_UNKNOWN:cursebound", "VALUE_CLAMPED:conditions.stunned"]);
});

test("senses keep their acuity and range, everyone's are left out", () => {
  const senses = [{ type: "vision" }, { type: "hearing" }, { type: "darkvision", acuity: "precise", range: Infinity }, { type: "scent", acuity: "imprecise", range: 30 }, { type: "dreamsense" }];
  const { sheet, warnings } = convert({ system: {}, perception: { rank: 0, mod: 0, check: { modifiers: [] }, senses } });
  assert.deepEqual(sheet.senses, [{ type: "darkvision" }, { type: "scent", acuity: "imprecise", range: 30 }]);
  assert.deepEqual(warnings, ["CODE_UNKNOWN:dreamsense"]);
});

test("the story: lists on one line, formatted text through the shared conversion", () => {
  const biography = { edicts: ["help others", "share food"], anathema: [], birthPlace: "Absalom", allies: "<p>The Circle</p>", backstory: "<p>Born.</p>", beliefs: "kept in Foundry" };
  const { story } = convert({ system: { details: { age: { value: 31 }, biography } } }).sheet;
  assert.deepEqual([story.edicts, story.anathema, story.birthplace, story.allies, story.backstory, story.age], ["help others; share food", "", "Absalom", "The Circle", "Born.", "31"]);
});

test("everything too long or too many is cut and told", () => {
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(`i${index}`));
  const long = "word ".repeat(100);
  const actor = { ...pack(...many(160, id => item(id, "equipment", { equipped: { carryType: "worn", invested: true }, quantity: 100000 }, { name: long })), ...many(13, id => item(`l${id}`, "lore", {}, { name: long })),
    item("blank", "lore", {}, { name: " " }), ...many(130, id => item(`f${id}`, "feat"))),
  class: { name: long }, system: { details: { xp: { value: 123456 }, languages: { value: many(30, id => id), details: long }, biography: { likes: long } }, actions: many(15, id => weaponStrike(id.padEnd(16, "x"))) } };
  const { sheet, warnings } = convert(actor);
  assert.deepEqual([sheet.items.length, sheet.lores.length, sheet.feats.length, sheet.strikes.length, sheet.languages.value.length, Object.keys(sheet.state.invested).length], [150, 12, 120, 12, 24, 10]);
  for (const warning of ["LIST_CUT:items", "LIST_CUT:lores", "LIST_CUT:feats", "LIST_CUT:strikes", "LIST_CUT:languages", "LIST_CUT:invested", "NAME_BLANK:blank", "VALUE_CLAMPED:identity.xp",
    "VALUE_CLAMPED:i0", "TEXT_TRUNCATED:identity.class", "TEXT_TRUNCATED:story.likes"]) assert.ok(warnings.includes(warning), warning);
});

test("trait labels are the system's, the rarity first", () => {
  globalThis.CONFIG = { PF2E: { featTraits: { general: "T.General" }, rarityTraits: { rare: "T.Rare" } } };
  globalThis.game = { i18n: { localize: key => ({ "T.General": "Général", "T.Rare": "Rare" })[key] ?? key } };
  try {
    const { sheet } = convert(pack(item("feat", "feat", { traits: { value: ["general", "odd"], rarity: "rare" } })));
    assert.equal(sheet.feats[0].traits, "Rare, Général, odd");
    // Two GMs whose Foundry is in two languages find the same fingerprint.
    const printed = () => fullSheetFingerprintData(pack(item("feat", "feat", { traits: { value: ["general", "odd"], rarity: "rare" } })), "pf2e");
    const french = printed();
    globalThis.game.i18n.localize = key => `(en) ${key}`;
    assert.equal(french.feats[0].traits, "rare, general, odd");
    assert.deepEqual(printed(), french);
  } finally { delete globalThis.CONFIG; delete globalThis.game; }
});

test("initiative: what a feat adds to Perception, or another skill, without the conditions", () => {
  const perception = { rank: 1, mod: 5, check: { modifiers: [modifier("wis", "ability", 2), modifier("proficiency", "proficiency", 3)] } };
  const of = (mod, modifiers, statistic = "perception") => convert({ level: 1, system: { abilities: { wis: { mod: 2 } }, initiative: { statistic } }, perception, initiative: { mod, statistic: { check: { modifiers } } } }).sheet.perception;
  const base = perception.check.modifiers;
  assert.deepEqual(of(5, base), { rank: 1, item: 0, notes: "" });
  assert.deepEqual(of(7, [...base, modifier("scout", "circumstance", 2)]), { rank: 1, item: 0, notes: "", initiative: 2 });
  assert.deepEqual(of(3, [...base, modifier("frightened", "status", -2, byCondition)]), { rank: 1, item: 0, notes: "" });
  assert.deepEqual(of(9, [], "stealth"), { rank: 1, item: 0, notes: "PF2E.InitiativeLabel: stealth", initiative: 4 });
});

test("a kineticist's Elemental Blast is a melee and a ranged strike per element", async () => {
  const asked = [];
  const statistic = { rank: 1, check: { modifiers: [modifier("con", "ability", 4, { ability: "con" }), modifier("proficiency", "proficiency", 3)] } };
  const config = { ready: true, element: "fire", label: "Elemental Blast (Fire)", dieFaces: 6, range: { increment: null, max: 60 }, statistic, item: { id: "bLaStItEm0000001", system: { traits: { value: ["attack"] } } },
    damageTypes: [{ value: "cold", selected: false }, { value: "fire", selected: true }], maps: { melee: { map0: "+7" }, ranged: { map0: "+7" } } };
  const targets = Object.assign(Object.create({ first: () => "the GM's target" }), {});
  globalThis.game = { user: { targets }, pf2e: { ElementalBlast: class {
    constructor(owner) { this.configs = owner.off ? [{ ...config, ready: false }] : [config, { ...config, ready: false }]; }
    async damage(options) { assert.equal(game.user.targets.first(), undefined); asked.push(options); return "2d6 + 4 fire"; }
  } } };
  try {
    const actor = { level: 1, system: { abilities: { con: { mod: 4 } } }, flags: { pf2e: { kineticist: {} } } };
    const prepared = await prepare(actor);
    assert.equal(targets.first(), "the GM's target");
    assert.deepEqual(asked[1], { element: "fire", damageType: "fire", melee: false, outcome: "success", getFormula: true });
    const { sheet } = convert(actor, prepared);
    assert.deepEqual(sheet.strikes.map(({ ext: id, range, dice, die, bonus, damageNotes }) => [id, range, dice, die, bonus, damageNotes]),
      [["bLaStItEm0000001.fire.melee", 0, 2, 6, 4, "fire"], ["bLaStItEm0000001.fire.ranged", 60, 2, 6, 4, "fire"]]);
    assert.deepEqual(sums(sheet).strikes[0], { name: "Elemental Blast (Fire)", hits: [7, 2, -3] });
    assert.deepEqual(convert({ ...actor, flags: {} }).sheet.strikes, []);
    // The aura is off: the blasts come from a copy that has it, and the actor itself is left alone.
    const items = [{ _id: "bLaStItEm0000001", type: "action" }];
    const off = { ...actor, off: true, rollOptions: { all: {} }, toObject: () => ({ items }),
      clone(changes, options) { assert.deepEqual([changes.items.length, changes.items[1].system.slug, options], [2, "effect-kinetic-aura", { keepId: true }]); return { ...this, off: false }; } };
    assert.deepEqual(convert(off, await prepare(off)).sheet.strikes, sheet.strikes);
    assert.equal(items.length, 1);
  } finally { delete globalThis.game; }
});

test("a resource given by a feat is its counter, unless items are counted for it", () => {
  const resources = {};
  const owner = { synthetics: { resources } };
  const pool = item("pool", "feat", {}, { actor: owner });
  const vials = item("vials", "feat", {}, { actor: owner });
  Object.assign(resources, { pool: { item: pool, max: 4, value: 1, renew: "daily" }, vials: { item: vials, max: 6, value: 2, itemUUID: "Compendium.x" } });
  const { sheet } = convert(pack(pool, vials));
  assert.deepEqual([sheet.feats.map(entry => entry.counter), sheet.state.counters], [[{ max: 4, per: "day" }, null], { pool: 3 }]);
  // Another feat raised the same pool: the actor's total counts.
  owner.system = { resources: { pool: { max: 6, value: 4 } } };
  const raised = convert(pack(pool)).sheet;
  assert.deepEqual([raised.feats[0].counter.max, raised.state.counters], [6, { pool: 2 }]);
});

test("a feat names the character's own class only", () => {
  globalThis.CONFIG = { PF2E: { classTraits: { fighter: "Fighter", monk: "Monk" } } };
  try {
    const shared = item("shared", "feat", { traits: { value: ["fighter", "monk", "press"] } });
    const traits = slug => convert({ ...pack(shared), class: { name: slug, slug } }).sheet.feats[0].traits;
    assert.equal(traits("fighter"), "fighter, press");
    assert.equal(traits("rogue"), "fighter, monk, press", "a feat of another class, through an archetype, keeps its traits");
  } finally { delete globalThis.CONFIG; }
});

// ── Starfinder 2e: the same converter with the variant of that game ──
// Obozaya is a level 4 Vesk soldier prepared by sf2e 1.7.2 in a live throwaway world: a laser rifle with a battery (6 of 20
// used, 2 per shot), a semi-auto pistol with 7 rounds of 10, a flamethrower (chem tank 14 of 16, area fire first), a machine gun
// full, a boom pistol, an acid dart rifle and a scattergun with nothing loaded, a seeker rifle that deals void damage, a heavy
// armor too heavy for her (it lowers Piloting, a Dexterity skill, which the page lowers too), Frightened 3 and
// Suppressed (a condition of that game the sheet has no code for).

const SF2E_CONFIG = { PF2E: { ammoTypes: { battery: { magazine: 10 }, "chem-tank": { magazine: 8 }, "projectile-ammo": { magazine: false } }, damageTypes: { void: "Void", fire: "Fire", piercing: "Piercing", force: "Force" } } };
const starfinderSkills = { ...SKILLS, computers: "int", piloting: "dex" };
const starfinderConvert = (actor, options) => convert(actor, { converter: starfinder, shape: SF2E_SHEET, ...options });
const starfinderFixture = options => {
  const { captured, formulas, expected } = fixture("obozaya", "sf2e");
  return { ...starfinderConvert(revive(captured), { formulas, ...options }), expected, captured };
};
const withStarfinder = run => {
  globalThis.CONFIG = SF2E_CONFIG;
  try { return run(); } finally { delete globalThis.CONFIG; }
};
const strikeNamed = (sheet, name) => sheet.strikes.find(entry => entry.name === `Commercial ${name}`);

test("sf2e: the converter is the Pathfinder one with the Starfinder variant", () => {
  assert.equal(starfinder.system, "sf2e");
  assert.equal(starfinder.prepare, prepare);
  assert.deepEqual(starfinder.SF2E.coins, ["credits", "upb"]);
  assert.deepEqual(Object.keys(starfinder.SF2E.skills).slice(-2), ["computers", "piloting"]);
  assert.deepEqual(Object.values(starfinder.SF2E.damageTypes).sort(), ["B", "P", "S", "acid", "cold", "electricity", "fire", "sonic"]);
});

test("Obozaya: every total of the page is Foundry's, with Computers and Piloting", () => withStarfinder(() => {
  const { sheet, expected, captured, warnings } = starfinderFixture();
  const { strikes, bulkLimits, ...totals } = sums(sheet, starfinderSkills);
  const { strikes: shown, ...numbers } = expected.numbers;
  assert.deepEqual(totals, numbers);
  // Walking Armory raises the limits by half the Constitution modifier and by all of it (+2 here): sent as a bonus of 1 and 2.
  assert.deepEqual(sheet.bulkBonus, { encumbered: 1, max: 2 });
  assert.deepEqual(bulkLimits, { encumbered: captured.bulk.encumberedAfter, max: captured.bulk.max });
  assert.ok(!warnings.some(warning => warning.startsWith("BULK_DIFFERS:limits")));
  assert.deepEqual(strikes, shown);
  assert.equal(sheet.computed.ac, numbers.ac);
  assert.equal(sheet.computed.classDc, numbers.classDc);
  assert.deepEqual(sheet.skills.computers, { rank: 2, item: 0 });
}));

test("Obozaya: the play state, with credits and UPB and the rounds used", () => withStarfinder(() => {
  const { sheet, expected } = starfinderFixture();
  assert.deepEqual(sheet.state, expected.state);
  assert.deepEqual(Object.keys(sheet.state.coins), ["credits", "upb"]);
}));

test("Obozaya: a fingerprint needs no damage formula and does not move with the rounds used", () => withStarfinder(() => {
  const { captured } = fixture("obozaya", "sf2e");
  const { state, ...sections } = starfinderConvert(revive(captured), { fingerprint: true }).sheet;
  const fired = structuredClone(captured);
  const battery = fired.data.actions.find(action => action.slug === "laser-rifle").ammunition.loaded[0];
  battery.quantity -= 2;
  const { state: other, ...again } = starfinderConvert(revive(fired), { fingerprint: true }).sheet;
  assert.deepEqual(again, sections);
  assert.notDeepEqual(other, state);
}));

test("Obozaya: a magazine weapon's capacity is its magazine's, the others' is the weapon's", () => withStarfinder(() => {
  const { sheet } = starfinderFixture();
  const magazine = name => { const { capacity, expend } = strikeNamed(sheet, name); return [capacity, expend]; };
  // The weapon's own capacity is 1 (one magazine); the rounds are the battery's or the chem tank's.
  assert.deepEqual(magazine("Laser Rifle"), [20, 2]);
  assert.deepEqual(magazine("Boom Pistol"), [10, 2]);
  assert.deepEqual(magazine("Flamethrower"), [16, 2]);
  assert.deepEqual(magazine("Semi-Auto Pistol"), [10, 1]);
  assert.deepEqual(magazine("Machine Gun"), [20, 1]);
  assert.deepEqual(magazine("Scattergun"), [4, 1]);
  assert.deepEqual([sheet.strikes.find(entry => entry.ext === "unarmed").capacity, sheet.strikes.find(entry => entry.ext === "unarmed").expend], [0, 1]);
  const { ammoUsed } = sheet.state;
  const used = name => ammoUsed[strikeNamed(sheet, name).ext] ?? 0;
  assert.deepEqual(["Laser Rifle", "Boom Pistol", "Flamethrower", "Semi-Auto Pistol", "Machine Gun", "Scattergun", "Acid Dart Rifle", "Seeker Rifle"].map(used), [6, 2, 2, 3, 0, 4, 5, 1]);
}));

test("Obozaya: the scattergun and the flamethrower are strikes, the machine gun's automatic fire is not", () => withStarfinder(() => {
  const { sheet } = starfinderFixture();
  const names = sheet.strikes.map(({ name }) => name);
  assert.equal(names.filter(name => name === "Commercial Machine Gun").length, 1);
  assert.deepEqual(["Flamethrower", "Scattergun"].map(name => strikeNamed(sheet, name)?.ext), ["YfvrFyvDA6UavQQ0", "Fl4h81L5WQ5r4VPW"]);
  assert.equal(sheet.strikes.length, 9);
}));

test("Obozaya: the eight damage types stay, any other is written out and told", () => withStarfinder(() => {
  const { sheet, warnings } = starfinderFixture();
  assert.deepEqual(["Laser Rifle", "Boom Pistol", "Acid Dart Rifle", "Semi-Auto Pistol"].map(name => strikeNamed(sheet, name).damageType), ["fire", "sonic", "acid", "P"]);
  const seeker = strikeNamed(sheet, "Seeker Rifle");
  assert.equal(seeker.damageType, undefined);
  assert.deepEqual([seeker.dice, seeker.die, seeker.bonus, seeker.damageNotes], [1, 10, 1, "void"]);
  assert.deepEqual(warnings.filter(code => code.startsWith("STRIKE_ADJUSTED")), [`STRIKE_ADJUSTED:${seeker.ext}`]);
}));

test("Obozaya: the armor check penalty lowers Piloting, which the page applies itself: nothing goes into the box", () => withStarfinder(() => {
  const { sheet, warnings, captured } = starfinderFixture();
  assert.deepEqual([sheet.armor.penalises, sheet.armor.checkPenalty], [true, -3]);
  assert.deepEqual(sheet.skills.piloting, { rank: 1, item: 0 });
  assert.ok(!warnings.includes("BONUS_FOLDED:skills.piloting"));
  // Athletics is one of the four the page lowers by itself.
  assert.equal(sheet.skills.athletics.item, 0);
  assert.ok(captured.skills.piloting.check.modifiers.some(entry => entry.slug === "armor-check-penalty"));
}));

test("Obozaya: Frightened is kept, a condition of the game with no code is told", () => withStarfinder(() => {
  const { sheet, warnings } = starfinderFixture();
  assert.deepEqual(sheet.state.conditions, { frightened: 3 });
  assert.ok(warnings.includes("CODE_UNKNOWN:suppressed"));
}));

test("Obozaya: the story keeps the keys of Pathfinder, the labels are the site's", () => withStarfinder(() => {
  const { sheet } = starfinderFixture();
  assert.deepEqual([sheet.story.ethnicity, sheet.story.nationality, sheet.story.age], ["Vesk-Vault", "Absalom Station", "31"]);
  assert.equal(sheet.story.backstory, "Veteran of the Veskarium.");
  assert.deepEqual(sheet.languages.value, ["common", "vesk"]);
}));

test("sf2e: only credits and UPB are the purse, the four Pathfinder coins are ignored, and the largest purse is the site's", () => {
  const purse = { pp: 3, gp: 4, sp: 5, cp: 6, credits: 1_500_000_000, upb: 12 };
  const actor = { level: 1, system: {}, inventory: { currency: purse } };
  const starfinderSheet = starfinderConvert(actor);
  assert.deepEqual(starfinderSheet.sheet.state.coins, { credits: 999_999_999, upb: 12 });
  assert.ok(starfinderSheet.warnings.includes("VALUE_CLAMPED:coins.credits"));
  assert.deepEqual(convert(actor).sheet.state.coins, { pp: 3, gp: 4, sp: 5, cp: 6 });
  // Pathfinder sends nothing of the magazine.
  const pathfinder = convert({ level: 1, system: { actions: [weaponStrike("AAAAAAAAAAAAAAAA")] } }).sheet;
  assert.equal("capacity" in pathfinder.strikes[0] || "ammoUsed" in pathfinder.state, false);
});

test("sf2e: a magazine weapon with nothing loaded has no capacity, an empty battery is all used", () => withStarfinder(() => {
  const rifle = (ammunition, ammo = { baseType: "battery", capacity: 1 }, expend = 2) => ({ ...weaponStrike("AAAAAAAAAAAAAAAA", { label: "Rifle", ...(ammunition ? { ammunition } : {}) }),
    item: { ...weaponStrike("AAAAAAAAAAAAAAAA").item, isMelee: false, range: { increment: 100 }, system: { traits: { value: [] }, damage: { dice: 1, die: "d8", damageType: "fire" }, ammo, expend } } });
  const read = (...args) => { const { sheet } = starfinderConvert({ level: 1, system: { actions: [rifle(...args)] } }); return [sheet.strikes[0].capacity, sheet.strikes[0].expend, sheet.state.ammoUsed]; };
  assert.deepEqual(read({ capacity: 1, loaded: [] }), [0, 2, {}]);
  assert.deepEqual(read({ capacity: 1, loaded: [{ quantity: 0, max: 20 }] }), [20, 2, { AAAAAAAAAAAAAAAA: 20 }]);
  assert.deepEqual(read({ capacity: 1, loaded: [{ quantity: 20, max: 20 }] }), [20, 2, {}]);
  assert.deepEqual(read(null, null, null), [0, 1, {}]);
  // A weapon fed by rounds: two stacks of one weapon's capacity, what is not loaded is used, and the count never passes the capacity.
  const rounds = { baseType: "projectile-ammo", capacity: 10 };
  assert.deepEqual(read({ capacity: 10, loaded: [{ quantity: 3, max: 6 }, { quantity: 4, max: 7 }] }, rounds, 1), [10, 1, { AAAAAAAAAAAAAAAA: 3 }]);
  assert.deepEqual(read({ capacity: 10, loaded: [{ quantity: 14, max: 14 }] }, rounds, 1), [10, 1, {}]);
  assert.deepEqual(read({ capacity: 10, loaded: [] }, rounds, 1), [10, 1, { AAAAAAAAAAAAAAAA: 10 }]);
  // Its ammunition built in, a weapon holds nothing loaded and Foundry counts no round: nothing is used.
  assert.deepEqual(read({ capacity: 3, loaded: [] }, { baseType: null, builtIn: true, capacity: 3 }, 1), [3, 1, {}]);
  // Never past the contract's bounds, whatever a homebrew weapon holds.
  assert.deepEqual(read({ capacity: 5000, loaded: [] }, rounds, 500), [999, 99, { AAAAAAAAAAAAAAAA: 999 }]);
}));

test("sf2e: a weapon struck with and fired in area keeps one strike, its usages come after it", () => {
  const strike = (id, label, type = "strike", more = {}) => ({ ...weaponStrike(id, { label }), type, ...more });
  const struck = strike("AAAAAAAAAAAAAAAA", "Gun");
  const actions = [strike("AAAAAAAAAAAAAAAA", "Gun", "area-fire", { altUsages: [struck, { ...strike("AAAAAAAAAAAAAAAA", "Gun", "auto-fire") }] }),
    strike("BBBBBBBBBBBBBBBB", "Rifle", "strike", { altUsages: [strike("BBBBBBBBBBBBBBBB", "Rifle", "auto-fire")] })];
  const { sheet } = starfinderConvert({ level: 1, system: { actions } });
  assert.deepEqual(sheet.strikes.map(byExt), ["AAAAAAAAAAAAAAAA", "BBBBBBBBBBBBBBBB"]);
});
