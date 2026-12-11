/**
 * The API contract of the D&D 5e full sheet, version 1, as a strict local check: allowed keys, types, codes, lengths and
 * counts. Stricter than the site on purpose: what the site would clamp, drop or set aside without refusing is a problem here too,
 * since the converter must have done it itself, with a warning.
 */
const EXT = /^[A-Za-z0-9._:-]{1,200}$/;
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const SKILLS = ["acr", "ani", "arc", "ath", "dec", "his", "ins", "itm", "inv", "med", "nat", "prc", "prf", "per", "rel", "slt", "ste", "sur"];
const DAMAGE = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder", "falling"];
const CONDITIONS = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone",
  "restrained", "stunned", "unconscious"];
const LEVELS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

// A rule takes a value and its path and returns the problems found.
const int = (min, max) => (value, path) => (Number.isInteger(value) && value >= min && value <= max ? [] : [`${path}: ${value} is no whole number from ${min} to ${max}`]);
const decimal = (min, max) => (value, path) => (Number.isFinite(value) && value >= min && value <= max ? [] : [`${path}: ${value} is no number from ${min} to ${max}`]);
const text = (max) => (value, path) => (typeof value === "string" && value.length <= max ? [] : [`${path}: no text of at most ${max}: ${JSON.stringify(value)?.slice(0, 80)}`]);
const row = (max) => (value, path) => [...text(max)(value, path), ...(/[\r\n]/.test(value ?? "") ? [`${path}: more than one line`] : [])];
const name = (max) => (value, path) => [...row(max)(value, path), ...(String(value ?? "").trim() ? [] : [`${path}: blank`])];
const one = (...codes) => (value, path) => (codes.includes(value) ? [] : [`${path}: unknown code ${JSON.stringify(value)}`]);
const orNull = (rule) => (value, path) => (value === null ? [] : rule(value, path));
const bool = (value, path) => (typeof value === "boolean" ? [] : [`${path}: no boolean`]);
const ext = (value, path) => (typeof value === "string" && EXT.test(value) ? [] : [`${path}: invalid ext ${JSON.stringify(value)}`]);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const shape = (required, optional = {}) => (value, path) => {
  if (!isObject(value)) return [`${path}: no object`];
  const missing = Object.keys(required).filter((key) => value[key] === undefined || value[key] === null).map((key) => `${path}.${key}: missing`);
  return [...missing, ...Object.entries(value).flatMap(([key, child]) => {
    const rule = required[key] ?? optional[key];
    if (!rule) return [`${path}.${key}: unknown key`];
    return child === undefined || child === null ? [] : rule(child, `${path}.${key}`);
  })];
};
const map = (keys, rule) => (value, path) => (isObject(value)
  ? Object.entries(value).flatMap(([key, child]) => (keys.includes(key) ? rule(child, `${path}.${key}`) : [`${path}.${key}: unknown key`])) : [`${path}: no object`]);
const array = (max, rule, unique = null) => (value, path) => {
  if (!Array.isArray(value)) return [`${path}: no array`];
  const ids = unique ? value.map(unique) : [];
  return [...(value.length > max ? [`${path}: ${value.length} entries, ${max} at most`] : []),
    ...ids.filter((id, index) => ids.indexOf(id) !== index).map((id) => `${path}: ${id} twice`),
    ...value.flatMap((child, index) => rule(child, `${path}[${child?.ext ?? index}]`))];
};
const entries = (max, rule) => array(max, rule, (entry) => entry?.ext);
const traitBag = (codes, max) => shape({ value: array(codes.length, one(...codes), (code) => code), custom: row(max) });

const uses = shape({ max: int(1, 999), recovery: one("sr", "lr", "day", "dawn", "none") }, { partial: int(1, 999), note: row(300) });
const details = Object.fromEntries(["origin", "background", "faith", "gender", "age", "height", "weight", "eyes", "skin", "hair"].map((key) => [key, row(120)]));

