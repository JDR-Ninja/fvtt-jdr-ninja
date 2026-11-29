// Showcase data for the README screenshots. Every response follows the public contracts the module validates;
// the creature, the Atlas campaign and the table are invented for illustration.
import { TARGET } from "../scripts/creatures/contract.js";

export const ACCOUNT_NAME = "Demo GM";
export const ATLAS_WORLD = "The Sunken Crown";
export const SYNCED_AT = "2026-11-24T20:15:00.000Z";
/** The dnd5e versions whose worlds may import what the site generates (the lower bound included, the upper one excluded). */
export const TARGET_RANGE = { systemVersionMin: "5.3.3", systemVersionBelow: "7.0.0" };
export const MONSTER_RESULT_ID = "019d9365-3c00-7000-8000-00000000a001";

export function capabilities() {
  return { contractVersion: 1, status: "ok", account: { displayName: ACCOUNT_NAME },
    features: { dndCreatures: { granted: true, entitled: true, allowed: true, reason: null } }, supportedTargets: [TARGET],
    generationPolicy: { scope: "user", sharedGenerators: ["monster", "npc"], maxConcurrent: 1,
      windows: [{ windowSeconds: 60, limit: 10 }, { windowSeconds: 3600, limit: 100 }] } };
}

const choice = (id, label, description = null) => ({ id, label, description });
const RATINGS = ["1/2", "1", "2", "3", "4", "5", "6", "8", "10"];
/** The labels the catalog answers in the interface language of the request: French, or English for any other language. */
const LABELS = {
  fr: {
    family: [["monstruosite", "Monstruosité"], ["bete", "Bête"], ["mort-vivant", "Mort-vivant"]],
    role: [["brute", "Brute", "Encaisse les coups et frappe fort au corps à corps."],
      ["mobile", "Escarmoucheur", "Harcèle à distance et change souvent de position."],
      ["controle", "Contrôleur", "Entrave les héros avec des zones et des états."]],
    environment: [["foret", "Forêt"], ["marais", "Marais"], ["souterrain", "Souterrain"]],
    combatProfile: [["standard", "Standard", "Une créature seule ou en groupe, sans actions légendaires."],
      ["legendary", "Légendaire"], ["legendaryLair", "Légendaire avec antre"]],
    rating: id => `FP ${id}`, language: [["en", "Anglais"], ["fr", "Français"]],
    units: [["imperial", "Impériales (pieds)"], ["metric", "Métriques (mètres)"]],
  },
  en: {
    family: [["monstruosite", "Monstrosity"], ["bete", "Beast"], ["mort-vivant", "Undead"]],
    role: [["brute", "Brute", "Takes the hits and strikes hard in melee."],
      ["mobile", "Skirmisher", "Harasses from a distance and keeps changing position."],
      ["controle", "Controller", "Hinders the heroes with zones and conditions."]],
    environment: [["foret", "Forest"], ["marais", "Swamp"], ["souterrain", "Underground"]],
    combatProfile: [["standard", "Standard", "One creature or a group, without legendary actions."],
      ["legendary", "Legendary"], ["legendaryLair", "Legendary with a lair"]],
    rating: id => `CR ${id}`, language: [["en", "English"], ["fr", "French"]],
    units: [["imperial", "Imperial (feet)"], ["metric", "Metric (meters)"]],
  },
};
const choices = list => list.map(([id, label, description]) => choice(id, label, description ?? null));

/** The catalog follows the interface language (`language`: fr, or en for any other); the generated sheet follows it too. */
export function monsterCatalog(language = "en") {
  const labels = LABELS[language] ?? LABELS.en;
  const combinations = [];
  for (const [family] of labels.family) for (const [role] of labels.role) for (const [environment] of labels.environment) {
    combinations.push({ family, role, environment, combatProfile: "standard", challengeRatings: RATINGS });
    for (const combatProfile of ["legendary", "legendaryLair"]) combinations.push({ family, role, environment, combatProfile,
      challengeRatings: ["5", "6", "8", "10"] });
  }
  return { contractVersion: 1, status: "ok", generatorKind: "monster", catalogVersion: "monster-showcase-v1", labelLanguage: language, targetRange: TARGET_RANGE,
    defaults: { challengeRating: "5", role: "brute", family: "monstruosite", environment: "foret", combatProfile: "standard",
      language, units: language === "fr" ? "metric" : "imperial" },
    choices: { challengeRating: RATINGS.map(id => choice(id, labels.rating(id))), role: choices(labels.role), family: choices(labels.family),
      environment: choices(labels.environment), combatProfile: choices(labels.combatProfile), language: choices(labels.language),
      units: choices(labels.units) },
    constraints: { supportedCombinations: combinations } };
}

