/**
 * The full sheet of a dnd5e character, editions 2014 and 2024: the prepared actor to the sections of the API contract. Foundry
 * has already applied items, active effects and conditions to the numbers, so they are read and never worked out again. What
 * the site's page sums by itself (a save, a skill, a tool) is sent as the difference between Foundry's total and that sum, so
 * the page prints Foundry's number.
 *
 * Written against dnd5e 6.1.2. An older release keeps some values elsewhere: the second path of a `??` is that older place.
 *
 * Warnings raised here (`CODE`, or `CODE:ref`). The ref is the id of the item it is about, or a path that starts with a section's name.
 *
 * | Code                | Ref          | When                                                                                          |
 * |---------------------|--------------|-----------------------------------------------------------------------------------------------|
 * | `TEXT_TRUNCATED`    | item or path | a name, a line or a description was over the site's length and was cut                        |
 * | `VALUE_CLAMPED`     | item or path | a number was out of the site's bounds and was brought to the bound                            |
 * | `LIST_CUT`          | path         | a list was over the site's count: its last entries are not sent                               |
 * | `CODE_UNKNOWN`      | item or path | a value has no code on the site and was left out (an alignment typed freely, a die, a school) |
 * | `BASTION_DROPPED`   | none         | the character has bastion facilities, which the site's sheet does not hold                    |
 * | `ITEM_KIND_DROPPED` | item type    | items of a type the site's sheet has no place for                                             |
 */
import { rulesEdition } from "../converter.js";
import { code, extOf, itemsOf, line, list, number, setOrArray, showsCodes, whole } from "./shared.js";
import { ALIGNMENT_NAMES, fill, labelsFor, plural } from "./dnd5e-labels.js";

export const system = "dnd5e";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
/** The ability the site's page adds to each skill, whatever the character uses in Foundry. */
const SKILL_ABILITY = { acr: "dex", ani: "wis", arc: "int", ath: "str", dec: "cha", his: "int", ins: "wis", itm: "cha", inv: "int", med: "wis",
  nat: "int", prc: "wis", prf: "cha", per: "cha", rel: "int", slt: "dex", ste: "dex", sur: "wis" };
const PASSIVES = ["prc", "ins", "inv"];
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const HIT_DICE = [6, 8, 10, 12];
const SENSES = ["darkvision", "blindsight", "tremorsense", "truesight"];
const PHYSICAL = ["bludgeoning", "piercing", "slashing"];
const DAMAGE_TYPES = [...PHYSICAL, "acid", "cold", "fire", "force", "lightning", "necrotic", "poison", "psychic", "radiant", "thunder", "falling"];
const CONDITIONS = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned",
  "prone", "restrained", "stunned", "unconscious"];
/** The languages the site has a label for; any other goes to the free text with the world's label. */
const LANGUAGES = ["common", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "orc", "draconic", "abyssal", "celestial", "infernal",
  "primordial", "sylvan", "undercommon", "deep", "sign", "aarakocra", "cant", "druidic", "gith", "gnoll", "aquan", "auran", "ignan", "terran"];
const MASTERIES = ["cleave", "graze", "nick", "push", "sap", "slow", "topple", "vex"];
const SCHOOLS = ["abj", "con", "div", "enc", "evo", "ill", "nec", "trs"];
const COINS = ["pp", "gp", "ep", "sp", "cp"];
const RECOVERIES = ["sr", "lr", "day", "dawn"];
const COMPONENTS = { vocal: "v", somatic: "s", material: "m" };
/** `backpack` is the older name of a container. */
const CONTAINERS = ["container", "backpack"];
const CARRIED = ["weapon", "equipment", "consumable", "tool", "loot"];
/** Read elsewhere: they feed the identity, the classes, the features and the spells. */
const NOT_CARRIED = ["class", "subclass", "race", "background", "feat", "spell"];
const FEATURE_SOURCES = { __proto__: null, class: "class", subclass: "subclass", race: "species", background: "background", feat: "feat" };
const LOOSE = "loose";

// Values and text

const signed = (value) => (value < 0 ? String(value) : `+${value}`);
const isBlank = (value) => typeof value !== "string" || value.replace(/<[^>]*>|&nbsp;/g, "").trim() === "";
const has = (value, key) => (typeof value?.has === "function" ? value.has(key) : setOrArray(value).includes(key));