const sections = (is2024) => ({
  identity: shape({ size: one("tiny", "sm", "med", "lg", "huge", "grg") }, { alignment: one("lg", "ng", "cg", "ln", "tn", "cn", "le", "ne", "ce", "unaligned"),
    xp: int(0, 9_999_999), milestone: bool, ...details, biography: text(8000), ...(is2024 ? { originFeat: row(120) } : {}) }),
  classes: entries(10, shape({ ext, name: name(80), level: int(1, 20) }, { subclass: row(80), hitDie: one(6, 8, 10, 12), original: bool, castingAbility: one(...ABILITIES),
    spellDc: int(0, 60), spellAttack: int(-20, 40), preparedMax: int(0, 200), scales: array(8, shape({ name: name(120), value: name(40) })) })),
  abilities: shape(Object.fromEntries(ABILITIES.map((key) => [key, shape({ score: int(1, 30) }, { save: one(0, 1), saveBonus: int(-20, 20) })]))),
  skills: map(SKILLS, one(0.5, 1, 2)),
  skillBonus: map(SKILLS, int(-20, 20)),
  passives: map(["prc", "ins", "inv"], int(0, 99)),
  combat: shape({ ac: int(0, 60), hpMax: int(0, 2000), speed: decimal(0, 999), units: one("m", "ft") }, { initiative: int(-20, 20), otherSpeeds: row(300),
    senses: map(["darkvision", "blindsight", "tremorsense", "truesight"], int(0, 9999)), sensesNote: row(200), resist: traitBag(DAMAGE, 300), immune: traitBag(DAMAGE, 300),
    vulnerable: traitBag(DAMAGE, 300), conditionImmune: traitBag([...CONDITIONS, "exhaustion"], 300) }),
  proficiencies: shape({}, { armor: traitBag(["lgt", "med", "hvy", "shl"], 200), weapons: traitBag(["sim", "mar"], 200),
    languages: shape({ value: array(40, name(32), (code) => code), custom: row(200) }), ...(is2024 ? { masteries: array(20, name(60)) } : {}),
    tools: entries(20, shape({ ext, name: name(120), prof: one(0, 0.5, 1, 2) }, { bonus: int(-20, 20) })) }),
  slots: map(LEVELS, int(0, 9)),
  pact: orNull(shape({ level: int(1, 9), total: int(0, 9) })),
  attacks: entries(40, shape({ ext, name: name(120), kind: one("attack", "save") }, { bonus: int(-20, 40), saveAbility: one(...ABILITIES), dc: int(0, 60), damage: row(60),
    damageType: row(120), note: row(300), ...(is2024 ? { mastery: one("cleave", "graze", "nick", "push", "sap", "slow", "topple", "vex") } : {}) })),
  spells: entries(200, shape({ ext, name: name(120), level: int(0, 9), prep: one("no", "prepared", "always") }, {
    school: one("abj", "con", "div", "enc", "evo", "ill", "nec", "trs"), origin: one("subclass", "feat", "species", "item"), castingClassExt: ext, time: row(120), range: row(120),
    duration: row(120), components: array(3, one("v", "s", "m"), (code) => code), material: row(300), concentration: bool, ritual: bool, text: text(8000) })),
  features: entries(150, shape({ ext, name: name(120), source: one("class", "subclass", "species", "background", "feat", "other") }, { classExt: ext, text: text(8000), uses })),
  groups: entries(20, shape({ ext, name: name(120) })),
  items: entries(300, shape({ ext, name: name(120), groupExt: ext }, { qty: int(0, 9999), note: row(300), worn: bool, attuned: bool, weight: row(40), value: row(40), text: text(8000), uses })),
  coins: map(["pp", "gp", "ep", "sp", "cp"], int(0, 9_999_999)),
  bagNotes: text(8000),
  personality: map(["traits", "ideals", "bonds", "flaws"], text(8000)),
  story: map(["appearance", "allies", "treasure", "otherTraits"], text(8000)),
});
const state = shape({ hp: shape({ current: int(0, 2000), temp: int(0, 999) }) }, { hitDice: map(["6", "8", "10", "12"], int(0, 20)), death: shape({ success: int(0, 3), failure: int(0, 3) }),
  exhaustion: int(0, 6), inspiration: bool, slots: map(LEVELS, int(0, 9)), pact: int(0, 9), uses: (value, path) => map(Object.keys(value).filter((key) => EXT.test(key)), int(0, 999))(value, path),
  conditions: map(CONDITIONS, one(true)), concentration: shape({ text: row(120) }) });