const TEXT = {
  en: {
    name: "Mirewood Stalker",
    biography: "<p>A hulking, moss-backed predator that waits beneath the rotting canopy of old forests. "
      + "Spores drift from the cracks in its bark-like hide, and travellers who linger in its hunting grounds hear branches creak "
      + "where no branches should be.</p><p><strong>Tactics.</strong> The stalker opens with a spore burst to weaken a group, "
      + "then closes in to rend the most isolated target.</p>",
    entries: {
      rend: ["Rend", "<p><em>Melee Attack Roll:</em> +8, reach 10 ft. <em>Hit:</em> 14 (2d8 + 5) Slashing damage.</p>"],
      "thorn-volley": ["Thorn Volley", "<p><em>Ranged Attack Roll:</em> +5, range 30/120 ft. <em>Hit:</em> 9 (2d6 + 2) Piercing damage.</p>"],
      multiattack: ["Multiattack", "<p>The stalker makes two Rend attacks.</p>"],
      ambush: ["Ambusher", "<p>The stalker has Advantage on attack rolls against any creature that hasn't taken a turn yet in the combat.</p>"],
      "spore-burst": ["Spore Burst (Recharge 5–6)", "<p><em>Constitution Saving Throw:</em> DC 14, each creature in a 15-foot Cone. "
        + "<em>Failure:</em> 18 (4d8) Poison damage, and the target has the Poisoned condition until the end of its next turn. "
        + "<em>Success:</em> Half damage only.</p>"],
    },
  },
  fr: {
    name: "Traqueur de la Bourbesylve",
    biography: "<p>Un prédateur massif au dos couvert de mousse, tapi sous la canopée pourrissante "
      + "des vieilles forêts. Des spores s’échappent des fissures de sa peau d’écorce, et les voyageurs qui s’attardent sur son "
      + "territoire entendent craquer des branches là où il n’y en a pas.</p><p><strong>Tactique.</strong> Le traqueur affaiblit "
      + "d’abord un groupe avec ses spores, puis s’approche pour lacérer la cible la plus isolée.</p>",
    entries: {
      rend: ["Lacération", "<p><em>Jet d’attaque au corps à corps :</em> +8, allonge 3 m. <em>Touché :</em> 14 (2d8 + 5) dégâts tranchants.</p>"],
      "thorn-volley": ["Volée d’épines", "<p><em>Jet d’attaque à distance :</em> +5, portée 9/36 m. <em>Touché :</em> 9 (2d6 + 2) dégâts perforants.</p>"],
      multiattack: ["Attaques multiples", "<p>Le traqueur effectue deux attaques de Lacération.</p>"],
      ambush: ["Embusqué", "<p>Le traqueur a l’Avantage aux jets d’attaque contre toute créature qui n’a pas encore joué de tour pendant le combat.</p>"],
      "spore-burst": ["Explosion de spores (Recharge 5–6)", "<p><em>Jet de sauvegarde de Constitution :</em> DD 14, chaque créature dans "
        + "un cône de 4,50 m. <em>Échec :</em> 18 (4d8) dégâts de poison, et la cible subit l’état Empoisonné jusqu’à la fin de son "
        + "prochain tour. <em>Réussite :</em> moitié des dégâts seulement.</p>"],
    },
  },
};