/** A finite number from a number or a numeric string, else null. */
function numeric(value) {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

/** A world's configuration entry as its label: a string, or an object holding one. */
function worldLabel(group, key) {
  if (showsCodes()) return String(key);
  const entry = globalThis.CONFIG?.DND5E?.[group]?.[key];
  const found = typeof entry === "string" ? entry : entry?.label ?? entry?.name;
  return typeof found === "string" && found ? found : String(key);
}

/** The name the world gives a weapon, a tool or a language, which can be the name of a compendium's item. */
function traitLabel(trait, key) {
  if (showsCodes()) return String(key);
  try {
    const found = globalThis.dnd5e?.documents?.Trait?.keyLabel?.(key, { trait });
    if (typeof found === "string" && found) return found;
  } catch { /* an unknown key is printed as it is */ }
  return String(key);
}

function setting(key) {
  try { return globalThis.game?.settings?.get("dnd5e", key); } catch { return undefined; } // an unregistered setting throws
}

/** What every section needs: the actor's parts, the words of the language, and the trimming that warns. */
function open(actor, ctx) {
  const edition = rulesEdition("dnd5e") ?? "2014";
  const byId = new Map(itemsOf(actor).map((item) => [item.id, item]));
  const sheet = {
    actor, ctx, edition,
    is2024: edition === "2024",
    data: actor?.system ?? {},
    words: labelsFor(ctx.locale),
    num: (value) => number(value, ctx.locale),
    item: (id) => byId.get(id) ?? null,
    /** A whole number within the site's bounds, `VALUE_CLAMPED` when it had to move. */
    clamp(value, min, max, path, fallback = 0) {
      const read = numeric(value);
      if (read === null) return fallback;
      const kept = whole(read, min, max, fallback);
      if (kept !== Math.trunc(read) + 0) ctx.warn("VALUE_CLAMPED", path);
      return kept;
    },
    /** One line within the site's length. */
    cut(value, max, ref) {
      const full = line(value, Number.MAX_SAFE_INTEGER);
      if (full.length <= max) return full;
      ctx.warn("TEXT_TRUNCATED", ref);
      return line(full, max);
    },
    /** Words on one line, without the blanks and the repeats. */
    join: (parts) => [...new Set(parts.map((part) => line(part, 1000)).filter(Boolean))].join(", "),
  };
  return sheet;
}

/** Dice as the language writes them: German prints « W » for a die. The `damage` field keeps `d`, the only one the page rolls. */
const dice = (formula, sheet) => (sheet.ctx.locale === "de" ? String(formula).replace(/(\d*)d(\d+)/g, "$1W$2") : String(formula));
const tight = (formula) => String(formula ?? "").replace(/\s+/g, "").replace(/\+-/g, "-");
/** A formula without what Foundry does to the dice (« 2d6min3 », « 1d8x8 »): the site's page rolls plain dice only. */
const plainDice = (formula) => formula.replace(/(d\d+)[a-z][\w<>=]*/gi, "$1");

// Units: lengths in metres and weights in kilograms, with the published French SRD's convention (5 ft = 1.5 m, 1 lb = 0.5 kg).

const METRES = { ft: 0.3, m: 1, mi: 1500, km: 1000 };
const KILOGRAMS = { lb: 0.5, tn: 1000, kg: 1, Mg: 1000 };

/** Metres, two decimals at most; an unknown unit is read as feet, the system's default. */
function metres(value, units) {
  const read = numeric(value);
  return read === null ? null : Math.round(read * (METRES[units] ?? METRES.ft) * 100) / 100;
}

/** Speeds and senses go by half metres; a world in metres already typed the number it wants. */
function halfMetres(value, units) {
  const read = metres(value, units);
  return read === null || units === "m" ? read : Math.round(read * 2) / 2;
}

/** « 18 m », « 24/96 m », or kilometres from a thousand metres up. */
function lengthText(sheet, values, units) {
  const read = values.map((value) => metres(value, units)).filter((value) => value !== null && value > 0);
  if (!read.length) return "";
  const far = read.every((value) => value >= 1000);
  return `${read.map((value) => sheet.num(far ? value / 1000 : value)).join("/")} ${far ? "km" : "m"}`;
}

// Identity

function identitySection(sheet) {
  const { data, ctx, actor } = sheet;
  const details = data.details ?? {};
  // A character without a species item may hold its name as a text.
  const named = (type, value) => itemsOf(actor, type)[0]?.name ?? value?.name ?? (sheet.item(value) ? "" : value);
  const identity = {
    alignment: alignmentCode(details.alignment, ctx),
    size: code(data.traits?.size, SIZES, "med"),
    xp: sheet.clamp(details.xp?.value, 0, 9_999_999, "identity.xp"),
    milestone: setting("levelingMode") === "noxp",
    origin: sheet.cut(named("race", details.race), 120, "identity.origin"),
    background: sheet.cut(named("background", details.background), 120, "identity.background"),
    // The site shows it on the character's page, to everyone who can read the campaign: never the private one.
    biography: ctx.text(details.biography?.public ?? "", { max: 8000, ref: "identity.biography" }),
  };
  for (const key of ["faith", "gender", "age", "height", "weight", "eyes", "skin", "hair"]) identity[key] = sheet.cut(details[key], 120, `identity.${key}`);
  if (sheet.is2024) {
    const origins = itemsOf(actor, "feat").filter((item) => item.system?.type?.subtype === "origin").map((item) => item.name);
    identity.originFeat = sheet.cut(sheet.join(origins), 120, "identity.originFeat");
  }
  return identity;
}

/** The alignment is free text in Foundry: it is matched by name, in the world's language and in the site's. */
function alignmentCode(value, ctx) {
  const typed = line(value, 200).toLowerCase();
  // The world's names are in each GM's language: the fingerprint keeps what was typed.
  if (!typed || showsCodes()) return typed || null;
  for (const [key, names] of Object.entries(ALIGNMENT_NAMES)) {
    if (names.includes(typed) || line(globalThis.CONFIG?.DND5E?.alignments?.[key], 200).toLowerCase() === typed) return key;
  }
  ctx.warn("CODE_UNKNOWN", "identity.alignment");
  return null;
}

// Classes

const hitDieOf = (item) => numeric(String(item.system?.hd?.denomination ?? item.system?.hitDice ?? "").replace(/^d/i, ""));
const identifierOf = (item) => item?.system?.identifier || item?.identifier || "";
const isCasting = (item) => !["none", "", null, undefined].includes(item?.system?.spellcasting?.progression);

function classSection(sheet) {
  const { actor, data, ctx } = sheet;
  const subclasses = itemsOf(actor, "subclass");
  // Foundry lets a class stay at level 0: the character does not have it yet, and the page adds the levels up.
  return list(itemsOf(actor, "class").filter((item) => numeric(item.system?.levels) !== 0), 10, "classes", ctx).map((item) => {
    const subclass = subclasses.find((entry) => entry.system?.classIdentifier && entry.system.classIdentifier === identifierOf(item)) ?? null;
    // A third caster casts through its subclass.
    const caster = [item, subclass].find(isCasting);
    const ability = caster ? code(caster.system.spellcasting.ability || data.attributes?.spellcasting, ABILITIES, null) : null;
    const die = hitDieOf(item);
    if (die !== null && !HIT_DICE.includes(die)) ctx.warn("CODE_UNKNOWN", "classes.hitDie");
    const entry = {
      ext: extOf(item.id),
      name: sheet.cut(item.name, 80, item.id),
      subclass: sheet.cut(subclass?.name, 80, subclass?.id),
      level: sheet.clamp(item.system?.levels, 1, 20, "classes.level", 1),
      hitDie: code(die, HIT_DICE, null),
      original: data.details?.originalClass === item.id,
      castingAbility: ability,
      scales: scalesOf(sheet, [item, subclass]),
    };
    if (ability) {
      const numbers = data.abilities?.[ability] ?? {};
      entry.spellDc = sheet.clamp(numbers.dc, 0, 60, "classes.spellDc", null);
      entry.spellAttack = sheet.clamp(numbers.attack?.value ?? numbers.attack, -20, 40, "classes.spellAttack", null);
      const most = sheet.clamp(caster.system.spellcasting.preparation?.max, 0, 200, "classes.preparedMax");
      if (most > 0) entry.preparedMax = most;
    }
    return entry;
  });
}

/** What grows with the class (Sneak Attack dice, Rage damage), then with its subclass. */
function scalesOf(sheet, sources) {
  const scales = [];
  for (const source of sources.filter(Boolean)) {
    const advancements = new Map(setOrArray(source.advancement?.byType?.ScaleValue).map((entry) => [entry?.identifier, entry]));
    for (const [key, value] of Object.entries(sheet.data.scale?.[identifierOf(source)] ?? {})) {
      const advancement = advancements.get(key);
      const { type, distance: measure } = advancement?.configuration ?? {};
      const distance = type === "distance" ? lengthText(sheet, [value?.value], measure?.units) : "";
      const shown = distance || dice(value?.display ?? (typeof value === "object" ? "" : value), sheet);
      if (line(shown, 40)) scales.push({ name: sheet.cut(advancement?.name || advancement?.title || key, 120, "classes.scales"), value: sheet.cut(shown, 40, "classes.scales") });
    }
  }
  return list(scales, 8, "classes.scales", sheet.ctx);
}

// Abilities, skills and tools

/** The site's page works out the modifiers from the scores, and the proficiency bonus from the sum of the levels sent. */
function pageNumbers(abilities, classes) {
  const level = Math.max(1, classes.reduce((sum, entry) => sum + entry.level, 0));
  return { prof: 2 + Math.floor((level - 1) / 4), mod: (ability) => Math.floor((abilities[ability].score - 10) / 2) };
}

function abilitySection(sheet) {
  return Object.fromEntries(ABILITIES.map((key) => {
    const ability = sheet.data.abilities?.[key] ?? {};
    const level = numeric(ability.save?.prof?.multiplier ?? ability.proficient) ?? 0;
    return [key, { score: sheet.clamp(ability.value, 1, 30, `abilities.${key}.score`, 10), save: level >= 1 ? 1 : 0 }];
  }));
}

/** What the page's sum lacks to reach Foundry's total; 0 when Foundry has no total. */
function gap(sheet, total, sum, path) {
  const read = numeric(total);
  return read === null ? 0 : sheet.clamp(read - sum, -20, 20, path);
}

function addSaveBonuses(sheet, abilities, page) {
  for (const key of ABILITIES) {
    const save = sheet.data.abilities?.[key]?.save;
    const bonus = gap(sheet, save?.value ?? save, page.mod(key) + (abilities[key].save ? page.prof : 0), `abilities.${key}.saveBonus`);
    if (bonus) abilities[key].saveBonus = bonus;
  }
}

/** 0, 0.5, 1 or 2: the site knows no other level. */
const proficiency = (value) => [2, 1, 0.5].find((level) => (numeric(value) ?? 0) >= level) ?? 0;

function skillSections(sheet, page) {
  const [skills, skillBonus, passives] = [{}, {}, {}];
  for (const [key, ability] of Object.entries(SKILL_ABILITY)) {
    const skill = sheet.data.skills?.[key];
    if (!skill) continue;
    const level = proficiency(skill.value);
    if (level) skills[key] = level;
    const bonus = gap(sheet, skill.total, page.mod(ability) + Math.floor(page.prof * level), `skillBonus.${key}`);
    if (bonus) skillBonus[key] = bonus;
    // The page prints 10 + the skill by itself: a value is typed only for what moves the passive score alone.
    const [total, passive] = [numeric(skill.total), numeric(skill.passive)];
    if (PASSIVES.includes(key) && total !== null && passive !== null && passive !== 10 + total) passives[key] = sheet.clamp(passive, 0, 99, `passives.${key}`);
  }
  return { skills, skillBonus, passives };
}

/** The page adds no ability to a tool, only its share of the proficiency bonus: the modifier is inside the bonus sent. */
function toolEntries(sheet, page) {
  const owned = itemsOf(sheet.actor, "tool").filter((item) => !isUnidentified(item));
  const known = Object.entries(sheet.data.tools ?? {}).filter(([key, tool]) => proficiency(tool?.value) > 0 && extOf(`tool:${key}`));
  return list(known, 20, "proficiencies.tools", sheet.ctx).map(([key, tool]) => {
    const level = proficiency(tool.value);
    const item = owned.find((entry) => entry.system?.type?.baseItem === key);
    const entry = { ext: `tool:${key}`, name: sheet.cut(item?.name ?? traitLabel("tool", key), 120, "proficiencies.tools"), prof: level };
    const bonus = gap(sheet, tool.total, Math.floor(page.prof * level), `proficiencies.tools.${key}.bonus`);
    if (bonus) entry.bonus = bonus;
    return entry;
  });
}

// Combat numbers, defences and proficiencies

function combatSection(sheet) {
  const { data, words, ctx } = sheet;
  const { ac, init, ...attributes } = data.attributes ?? {};
  const [movement, sight] = [attributes.movement ?? {}, attributes.senses ?? {}];
  const speeds = movement.speeds ?? movement;
  const others = Object.entries(words.speeds).map(([key, label]) => {
    const value = halfMetres(speeds[key], movement.units);
    return value ? `${label} ${sheet.num(value)} m${key === "fly" && movement.hover ? ` (${words.hover})` : ""}` : "";
  });
  const [senses, notes] = [{}, []];
  for (const key of SENSES) {
    const value = halfMetres((sight.ranges ?? sight)[key], sight.units);
    if (!value) continue;
    // The site holds whole metres for a sense: 4.5 m (15 ft) is written out rather than rounded to a wrong range.
    if (Number.isInteger(value)) senses[key] = sheet.clamp(value, 0, 9999, `combat.senses.${key}`);
    else notes.push(`${words.senses[key]} ${sheet.num(value)} m`);
  }
  const walk = halfMetres(speeds.walk, movement.units) ?? 0;
  const speed = Math.min(Math.max(walk, 0), 999);
  if (speed !== walk) ctx.warn("VALUE_CLAMPED", "combat.speed");
  return {
    ac: sheet.clamp(ac?.value, 0, 60, "combat.ac", 10),
    hpMax: hpMaxOf(sheet),
    initiative: sheet.clamp(init?.total, -20, 20, "combat.initiative", null),
    speed,
    units: "m",
    otherSpeeds: sheet.cut(sheet.join(others), 300, "combat.otherSpeeds"),
    senses,
    sensesNote: sheet.cut(sheet.join([...notes, sight.special]), 200, "combat.sensesNote"),
    resist: damageBag(sheet, data.traits?.dr, "combat.resist", modifications(sheet)),
    immune: damageBag(sheet, data.traits?.di, "combat.immune"),
    vulnerable: damageBag(sheet, data.traits?.dv, "combat.vulnerable"),
    conditionImmune: traitBag(sheet, data.traits?.ci, [...CONDITIONS, "exhaustion"], 300, "combat.conditionImmune", (key) => worldLabel("conditionTypes", key)),
  };
}

function hpMaxOf(sheet) {
  const hp = sheet.data.attributes?.hp ?? {};
  return sheet.clamp(hp.effectiveMax ?? (numeric(hp.max) ?? 0) + (numeric(hp.tempmax) ?? 0), 0, 2000, "combat.hpMax");
}

/** A dnd5e trait as the codes the site knows and one line for the rest. */
function traitBag(sheet, trait, allowed, max, path, label, extra = []) {
  const chosen = setOrArray(trait?.value);
  // The system separates the entries typed by hand with semicolons.
  const typed = line(trait?.custom, 5000).split(";");
  return {
    value: [...new Set(chosen.filter((key) => allowed.includes(key)))],
    custom: sheet.cut(sheet.join([...chosen.filter((key) => !allowed.includes(key)).map(label), ...typed, ...extra]), max, path),
  };
}

function damageLabel(sheet, key) {
  if (key === "ALL") return sheet.words.allDamage;
  return sheet.words.damage[key] ?? worldLabel("damageTypes", key);
}

function damageBag(sheet, trait, path, extra = []) {
  const bypasses = setOrArray(trait?.bypasses).map((key) => sheet.words.bypasses[key] ?? worldLabel("itemProperties", key));
  // The exception says nothing without a physical damage to except from.
  const except = bypasses.length && setOrArray(trait?.value).some((key) => PHYSICAL.includes(key)) ? [fill(sheet.words.bypass, { list: sheet.join(bypasses) })] : [];
  return traitBag(sheet, trait, DAMAGE_TYPES, 300, path, (key) => damageLabel(sheet, key), [...except, ...extra]);
}

/** « -3 tranchant »: damage taken with a flat change, which the site has no list for. */
function modifications(sheet) {
  return Object.entries(sheet.data.traits?.dm?.amount ?? {})
    .filter(([, amount]) => tight(amount) && tight(amount) !== "0")
    .map(([key, amount]) => `${/^[+-]/.test(tight(amount)) ? "" : "+"}${dice(tight(amount), sheet)} ${damageLabel(sheet, key)}`);
}

const weaponLabel = (sheet, key) => sheet.words.weapons[key] ?? traitLabel("weapon", key);

function proficiencySection(sheet, page) {
  const traits = sheet.data.traits ?? {};
  const telepathy = traits.languages?.communication?.telepathy;
  const reach = lengthText(sheet, [telepathy?.value], telepathy?.units);
  const section = {
    armor: traitBag(sheet, traits.armorProf, ["lgt", "med", "hvy", "shl"], 200, "proficiencies.armor", (key) => traitLabel("armor", key)),
    weapons: traitBag(sheet, traits.weaponProf, ["sim", "mar"], 200, "proficiencies.weapons", (key) => weaponLabel(sheet, key)),
    languages: traitBag(sheet, traits.languages, LANGUAGES, 200, "proficiencies.languages", (key) => traitLabel("languages", key),
      reach ? [`${sheet.words.telepathy} ${reach}`] : []),
    tools: toolEntries(sheet, page),
  };
  if (sheet.is2024) {
    // `mastery.bonus` holds mastery properties a feature lets the character swap in, not weapons.
    const names = setOrArray(traits.weaponProf?.mastery?.value).map((key) => sheet.cut(weaponLabel(sheet, key), 60, "proficiencies.masteries"));
    section.masteries = list(names.filter(Boolean), 20, "proficiencies.masteries", sheet.ctx);
  }
  return section;
}

/** Every weapon of the 2024 rules has a mastery property; only a character trained in that weapon's mastery uses it. */
const hasMastery = (sheet, item) => item.type === "weapon" && MASTERIES.includes(item.system?.mastery)
  && has(sheet.data.traits?.weaponProf?.mastery?.value, item.system.type?.baseItem);

// Activities

const isUnidentified = (item) => item?.system?.identified === false;
const activityId = (activity) => activity?.id ?? activity?._id;

/** The activities a player sees. A homebrew item may have none, and an older release has no `isHidden`. */
function activitiesOf(item) {
  const activities = item?.system?.activities;
  const all = activities instanceof Map ? [...activities.values()] : setOrArray(activities);
  return all.filter((activity) => activity && activity.isHidden !== true);
}

/** The damage of an activity, part by part: `{ formula, types }`, with the bonuses and the scaling Foundry put in the formula. */
function damageOf(activity, item) {
  const base = activity.type === "attack" && activity.damage?.includeBase !== false ? item?.system?.damage?.base : null;
  // Foundry names the type of a part that has exactly one; the types of a part that offers a choice are found back in the activity.
  const choices = [base, ...setOrArray(activity.damage?.parts), activity.healing].map((part) => setOrArray(part?.types)).filter((types) => types.length > 1);
  return setOrArray(activity.labels?.damage ?? activity.labels?.damages)
    .map((part) => ({ formula: tight(part?.formula), types: part?.damageType ? [part.damageType] : choices.shift() ?? [] }))
    .filter((part) => part.formula && part.formula !== "0");
}

const typesText = (sheet, types) => sheet.join(types.map((key) => damageLabel(sheet, key)));
const damageText = (sheet, part) => [dice(part.formula, sheet), typesText(sheet, part.types)].filter(Boolean).join(" ");

/** « +5 », or « +5 + 1d4 » under a spell such as Bless: the number, and the dice that do not fit in one. */
function attackRoll(activity) {
  let bonus = 0;
  const rest = [];
  for (const term of tight(activity.labels?.toHit).match(/[+-]?[^+-]+/g) ?? []) {
    if (/^[+-]?\d+$/.test(term)) bonus += Number(term);
    else rest.push(/^[+-]/.test(term) ? term : `+${term}`);
  }
  return { bonus, extra: rest.join("") };
}

/** The first ability of the save: a Set, or the single string of an older release. */
function saveAbilityOf(activity) {
  const ability = activity.save?.ability;
  return (typeof ability === "string" ? [ability] : setOrArray(ability)).find((key) => ABILITIES.includes(key)) ?? null;
}

// Attacks

/** A weapon's reach, its ranges and its properties. */
function weaponNote(sheet, item) {
  const { range, properties, attackType, type } = item.system ?? {};
  const { words } = sheet;
  const ranges = lengthText(sheet, [range?.value, range?.long], range?.units);
  // The type codes of the ranged weapons end with an R (`simpleR`, `martialR`).
  const ranged = attackType ? attackType === "ranged" : /R$/.test(type?.value ?? "");
  const where = ranged ? [ranges] : [words.melee, has(properties, "thr") && ranges ? fill(words.thrown, { range: ranges }) : ""];
  return [...where, ...Object.entries(words.properties).filter(([key]) => has(properties, key)).map(([, label]) => label)];
}

/** The two-handed damage of a versatile weapon: the same roll with the larger die. */
function versatileFormula(item, formula) {
  const { base, versatile } = item.system?.damage ?? {};
  if (!has(item.system?.properties, "ver") || !base?.denomination) return null;
  const steps = [4, 6, 8, 10, 12, 20, 100];
  const larger = versatile?.denomination || steps[steps.indexOf(base.denomination) + 1];
  const oneHanded = `${base.number ?? 1}d${base.denomination}`;
  // A weapon whose die something else replaced keeps its one line rather than gets a wrong second one.
  if (!larger || !formula.startsWith(oneHanded)) return null;
  return `${versatile?.number || base.number || 1}d${larger}${formula.slice(oneHanded.length)}`;
}

/** The ids of the favourite items, in the order of the character sheet. A favourite activity counts for its item. */
function favouritesOf(sheet) {
  const entries = setOrArray(sheet.data.favorites).sort((a, b) => (numeric(a?.sort) ?? 0) - (numeric(b?.sort) ?? 0));
  return [...new Set(entries.map((entry) => /(?:^|\.)Item\.([A-Za-z0-9]+)/.exec(entry?.id ?? "")?.[1]).filter(Boolean))];
}

/**
 * Foundry has no list of attacks. A line is an attack, or a save, that deals damage: those of the weapons in hand, of the spells
 * ready to cast and of every favourite. The favourites come first, in their order, then the weapons, then the spells by level.
 */
function attackSection(sheet, spells) {
  const favourites = favouritesOf(sheet);
  const prep = new Map(spells.map((entry) => [entry.ext, entry.prep]));
  const chosen = itemsOf(sheet.actor, ...CARRIED, "feat", "spell").filter((item) => {
    const favourite = favourites.includes(item.id);
    if (item.type === "spell") return prep.has(item.id) && (favourite || prep.get(item.id) !== "no");
    return favourite || (item.type === "weapon" && item.system?.equipped === true);
  });
  const rank = (item) => {
    const place = favourites.indexOf(item.id);
    if (place >= 0) return place;
    return favourites.length + (item.type === "spell" ? 1 + (numeric(item.system?.level) ?? 0) : 0);
  };
  return list(chosen.sort((a, b) => rank(a) - rank(b)).flatMap((item) => attackLines(sheet, item)), 40, "attacks", sheet.ctx);
}

/** « Any » is the range of a later roll of a spell (a smite's burn, a cloud's next turn): the spell's own range says more. */
const attackRange = (activity, item) => (activity.range?.units && activity.range.units !== "any" ? activity.range : item.system?.range);

function attackLines(sheet, item) {
  const { words } = sheet;
  const hidden = isUnidentified(item);
  // Of an unidentified item, only the attack anyone can make with it: its other powers are the GM's to reveal.
  const rolled = activitiesOf(item).filter((activity) => ["attack", "save"].includes(activity.type) && damageOf(activity, item).length);
  const usable = hidden ? rolled.filter((activity) => activity.type === "attack").slice(0, 1) : rolled;
  return usable.flatMap((activity) => {
    const ext = extOf(`${item.id}.${activityId(activity)}`);
    const [first, ...others] = damageOf(activity, item);
    const owner = itemName(sheet, item);
    const name = usable.length > 1 && line(activity.name, 120) ? sheet.cut(`${owner} (${line(activity.name, 120)})`, 120, item.id) : owner;
    const entry = { ext, name, kind: activity.type };
    const note = item.type === "weapon" ? weaponNote(sheet, item) : [rangeText(sheet, attackRange(activity, item))];
    if (activity.type === "attack") {
      const roll = attackRoll(activity);
      entry.bonus = sheet.clamp(roll.bonus, -20, 40, item.id);
      if (roll.extra) note.push(fill(words.attackDice, { f: dice(roll.extra, sheet) }));
    } else {
      entry.saveAbility = saveAbilityOf(activity);
      entry.dc = sheet.clamp(activity.save?.dc?.value, 0, 60, item.id, null);
      if (activity.damage?.onSave === "half") note.push(words.halfOnSave);
    }
    entry.damageType = sheet.cut(typesText(sheet, first.types), 120, item.id);
    if (!hidden) note.push(...others.map((part) => `+ ${damageText(sheet, part)}`));
    if (sheet.is2024 && hasMastery(sheet, item)) entry.mastery = item.system.mastery;

    const withDamage = (formula, more) => {
      const damage = plainDice(formula);
      // A formula cut to its field would roll something else: too long, it is only printed, as is one that does more than add dice up.
      const printed = damage !== formula || damage.length > 60 ? [dice(formula, sheet)] : [];
      return { ...entry, ...more, ...(damage.length <= 60 ? { damage } : {}), note: sheet.cut(sheet.join([...printed, ...note]), 300, item.id) };
    };
    const larger = activity.type === "attack" && item.type === "weapon" ? versatileFormula(item, first.formula) : null;
    const oneHanded = withDamage(first.formula, {});
    return larger ? [oneHanded, withDamage(larger, { ext: extOf(`${ext}.v`), name: sheet.cut(fill(words.twoHanded, { name }), 120, item.id) })] : [oneHanded];
  });
}

// Features and limited uses

/** The item that granted this one, or null. */
function grantorOf(sheet, item) {
  const origin = item.flags?.dnd5e?.advancementOrigin ?? item.flags?.dnd5e?.advancementRoot;
  return typeof origin === "string" ? sheet.item(origin.split(".")[0]) : null;
}

/** Where a feature comes from, and the item that gave it. A feat stays a feat, whichever class level or background gave it. */
function featureSource(sheet, item) {
  const kind = item.system?.type?.value;
  if (kind === "feat") return { source: "feat", owner: null };
  let owner = grantorOf(sheet, item);
  // A choice inside a feature (a manoeuvre, a lineage) belongs to what gave the feature. Bounded: a loop in the data must not hang.
  for (let depth = 0; depth < 5 && owner?.type === "feat" && owner.system?.type?.value !== "feat"; depth += 1) owner = grantorOf(sheet, owner);
  return { source: FEATURE_SOURCES[owner?.type] ?? FEATURE_SOURCES[kind] ?? "other", owner };
}

function classByIdentifier(sheet, classes, identifier) {
  const item = identifier ? itemsOf(sheet.actor, "class").find((entry) => identifierOf(entry) === identifier) : null;
  return item ? classes.find((entry) => entry.ext === item.id)?.ext ?? null : null;
}

/** The class entry behind a class or a subclass item. */
function classExtOf(sheet, classes, owner) {
  if (owner?.type === "class") return classes.find((entry) => entry.ext === owner.id)?.ext ?? null;
  return owner?.type === "subclass" ? classByIdentifier(sheet, classes, owner.system?.classIdentifier) : null;
}

function featureSection(sheet, classes) {
  const features = itemsOf(sheet.actor, "feat").map((item) => {
    const { source, owner } = featureSource(sheet, item);
    const entry = { ext: extOf(item.id), name: sheet.cut(item.name, 120, item.id), source, text: sheet.ctx.text(item.system?.description?.value ?? "", { max: 8000, ref: item.id }) };
    const classExt = classExtOf(sheet, classes, owner);
    if (classExt) entry.classExt = classExt;
    const uses = usesOf(sheet, item.system?.uses, item.id);
    if (uses) entry.uses = uses;
    return entry;
  });
  return list([...resourceFeatures(sheet), ...features, ...spellUses(sheet)], 150, "features", sheet.ctx);
}

/** The spells with casts of their own (once per long rest without a slot). The page counts uses on features: each is one, under the spell's name. */
const countedSpells = (sheet) => itemsOf(sheet.actor, "spell").filter((item) => !castingOf(sheet, item) && (numeric(item.system?.uses?.max) ?? 0) >= 1)
  .map((item) => [`spell:${item.id}`, item]);

function spellUses(sheet) {
  return countedSpells(sheet).map(([ext, item]) => {
    const source = featureSource(sheet, item).source;
    return { ext, name: sheet.cut(item.name, 120, item.id), source, text: "", uses: usesOf(sheet, item.system.uses, item.id) };
  });
}

/** The three free counters of the character sheet that are in use. */
const resourcesOf = (sheet) => ["primary", "secondary", "tertiary"].map((key) => [`resource:${key}`, sheet.data.resources?.[key]])
  .filter(([, resource]) => line(resource?.label, 120) && (numeric(resource?.max) ?? 0) >= 1);

/** They have no item in Foundry: the site shows them as features with uses. */
function resourceFeatures(sheet) {
  return resourcesOf(sheet).map(([ext, resource]) => ({
    ext, name: sheet.cut(resource.label, 120, "features.resources"), source: "other", text: "",
    uses: { max: sheet.clamp(resource.max, 1, 999, "features.resources"), recovery: resource.sr ? "sr" : resource.lr ? "lr" : "none", note: "" },
  }));
}

/** A recovery formula with the character's numbers in it: « @prof » is « 3 ». Empty when one of them is unknown. */
function recovered(sheet, formula, ref) {
  const text = tight(formula);
  if (!text.includes("@")) return text;
  try {
    const data = sheet.item(ref)?.getRollData?.() ?? sheet.actor?.getRollData?.() ?? {};
    // The proficiency and the scale values are objects that write themselves as a formula; a plain object is no value.
    // Read with its spaces: « @prof - 1 » is a subtraction, « @prof-1 » a name.
    const filled = tight(String(formula).replace(/@([\w.-]+)/g, (reference, path) => {
      const value = String(path.split(".").reduce((found, key) => found?.[key], data) ?? reference);
      return value.startsWith("[object") ? reference : value;
    }));
    if (filled.includes("@")) return "";
    if (/d\d/i.test(filled) || /^\d+$/.test(filled)) return filled.replace(/\((\d+)\)d/gi, "$1d");
    const total = globalThis.dnd5e?.utils?.simplifyBonus?.(filled, {});
    return Number.isFinite(total) ? String(Math.max(0, Math.trunc(total))) : "";
  } catch { return ""; }
}

/** `{ max, recovery, partial, note }`, or null for no limited use. The note says what the recovery code alone does not. */

function usesOf(sheet, uses, ref) {
  const { words, ctx } = sheet;
  if ((numeric(uses?.max) ?? 0) < 1) return null;
  // A period still written « @scale… » is one the class does not have at this level.
  const recoveries = setOrArray(uses.recovery).filter((entry) => entry?.period && !String(entry.period).startsWith("@"));
  const full = (period) => recoveries.some((entry) => entry.period === period && (entry.type ?? "recoverAll") === "recoverAll");
  // A short rest that gives everything back is the one to print: a long rest does as well.
  const result = { max: sheet.clamp(uses.max, 1, 999, ref), recovery: RECOVERIES.find(full) ?? "none" };
  const notes = recoveries.map(({ period, type, formula }) => {
    const when = words.when[period] ?? worldLabel("limitedUsePeriods", period);
    const amount = recovered(sheet, formula, ref);
    const count = /^\d+$/.test(amount) ? Number(amount) : null;
    if (period === "recharge") return fill(words.recharge, { f: count !== null && count < 6 ? `${count}-6` : "6" });
    if (type === "loseAll") return fill(words.loseAll, { when });
    if (type !== "formula") return RECOVERIES.includes(period) ? "" : fill(words.regainAll, { when });
    if (!amount || count === 0) return "";
    if (period === "sr" && result.recovery === "lr" && count !== null) {
      result.partial = whole(count, 1, 999);
      return fill(plural(words.partial, count, ctx.locale), { max: result.max, n: count });
    }
    return fill(plural(words.regain, count ?? 2, ctx.locale), { f: dice(amount, sheet), when });
  });
  result.note = sheet.cut(sheet.join(notes), 300, ref);
  return result;
}

// Spells

/** Before 5.1 the state of a spell was `preparation { mode, prepared }`, and a pact spell was always ready. */
function prepOf(data, cast) {
  if (cast || ["innate", "atwill"].includes(data.method ?? data.preparation?.mode)) return "always";
  if ((numeric(data.level) ?? 0) === 0) return "prepared";
  if (data.prepared === undefined) {
    const { mode, prepared } = data.preparation ?? {};
    return mode === "always" ? "always" : mode === "pact" || prepared ? "prepared" : "no";
  }
  return Number(data.prepared) >= 2 ? "always" : Number(data.prepared) === 1 ? "prepared" : "no";
}

/** The Cast activity a spell was copied for, with its item: `flags.dnd5e.cachedFor` is « .Item.<id>.Activity.<id> ». Null for a spell of one's own. */
function castingOf(sheet, item) {
  const path = item.flags?.dnd5e?.cachedFor;
  if (typeof path !== "string") return null;
  const [, itemId, castId] = /Item\.([A-Za-z0-9]+)\.Activity\.([A-Za-z0-9]+)/.exec(path) ?? [];
  const owner = sheet.item(itemId);
  return { owner, activity: activitiesOf(owner).find((activity) => activityId(activity) === castId) ?? null };
}

/**
 * Is this copy of a spell a line of the sheet? One given by a feature is (the innate spell of a species or a feat), and one cast from
 * equipment is when Foundry's own spellbook shows it. A scroll or any other consumable stays an item, and an unidentified item keeps its secret.
 */
function isCastListed({ owner, activity }) {
  if (!owner || !activity || isUnidentified(owner) || owner.type === "consumable") return false;
  return (activity.displayInSpellbook ?? activity.spell?.spellbook) !== false;
}

/** `origin` is null for a spell of the class's own list; `owner` is the item that gave the spell. */
function spellOrigin(sheet, item, cast) {
  if (cast && cast.owner.type !== "feat") return { origin: "item", owner: null };
  const given = cast?.owner ?? grantorOf(sheet, item);
  const { source, owner } = given?.type === "feat" ? featureSource(sheet, given) : { source: FEATURE_SOURCES[given?.type], owner: given };
  // `sourceItem` is « class:cleric », « feat:magic-initiate », « race:gnome-rock »; a domain spell or a feat's says the class of its list, so the giver comes first.
  const stated = FEATURE_SOURCES[line(item.system?.sourceItem, 200).split(":")[0]];
  const origin = ["subclass", "species", "feat", "background"].includes(source) ? source : stated ?? source;
  return { origin: { subclass: "subclass", species: "species", feat: "feat", background: "feat" }[origin] ?? null, owner };
}

function spellSection(sheet, classes) {
  const entries = [];
  for (const item of itemsOf(sheet.actor, "spell")) {
    const cast = castingOf(sheet, item);
    if (cast && !isCastListed(cast)) continue;
    const data = item.system ?? {};
    const { origin, owner } = spellOrigin(sheet, item, cast);
    const entry = {
      ext: extOf(item.id),
      name: sheet.cut(item.name, 120, item.id),
      level: sheet.clamp(data.level, 0, 9, item.id),
      prep: prepOf(data, cast),
      origin,
      time: sheet.cut(timeText(sheet, data.activation), 120, item.id),
      range: sheet.cut(rangeText(sheet, data.range), 120, item.id),
      duration: sheet.cut(durationText(sheet, data.duration), 120, item.id),
      components: Object.entries(COMPONENTS).filter(([key]) => has(data.properties, key)).map(([, letter]) => letter),
      // A spell cast from an item loses its components in Foundry, but keeps the text of the material.
      material: has(data.properties, "material") ? sheet.cut(materialText(sheet, data.materials), 300, item.id) : "",
      concentration: has(data.properties, "concentration"),
      ritual: has(data.properties, "ritual"),
      text: sheet.ctx.text(data.description?.value ?? "", { max: 8000, after: rollsText(sheet, item), ref: item.id }),
    };
    if (SCHOOLS.includes(data.school)) entry.school = data.school;
    else if (data.school) sheet.ctx.warn("CODE_UNKNOWN", item.id);
    const stated = data.sourceItem === undefined ? data.sourceClass : /^class:(.+)$/.exec(data.sourceItem)?.[1];
    const classExt = classByIdentifier(sheet, classes, stated) ?? classExtOf(sheet, classes, owner);
    if (classExt) entry.castingClassExt = classExt;
    entries.push(entry);
  }
  return list(entries, 200, "spells", sheet.ctx);
}

const counted = (sheet, pair, count) => fill(plural(pair, count, sheet.ctx.locale), { n: sheet.num(count) });

function timeText(sheet, activation) {
  const type = activation?.type;
  if (!type || type === "none") return "";
  const pair = sheet.words.times[type] ?? sheet.words.units[type];
  const time = pair ? counted(sheet, pair, numeric(activation.value) ?? 1) : worldLabel("activityActivationTypes", type);
  return [time, line(activation.condition, 1000)].filter(Boolean).join(", ");
}

function rangeText(sheet, range) {
  const units = range?.units;
  if (!units) return "";
  if (Object.hasOwn(METRES, units)) return lengthText(sheet, [range.value], units);
  return (units === "spec" && line(range.special, 1000)) || (sheet.words.ranges[units] ?? worldLabel("distanceUnits", units));
}

function durationText(sheet, duration) {
  const units = duration?.units;
  if (!units) return "";
  if (sheet.words.units[units]) return counted(sheet, sheet.words.units[units], numeric(duration.value) ?? 1);
  return (units === "spec" && line(duration.special, 1000)) || (sheet.words.durations[units] ?? worldLabel("timePeriods", units));
}

/** The material, with its cost and its fate unless its own text gives a price and a fate already (« worth 300+ GP, which the spell consumes »). */
function materialText(sheet, materials) {
  const text = line(materials?.value, 1000);
  const cost = numeric(materials?.cost) ?? 0;
  const extra = [];
  if (cost > 0 && !/\d\s*\+?\s*(?:[gps]p|p[oa]|[gs]m|m[oa])\b/i.test(text)) extra.push(`${sheet.num(cost)} ${sheet.words.coins.gp}`);
  if (materials?.consumed && !/consum|détrui|verbrauch/i.test(text)) extra.push(sheet.words.consumed);
  if (!extra.length) return text;
  return text ? `${text} (${extra.join(", ")})` : extra.join(", ");
}

/** The numbers a player rolls for a spell, one line per activity, to go under its description. */
function rollsText(sheet, item) {
  const { words } = sheet;
  const labelled = (label, value) => `${label}${sheet.ctx.locale === "fr" ? " : " : ": "}${value}`;
  const lines = activitiesOf(item).map((activity) => {
    const parts = [];
    if (activity.type === "attack") {
      const roll = attackRoll(activity);
      parts.push(labelled(words.attack, `${signed(roll.bonus)}${dice(roll.extra, sheet)}`));
    }
    const ability = activity.type === "save" ? saveAbilityOf(activity) : null;
    const dc = numeric(activity.save?.dc?.value);
    if (ability) parts.push(labelled(words.save, `${words.abilities[ability]}${dc === null ? "" : `, ${words.dc} ${dc}`}`));
    const damage = damageOf(activity, item);
    const heals = activity.type === "heal" || (damage.length > 0 && damage.every((part) => part.types[0] === "healing"));
    // « Soins : 1d8+3 » needs no « soins » after the dice.
    const shown = damage.map((part) => damageText(sheet, heals && part.types[0] === "healing" ? { ...part, types: [] } : part));
    if (shown.length) parts.push(labelled(heals ? words.healRoll : words.damageRoll, shown.join(" + ")));
    return parts.join(". ");
  });
  const text = [...new Set(lines.filter(Boolean))].join("\n");
  return text ? `\n${text}` : "";
}

function slotSections(sheet) {
  const spells = sheet.data.spells ?? {};
  const [slots, spent] = [{}, {}];
  for (let level = 1; level <= 9; level += 1) {
    const { max, value } = spells[`spell${level}`] ?? {};
    const total = sheet.clamp(max, 0, 9, `slots.${level}`);
    if (!total) continue;
    slots[level] = total;
    spent[level] = whole(total - (numeric(value) ?? 0), 0, total);
  }
  const { max, value, level } = spells.pact ?? {};
  const total = sheet.clamp(max, 0, 9, "pact.total");
  const pact = total > 0 && numeric(level) >= 1 ? { level: sheet.clamp(level, 1, 9, "pact.level"), total } : null;
  return { slots, pact, spent, pactSpent: pact ? whole(total - (numeric(value) ?? 0), 0, total) : 0 };
}

// Inventory

/** The name a player knows: an unidentified item with no name for that state would otherwise print its real one. */
function itemName(sheet, item) {
  if (isUnidentified(item)) return sheet.cut(item.system.unidentified?.name, 120, item.id) || sheet.words.unidentified;
  return sheet.cut(item.name, 120, item.id);
}

function bagSections(sheet) {
  const { actor, ctx } = sheet;
  const placed = [...CARRIED, ...CONTAINERS, ...NOT_CARRIED];
  for (const type of new Set(itemsOf(actor).map((item) => item.type).filter((type) => !placed.includes(type)))) {
    if (type === "facility") ctx.warn("BASTION_DROPPED");
    else ctx.warn("ITEM_KIND_DROPPED", type);
  }

  const containers = itemsOf(actor, ...CONTAINERS);
  const carried = list(itemsOf(actor, ...CARRIED), 300, "items", ctx);
  // One of the twenty places is kept for what is in no container. Nested containers become groups side by side.
  const kept = list(containers, 19, "groups", ctx);
  const known = new Set(kept.map((item) => item.id));
  const groupOf = (item) => (known.has(item.system?.container) ? item.system.container : LOOSE);
  const groups = kept.map((item) => ({ ext: extOf(item.id), name: itemName(sheet, item) }));
  if (carried.some((item) => groupOf(item) === LOOSE)) groups.unshift({ ext: LOOSE, name: sheet.words.loose });

  const purses = [sheet.data.currency, ...containers.map((item) => item.system?.currency)];
  const coins = Object.fromEntries(COINS.map((key) =>
    [key, sheet.clamp(purses.reduce((sum, purse) => sum + (numeric(purse?.[key]) ?? 0), 0), 0, 9_999_999, `coins.${key}`)]));
  return { groups, items: carried.map((item) => itemEntry(sheet, item, groupOf(item))), coins };
}

function itemEntry(sheet, item, groupExt) {
  const data = item.system ?? {};
  const hidden = isUnidentified(item);
  const entry = {
    ext: extOf(item.id), groupExt,
    name: itemName(sheet, item),
    worn: data.equipped === true,
    // What an unidentified item does, is worth or asks for is what its identification reveals.
    attuned: !hidden && data.attuned === true,
    note: hidden ? "" : sheet.cut(sheet.join(itemNote(sheet, item)), 300, item.id),
    weight: sheet.cut(weightText(sheet, data.weight), 40, item.id),
    value: hidden ? "" : sheet.cut(priceText(sheet, data.price), 40, item.id),
    text: sheet.ctx.text((hidden ? data.unidentified?.description : data.description?.value) ?? "", { max: 8000, ref: item.id }),
  };
  const quantity = numeric(data.quantity) ?? 1;
  if (quantity !== 1 || item.type === "consumable") entry.qty = sheet.clamp(quantity, 0, 9999, item.id);
  // A potion is counted by its quantity: its single use is no counter.
  const uses = hidden || (item.type === "consumable" && data.uses?.autoDestroy) ? null : usesOf(sheet, data.uses, item.id);
  if (uses) entry.uses = uses;
  return entry;
}

/** The facts a player looks for on the line: an armour's class, a weapon's dice, what a potion heals. */
function itemNote(sheet, item) {
  const data = item.system ?? {};
  if (item.type === "equipment") {
    const armor = numeric(data.armor?.value);
    if (armor && data.type?.value === "shield") return [`${sheet.words.ac} ${signed(armor)}`];
    // A cloak or a ring can hold an armour value that the system does not count.
    return armor && ["light", "medium", "heavy", "natural"].includes(data.type?.value) ? [`${sheet.words.ac} ${armor}`] : [];
  }
  if (item.type === "weapon") return [baseDamageText(sheet, data.damage?.base), ...weaponNote(sheet, item)];
  if (item.type === "consumable" && data.type?.value === "ammo") {
    const bonus = has(data.properties, "mgc") ? numeric(data.magicalBonus) : null;
    return [bonus ? signed(bonus) : "", baseDamageText(sheet, data.damage?.base)];
  }
  const rolled = item.type === "consumable" ? activitiesOf(item).find((activity) => damageOf(activity, item).length) : null;
  return rolled ? [damageOf(rolled, item).map((part) => damageText(sheet, part)).join(" + ")] : [];
}

/** The weapon's own dice, as a book prints them: the character's modifier is on the attack line. */
function baseDamageText(sheet, base) {
  const bonus = tight(base?.bonus);
  const rolled = base?.denomination ? `${base.number ?? 1}d${base.denomination}${/^\d/.test(bonus) ? "+" : ""}${bonus}` : bonus;
  const formula = base?.custom?.enabled ? tight(base.custom.formula) : rolled;
  return formula && !formula.includes("@") ? damageText(sheet, { formula: plainDice(formula), types: setOrArray(base.types) }) : "";
}

function weightText(sheet, weight) {
  const value = numeric(weight?.value ?? weight);
  return value ? `${sheet.num(value * (KILOGRAMS[weight?.units] ?? KILOGRAMS.lb))} kg` : "";
}

function priceText(sheet, price) {
  const value = numeric(price?.value ?? price);
  const coin = price?.denomination || "gp";
  return value ? `${sheet.num(value)} ${sheet.words.coins[coin] ?? worldLabel("currencies", coin)}` : "";
}

// Personality, story and play state

function personalitySection(sheet) {
  const { ctx, words } = sheet;
  const details = sheet.data.details ?? {};
  const fields = { trait: "traits", ideal: "ideals", bond: "bonds", flaw: "flaws" };
  if (!sheet.is2024) {
    return Object.fromEntries(Object.entries(fields).map(([from, to]) => [to, ctx.text(details[from] ?? "", { max: 8000, ref: `personality.${to}` })]));
  }
  // The 2024 sheet has one personality block: each text goes there under its heading.
  const filled = Object.keys(fields).filter((key) => !isBlank(details[key]));
  const marked = filled.some((key) => /<[a-z]/i.test(details[key]));
  const blocks = filled.map((key) => (marked ? `<p>${words.personality[key]}</p><div>${details[key]}</div>` : `${words.personality[key]}\n${details[key].trim()}`));
  return { traits: ctx.text(blocks.join(marked ? "" : "\n\n"), { max: 8000, ref: "personality.traits" }), ideals: "", bonds: "", flaws: "" };
}

function stateSection(sheet, sections, casting) {
  const { actor } = sheet;
  const { hp, death, exhaustion, inspiration } = sheet.data.attributes ?? {};
  const hitDice = {};
  for (const item of itemsOf(actor, "class")) {
    if (numeric(item.system?.levels) === 0) continue;
    const die = hitDieOf(item);
    if (HIT_DICE.includes(die)) hitDice[die] = whole((hitDice[die] ?? 0) + (numeric(item.system.hd?.spent ?? item.system.hitDiceUsed) ?? 0), 0, 20);
  }
  const counters = new Map([...resourcesOf(sheet), ...countedSpells(sheet).map(([ext, item]) => [ext, item.system.uses])]);
  const uses = {};
  for (const { ext, uses: limited } of [...sections.features, ...sections.items]) {
    if (!limited || !ext) continue;
    const source = counters.get(ext) ?? sheet.item(ext)?.system?.uses;
    uses[ext] = whole(source?.spent ?? (numeric(source?.max) ?? 0) - (numeric(source?.value) ?? 0), 0, limited.max);
  }
  const { items, effects } = actor?.concentration ?? {};
  const held = setOrArray(items).map((item) => (isUnidentified(item) ? itemName(sheet, item) : item?.name));
  return {
    hp: { current: whole(hp?.value, 0, sections.combat.hpMax), temp: sheet.clamp(hp?.temp, 0, 999, "state.hp.temp") },
    hitDice,
    death: { success: whole(death?.success, 0, 3), failure: whole(death?.failure, 0, 3) },
    exhaustion: whole(exhaustion, 0, 6),
    inspiration: inspiration === true,
    slots: casting.spent,
    pact: casting.pactSpent,
    uses,
    // `statuses` holds much more than the conditions of the rules (flying, hidden, encumbered…).
    conditions: Object.fromEntries(CONDITIONS.filter((key) => has(actor?.statuses, key)).map((key) => [key, true])),
    concentration: { text: sheet.cut(sheet.join(held.length ? held : setOrArray(effects).map((effect) => effect?.name)), 120, "state.concentration") },
  };
}

/** The edition, the sections and the state of one character. Synchronous: everything is on the prepared actor. */
export function build(actor, ctx) {
  const sheet = open(actor, ctx);
  const classes = classSection(sheet);
  const abilities = abilitySection(sheet);
  const page = pageNumbers(abilities, classes);
  addSaveBonuses(sheet, abilities, page);
  const spells = spellSection(sheet, classes);
  const casting = slotSections(sheet);
  const sections = {
    identity: identitySection(sheet),
    classes,
    abilities,
    ...skillSections(sheet, page),
    combat: combatSection(sheet),
    proficiencies: proficiencySection(sheet, page),
    slots: casting.slots,
    pact: casting.pact,
    attacks: attackSection(sheet, spells),
    spells,
    features: featureSection(sheet, classes),
    ...bagSections(sheet),
    bagNotes: "",
    personality: personalitySection(sheet),
    story: { appearance: ctx.text(sheet.data.details?.appearance ?? "", { max: 8000, ref: "story.appearance" }) },
  };
  return { edition: sheet.edition, ...sections, state: stateSection(sheet, sections, casting) };
}