/** Every place where the sections and the state of a full sheet leave the contract; an empty list when there is none. */
export function contractProblems({ version, system, origin, warnings, edition, state: played, ...rest }) {
  const problems = [...one("2014", "2024")(edition, "edition"), ...shape(sections(edition === "2024"))({ ...rest, pact: rest.pact ?? { level: 1, total: 0 } }, "fullSheet"), ...state(played, "state")];
  if (problems.length) return problems;
  // References, and counts that must hold together.
  const known = (list) => new Set(list.map((entry) => entry.ext));
  const [classes, groups] = [known(rest.classes), known(rest.groups)];
  const limited = new Map([...rest.features, ...rest.items].filter((entry) => entry.uses).map((entry) => [entry.ext, entry.uses.max]));
  return [
    ...rest.features.filter((entry) => entry.classExt && !classes.has(entry.classExt)).map((entry) => `features[${entry.ext}].classExt names no class`),
    ...rest.spells.filter((entry) => entry.castingClassExt && !classes.has(entry.castingClassExt)).map((entry) => `spells[${entry.ext}].castingClassExt names no class`),
    ...rest.items.filter((entry) => !groups.has(entry.groupExt)).map((entry) => `items[${entry.ext}].groupExt names no group`),
    ...Object.entries(played.uses).filter(([key, spent]) => !(spent <= limited.get(key))).map(([key]) => `state.uses.${key} over its maximum or of no entry`),
    ...Object.entries(played.slots).filter(([key, spent]) => !(spent <= rest.slots[key])).map(([key]) => `state.slots.${key} over its total`),
    ...(played.pact > (rest.pact?.total ?? 0) ? ["state.pact over its total"] : []),
    ...(played.hp.current > rest.combat.hpMax ? ["state.hp.current over hpMax"] : []),
  ];
}

const SKILL_ABILITY = { acr: "dex", ani: "wis", arc: "int", ath: "str", dec: "cha", his: "int", ins: "wis", itm: "cha", inv: "int", med: "wis", nat: "int", prc: "wis", prf: "cha",
  per: "cha", rel: "int", slt: "dex", ste: "dex", sur: "wis" };

/** The totals the site's page prints: the modifier, its own proficiency bonus, and the bonus sent. Written apart from the converter. */
export function pageTotals(sheet) {
  const prof = 2 + Math.floor((Math.max(1, sheet.classes.reduce((sum, entry) => sum + entry.level, 0)) - 1) / 4);
  const mod = (key) => Math.floor((sheet.abilities[key].score - 10) / 2);
  const saves = Object.fromEntries(ABILITIES.map((key) => [key, mod(key) + (sheet.abilities[key].save === 1 ? prof : 0) + (sheet.abilities[key].saveBonus ?? 0)]));
  const skills = Object.fromEntries(Object.entries(SKILL_ABILITY).map(([key, ability]) => [key, mod(ability) + Math.floor(prof * (sheet.skills[key] ?? 0)) + (sheet.skillBonus[key] ?? 0)]));
  const passives = Object.fromEntries(["prc", "ins", "inv"].map((key) => [key, sheet.passives[key] ?? 10 + skills[key]]));
  const tools = Object.fromEntries(sheet.proficiencies.tools.map((tool) => [tool.ext.slice(5), Math.floor(prof * tool.prof) + (tool.bonus ?? 0)]));
  return { saves, skills, passives, tools, initiative: sheet.combat.initiative ?? mod("dex") };
}