export function monsterSource(language = "en") {
  const text = TEXT[language] ?? TEXT.en;
  const ability = (id, score, save) => ({ type: "ability", id, score, ...(save ? { save } : {}) });
  return { schema: "1", kind: "monster", edition: "2024", language: language === "fr" ? "fr" : "en", name: text.name,
    sourceUrl: "https://www.jdr.ninja/generateurs/monstres-dnd5e", biography: text.biography,
    records: [
      { type: "actor", id: "actor", cr: "5", pb: "3", size: "Large", "creature-type": "Monstrosity", alignment: "Unaligned",
        ac: "15", hp: "110", "hp-count": "13", "hp-sides": "10", "hp-modifier": "39", initiative: "2", "passive-perception": "14" },
      ability("Strength", "20"), ability("Dexterity", "14"), ability("Constitution", "17", "6"),
      ability("Intelligence", "5"), ability("Wisdom", "12", "4"), ability("Charisma", "7"),
      { type: "skill", id: "perception", ability: "Wisdom", multiplier: "1", bonus: "4" },
      { type: "skill", id: "stealth", ability: "Dexterity", multiplier: "1", bonus: "5" },
      { type: "movement", id: "walk", value: "40" }, { type: "movement", id: "climb", value: "30" },
      { type: "sense", id: "darkvision", value: "60" },
      { type: "defense", id: "poison", "defense-kind": "Resistance", "damage-type": "Poison", qualifier: "Unconditional" },
      { type: "condition-immunity", id: "Frightened" },
      { type: "attack", id: "rend", timing: "Action", ability: "Strength", bonus: "8", reach: "10" },
      { type: "damage", id: "rend-damage", "owner-id": "rend", count: "2", sides: "8", bonus: "5", "damage-type": "Slashing" },
      { type: "attack", id: "thorn-volley", timing: "Action", ability: "Dexterity", bonus: "5", range: "30", "long-range": "120" },
      { type: "damage", id: "thorn-volley-damage", "owner-id": "thorn-volley", count: "2", sides: "6", bonus: "2", "damage-type": "Piercing" },
      { type: "routine", id: "multiattack", timing: "Action" },
      { type: "routine-attack", id: "multiattack-rend", "owner-id": "multiattack", "attack-id": "rend", count: "2" },
      { type: "feature", id: "ambush", timing: "Trait" },
      { type: "feature", id: "spore-burst", timing: "Action", "source-type": "template", template: "cone-discharge",
        "save-ability": "Constitution", dc: "14", recharge: "5" },
      { type: "damage", id: "spore-burst-damage", "owner-id": "spore-burst", count: "4", sides: "8", bonus: "0", "damage-type": "Poison" },
    ],
    entries: Object.fromEntries(Object.entries(text.entries).map(([id, [name, description]]) => [id, { name, description, sourceUrl: "" }])) };
}

export function monsterResult(body) {
  return { contractVersion: 1, status: "generated", requestId: body.requestId, resultId: MONSTER_RESULT_ID, generatorKind: "monster",
    generatorVersion: "showcase-v1", catalogVersion: body.catalogVersion, target: TARGET, targetRange: TARGET_RANGE, generatedAtUtc: SYNCED_AT,
    requestedOptions: { ...body.options }, resolvedOptions: { ...body.options }, source: monsterSource(body.options.language) };
}

/**
 * Player characters of the Atlas campaign. `linked` actors carry the link to their Atlas character; `sheet` says whether the
 * link remembers the sheet as it stands now ("current": nothing to send) or an older one ("stale": listed as « Sheet changed »).
 */
export const HEROES = [
  { name: "Aldric Venn", img: "icons/svg/sword.svg", linked: "atlas-aldric", sheet: "stale", inspired: true },
  { name: "Mira Thornfield", img: "icons/svg/mage-shield.svg", linked: "atlas-mira", sheet: "current" },
  { name: "Brother Osk", img: "icons/svg/holy-shield.svg", linked: "atlas-osk", sheet: "stale" },
  { name: "Sefa Dunmore", img: "icons/svg/cowled.svg", linked: null },
];

export const ATLAS_WORLD_ID = "sunken-crown";
export const ATLAS_CAMPAIGN_ID = "sunken-crown-main";

/**
 * The world's articles as the site lists them. `base` is the version the Foundry journal last synced (`journal: false` has no
 * journal yet), `edited` says the journal was changed in Foundry since: together they give each row of the To do list its state.
 */
export const ARTICLES = [
  { id: "art-drowned-bell", title: "The Drowned Bell", type: "Place", access: "public", version: 5, journal: true, base: 4, edited: false },
  { id: "art-isolde-vane", title: "Captain Isolde Vane", type: "Character", access: "members", version: 3, journal: true, base: 2, edited: false },
  { id: "art-saltmere", title: "Harbour of Saltmere", type: "Place", access: "public", version: 7, journal: true, base: 7, edited: true },
  { id: "art-tide-cult", title: "The Tide Cult", type: "Faction", access: "members", version: 9, journal: true, base: 8, edited: true },
  { id: "art-rumours", title: "Saltmere Rumours", type: "Note", access: "public", version: 2, journal: true, base: 2, edited: false },
  { id: "art-lighthouse", title: "The Pale Lighthouse", type: "Place", access: "public", version: 4, journal: true, base: 4, edited: false },
  { id: "art-corvane", title: "House Corvane", type: "Faction", access: "public", version: 6, journal: true, base: 6, edited: false },
  { id: "art-divers", title: "Pearl Divers' Guild", type: "Faction", access: "public", version: 1, journal: false },
  { id: "art-lantern-road", title: "The Lantern Road", type: "Place", access: "members", version: 1, journal: false },
];
/** A journal of the GM that is not an article yet, in the Atlas folder of its type: listed under « New in Foundry ». */
export const FOUNDRY_ONLY = [{ title: "Session 4: the Flooded Crypt", type: "Note" }];
export const articleText = (article, edited = false) => `<p>${edited ? "Revised at the table: " : ""}${article.title} as the party found it on the quay.</p>`;
export const ARTICLES_SYNCED_AT = "2026-11-24T20:15:00.000Z";
export const ARTICLES_UPDATED_AT = "2026-11-27T21:40:00.000Z";

const ENVELOPE = { contractVersion: 2, status: "OK" };

export const atlas = {
  whoami: () => ({ ...ENVELOPE, account: { displayName: ACCOUNT_NAME } }),
  worlds: () => ({ ...ENVELOPE, items: [
    { id: ATLAS_WORLD_ID, title: ATLAS_WORLD, slug: "the-sunken-crown", languageCode: "en", state: "published", canSync: true,
      articleCount: ARTICLES.length, campaignCount: 2 }] }),
  campaigns: () => ({ ...ENVELOPE, items: [
    { id: ATLAS_CAMPAIGN_ID, name: ATLAS_WORLD, characterCount: 4 },
    { id: "ashen-road", name: "One-shot: The Ashen Road", characterCount: 2 }] }),
  /** The lookup of the linked characters: the campaign and the two addresses the window shows. */
  lookup: ids => ({ ...ENVELOPE, items: HEROES.filter(hero => hero.linked && ids.includes(hero.linked)).map(hero => ({
    id: hero.linked, name: hero.name, campaignId: ATLAS_CAMPAIGN_ID, campaignName: ATLAS_WORLD, managedBy: "foundry",
    publicUrl: `https://www.jdr.ninja/atlas/campagne/the-sunken-crown/sunken-crown-main/personnage/${hero.linked}`,
    workshopUrl: `https://www.jdr.ninja/atlas/atelier/monde/${ATLAS_WORLD_ID}/campagne/${ATLAS_CAMPAIGN_ID}/personnage/${hero.linked}` })) }),
  /** The manifest: every live article, one page, no body. */
  manifest: () => ({ ...ENVELOPE, items: ARTICLES.map(article => ({ id: article.id, title: article.title, slug: article.id.replace(/^art-/, ""),
    entryType: article.type, access: article.access, parentId: null, rowVersion: article.version, updatedAtUtc: ARTICLES_UPDATED_AT,
    lastEditedBy: ACCOUNT_NAME, included: true })), nextCursor: "c2hvd2Nhc2U", hasMore: false,
    counts: { articles: ARTICLES.length, drafts: 0, gmSecrets: 0 } }),
  push: () => ({ ...ENVELOPE, syncedAtUtc: SYNCED_AT }),
};

export function overlayDiagnostics() {
  return { ok: true, tokenKind: "foundry", account: ACCOUNT_NAME, entitled: true,
    overlay: { exists: true, enabled: true, connectedClients: 1 }, tableCommands: { secondsSinceLastPoll: 3 } };
}

const ref = id => ({ op: "ref", scope: "world", id });

/** World variables, assigned to the Gamemaster. `heroUuid` is a character created for the screenshots. */
export function worldVariables(controller, heroUuid) {
  return { version: 2, revision: 1, controller,
    lists: [{ id: "weather", name: "Weather", type: "text", entries: [
      { id: "clear", label: "Clear skies", value: "Clear skies" },
      { id: "rain", label: "Heavy rain", value: "Heavy rain" },
      { id: "fog", label: "Thick fog", value: "Thick fog" }] }],
    variables: [
      { id: "ritual", name: "Ritual countdown", type: "number", kind: "stored", constraints: { min: 0, max: 5, clamp: true }, current: 3, default: 0 },
      { id: "alarm", name: "Castle alarm raised", type: "boolean", kind: "stored", constraints: {}, current: false, default: false },
      { id: "weather-now", name: "Current weather", type: "text", kind: "list", constraints: {}, list: { scope: "world", id: "weather" },
        current: "fog", default: "clear", wrap: true },
      { id: "spotlight", name: "Spotlight hero", type: "Actor", kind: "stored", constraints: {}, current: { uuid: heroUuid }, default: null },
      { id: "hero-inspiration", name: "Hero inspiration", type: "boolean", kind: "computed", constraints: {},
        expression: { op: "field", args: [ref("spotlight")], path: ["system", "attributes", "inspiration"] } },
    ] };
}

export const MACRO = {
  name: "Deal damage",
  command: "const { target, amount, damageType } = scope.jdrNinja.arguments;\n"
    + "const token = await fromUuid(target);\n"
    + "await token.actor.applyDamage([{ value: amount, type: damageType }]);\n"
    + "return { jdrNinja: { version: 1, status: \"executed\" } };",
  arguments: { version: 1, arguments: [
    { name: "target", type: "Token", required: true },
    { name: "amount", type: "number", required: true, default: 5 },
    { name: "damageType", type: "text", required: false, default: "fire" }] },
};
