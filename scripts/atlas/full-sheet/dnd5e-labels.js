/**
 * The words the D&D 5e full sheet prints, in the five languages of the site. Only what the converter writes itself is here:
 * the names and descriptions of the world's own items are never translated.
 *
 * Where the game terms come from:
 * - French: the published SRD 5.1 and SRD 5.2.1 in French (weapons and their properties, casting times, ranges, durations,
 *   recovery, speeds, coins) and the site's own play sheet (damage types, abilities, personality headings).
 * - English: the SRD's own words, as the dnd5e system prints them.
 * - German: the published SRD 5.1 in German for the weapons, the weapon properties, the casting times, the ranges and the
 *   durations; the site's play sheet for the rest of the codes.
 * - Spanish and Italian: the site's play sheet for damage types, coins, abilities, senses, AC, DC, healing, rests and
 *   personality headings.
 *
 * Not checked against a published translation, to review when one is at hand:
 * - Spanish and Italian: weapon properties, casting times, ranges, durations, speeds, « melee ». They have no table of
 *   weapon names here: the world's own label is sent instead of a guess.
 * - Spanish: « ppt » for the platinum piece. The site's play sheet prints « pp » for platinum and for silver, which would make
 *   a price ambiguous.
 * - German: speeds, the recharge and dusk phrases, the pistol and the musket (2024 weapons, absent from the SRD 5.1).
 * - Every language: the sentences that are ours and no game's (« Sur moi », the recovery notes, the exceptions of a resistance, an
 *   unidentified item's name).
 *
 * `{n}`, `{f}`, `{when}`… are filled by `fill`. A pair `[one, many]` is a singular and a plural.
 */

const FR = {
  damage: { acid: "acide", bludgeoning: "contondant", cold: "froid", fire: "feu", force: "force", lightning: "foudre", necrotic: "nécrotique",
    piercing: "perforant", poison: "poison", psychic: "psychique", radiant: "radiant", slashing: "tranchant", thunder: "tonnerre",
    falling: "chute", healing: "soins", temphp: "points de vie temporaires" },
  allDamage: "tous les dégâts",
  bypass: "dégâts physiques sauf ceux des {list}",
  bypasses: { mgc: "armes magiques", sil: "armes en argent", ada: "armes en adamantium" },
  speeds: { fly: "vol", swim: "nage", climb: "escalade", burrow: "fouissement" },
  hover: "stationnaire",
  senses: { darkvision: "vision dans le noir", blindsight: "vision aveugle", tremorsense: "perception des vibrations", truesight: "vision véritable" },
  telepathy: "télépathie",
  times: { action: ["{n} action", "{n} actions"], bonus: ["{n} action bonus", "{n} actions bonus"], reaction: ["{n} réaction", "{n} réactions"],
    special: "spécial" },
  units: { turn: ["{n} tour", "{n} tours"], round: ["{n} round", "{n} rounds"], second: ["{n} seconde", "{n} secondes"],
    minute: ["{n} minute", "{n} minutes"], hour: ["{n} heure", "{n} heures"], day: ["{n} jour", "{n} jours"],
    week: ["{n} semaine", "{n} semaines"], month: ["{n} mois", "{n} mois"], year: ["{n} an", "{n} ans"] },
  ranges: { self: "personnelle", touch: "contact", spec: "spéciale", any: "illimitée" },
  durations: { inst: "instantanée", disp: "jusqu’à dissipation", dstr: "jusqu’à dissipation ou activation", perm: "permanente", spec: "spéciale" },
  melee: "Corps à corps",
  properties: { amm: "munitions", fin: "finesse", hvy: "lourde", lgt: "légère", lod: "chargement", rch: "allonge", spc: "spéciale", two: "à deux mains" },
  thrown: "lancer {range}",
  twoHanded: "{name} (à deux mains)",
  halfOnSave: "moitié en cas de réussite",
  attackDice: "{f} au jet d’attaque",
  attack: "Attaque", save: "Sauvegarde", damageRoll: "Dégâts", healRoll: "Soins",
  ac: "CA", dc: "DD",
  abilities: { str: "Force", dex: "Dextérité", con: "Constitution", int: "Intelligence", wis: "Sagesse", cha: "Charisme" },
  coins: { pp: "pp", gp: "po", ep: "pe", sp: "pa", cp: "pc" },
  consumed: "composante détruite",
  partial: ["{max} par repos long, {n} récupérée après un repos court", "{max} par repos long, {n} récupérées après un repos court"],
  regain: ["{f} récupérée {when}", "{f} récupérées {when}"],
  regainAll: "Toutes récupérées {when}",
  loseAll: "Toutes perdues {when}",
  recharge: "Recharge {f}",
  when: { sr: "après un repos court", lr: "après un repos long", day: "chaque jour", dawn: "à l’aube", dusk: "au crépuscule",
    initiative: "au jet d’initiative", turnStart: "au début de votre tour", turnEnd: "à la fin de votre tour", turn: "à chaque tour" },
  loose: "Sur moi",
  unidentified: "Objet non identifié",
  personality: { trait: "Traits de personnalité", ideal: "Idéal", bond: "Lien", flaw: "Défaut" },
  weapons: { battleaxe: "hache d’armes", blowgun: "sarbacane", club: "gourdin", dagger: "dague", dart: "fléchette", flail: "fléau d’armes",
    glaive: "coutille", greataxe: "hache à deux mains", greatclub: "massue", greatsword: "épée à deux mains", halberd: "hallebarde",
    handaxe: "hachette", handcrossbow: "arbalète de poing", heavycrossbow: "arbalète lourde", javelin: "javeline", lance: "lance d’arçon",
    lightcrossbow: "arbalète légère", lighthammer: "marteau léger", longbow: "arc long", longsword: "épée longue", mace: "masse d’armes",
    maul: "maillet d’armes", morningstar: "morgenstern", musket: "mousquet", net: "filet", pike: "pique", pistol: "pistolet",
    quarterstaff: "bâton de combat", rapier: "rapière", scimitar: "cimeterre", shortbow: "arc court", shortsword: "épée courte", sickle: "serpe",
    sling: "fronde", spear: "lance", trident: "trident", warhammer: "marteau de guerre", warpick: "pic de guerre", whip: "fouet" },
};

const EN = {
  damage: { acid: "acid", bludgeoning: "bludgeoning", cold: "cold", fire: "fire", force: "force", lightning: "lightning", necrotic: "necrotic",
    piercing: "piercing", poison: "poison", psychic: "psychic", radiant: "radiant", slashing: "slashing", thunder: "thunder",
    falling: "falling", healing: "healing", temphp: "temporary hit points" },
  allDamage: "all damage",
  bypass: "physical damage except from {list}",
  bypasses: { mgc: "magic weapons", sil: "silvered weapons", ada: "adamantine weapons" },
  speeds: { fly: "fly", swim: "swim", climb: "climb", burrow: "burrow" },
  hover: "hover",
  senses: { darkvision: "darkvision", blindsight: "blindsight", tremorsense: "tremorsense", truesight: "truesight" },
  telepathy: "telepathy",
  times: { action: ["{n} action", "{n} actions"], bonus: ["{n} bonus action", "{n} bonus actions"], reaction: ["{n} reaction", "{n} reactions"],
    special: "special" },
  units: { turn: ["{n} turn", "{n} turns"], round: ["{n} round", "{n} rounds"], second: ["{n} second", "{n} seconds"],
    minute: ["{n} minute", "{n} minutes"], hour: ["{n} hour", "{n} hours"], day: ["{n} day", "{n} days"],
    week: ["{n} week", "{n} weeks"], month: ["{n} month", "{n} months"], year: ["{n} year", "{n} years"] },
  ranges: { self: "self", touch: "touch", spec: "special", any: "unlimited" },
  durations: { inst: "instantaneous", disp: "until dispelled", dstr: "until dispelled or triggered", perm: "permanent", spec: "special" },
  melee: "Melee",
  properties: { amm: "ammunition", fin: "finesse", hvy: "heavy", lgt: "light", lod: "loading", rch: "reach", spc: "special", two: "two-handed" },
  thrown: "thrown {range}",
  twoHanded: "{name} (two-handed)",
  halfOnSave: "half on a success",
  attackDice: "{f} to the attack roll",
  attack: "Attack", save: "Saving throw", damageRoll: "Damage", healRoll: "Healing",
  ac: "AC", dc: "DC",
  abilities: { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" },
  coins: { pp: "pp", gp: "gp", ep: "ep", sp: "sp", cp: "cp" },
  consumed: "consumed",
  partial: ["{max} per long rest, {n} regained after a short rest", "{max} per long rest, {n} regained after a short rest"],
  regain: ["{f} regained {when}", "{f} regained {when}"],
  regainAll: "All regained {when}",
  loseAll: "All lost {when}",
  recharge: "Recharge {f}",
  when: { sr: "after a short rest", lr: "after a long rest", day: "each day", dawn: "at dawn", dusk: "at dusk",
    initiative: "when you roll initiative", turnStart: "at the start of your turn", turnEnd: "at the end of your turn", turn: "on each turn" },
  loose: "On me",
  unidentified: "Unidentified item",
  personality: { trait: "Personality traits", ideal: "Ideals", bond: "Bonds", flaw: "Flaws" },
  weapons: { battleaxe: "battleaxe", blowgun: "blowgun", club: "club", dagger: "dagger", dart: "dart", flail: "flail", glaive: "glaive",
    greataxe: "greataxe", greatclub: "greatclub", greatsword: "greatsword", halberd: "halberd", handaxe: "handaxe", handcrossbow: "hand crossbow",
    heavycrossbow: "heavy crossbow", javelin: "javelin", lance: "lance", lightcrossbow: "light crossbow", lighthammer: "light hammer",
    longbow: "longbow", longsword: "longsword", mace: "mace", maul: "maul", morningstar: "morningstar", musket: "musket", net: "net",
    pike: "pike", pistol: "pistol", quarterstaff: "quarterstaff", rapier: "rapier", scimitar: "scimitar", shortbow: "shortbow",
    shortsword: "shortsword", sickle: "sickle", sling: "sling", spear: "spear", trident: "trident", warhammer: "warhammer", warpick: "war pick",
    whip: "whip" },
};

const ES = {
  damage: { acid: "ácido", bludgeoning: "contundente", cold: "frío", fire: "fuego", force: "fuerza", lightning: "relámpago", necrotic: "necrótico",
    piercing: "perforante", poison: "veneno", psychic: "psíquico", radiant: "radiante", slashing: "cortante", thunder: "trueno",
    falling: "caída", healing: "curación", temphp: "puntos de golpe temporales" },
  allDamage: "todo el daño",
  bypass: "daño físico excepto el de {list}",
  bypasses: { mgc: "armas mágicas", sil: "armas de plata", ada: "armas de adamantina" },
  speeds: { fly: "vuelo", swim: "nado", climb: "trepar", burrow: "excavar" },
  hover: "levitar",
  senses: { darkvision: "visión en la oscuridad", blindsight: "visión ciega", tremorsense: "sentido sísmico", truesight: "visión verdadera" },
  telepathy: "telepatía",
  times: { action: ["{n} acción", "{n} acciones"], bonus: ["{n} acción adicional", "{n} acciones adicionales"],
    reaction: ["{n} reacción", "{n} reacciones"], special: "especial" },
  units: { turn: ["{n} turno", "{n} turnos"], round: ["{n} asalto", "{n} asaltos"], second: ["{n} segundo", "{n} segundos"],
    minute: ["{n} minuto", "{n} minutos"], hour: ["{n} hora", "{n} horas"], day: ["{n} día", "{n} días"],
    week: ["{n} semana", "{n} semanas"], month: ["{n} mes", "{n} meses"], year: ["{n} año", "{n} años"] },
  ranges: { self: "lanzador", touch: "toque", spec: "especial", any: "ilimitado" },
  durations: { inst: "instantáneo", disp: "hasta que se disipe", dstr: "hasta que se disipe o se active", perm: "permanente", spec: "especial" },
  melee: "Cuerpo a cuerpo",
  properties: { amm: "munición", fin: "sutil", hvy: "pesada", lgt: "ligera", lod: "recarga", rch: "gran alcance", spc: "especial", two: "a dos manos" },
  thrown: "arrojadiza {range}",
  twoHanded: "{name} (a dos manos)",
  halfOnSave: "la mitad si se supera",
  attackDice: "{f} a la tirada de ataque",
  attack: "Ataque", save: "Tirada de salvación", damageRoll: "Daño", healRoll: "Curación",
  ac: "CA", dc: "CD",
  abilities: { str: "Fuerza", dex: "Destreza", con: "Constitución", int: "Inteligencia", wis: "Sabiduría", cha: "Carisma" },
  coins: { pp: "ppt", gp: "po", ep: "pe", sp: "pp", cp: "pc" },
  consumed: "se consumen",
  partial: ["{max} por descanso largo, {n} recuperado tras un descanso corto", "{max} por descanso largo, {n} recuperados tras un descanso corto"],
  regain: ["{f} recuperado {when}", "{f} recuperados {when}"],
  regainAll: "Todos recuperados {when}",
  loseAll: "Todos perdidos {when}",
  recharge: "Recarga {f}",
  when: { sr: "tras un descanso corto", lr: "tras un descanso largo", day: "cada día", dawn: "al amanecer", dusk: "al anochecer",
    initiative: "al tirar iniciativa", turnStart: "al principio de su turno", turnEnd: "al final de su turno", turn: "en cada turno" },
  loose: "Encima",
  unidentified: "Objeto sin identificar",
  personality: { trait: "Rasgos de personalidad", ideal: "Ideales", bond: "Vínculos", flaw: "Defectos" },
  weapons: {},
};

const DE = {
  damage: { acid: "Säure", bludgeoning: "Wucht", cold: "Kälte", fire: "Feuer", force: "Energie", lightning: "Blitz", necrotic: "Nekrotisch",
    piercing: "Stich", poison: "Gift", psychic: "Psychisch", radiant: "Gleißend", slashing: "Hieb", thunder: "Schall",
    falling: "Sturz", healing: "Heilung", temphp: "temporäre Trefferpunkte" },
  allDamage: "jeder Schaden",
  bypass: "körperlicher Schaden außer durch {list}",
  bypasses: { mgc: "magische Waffen", sil: "versilberte Waffen", ada: "Waffen aus Adamant" },
  speeds: { fly: "Fliegen", swim: "Schwimmen", climb: "Klettern", burrow: "Graben" },
  hover: "schwebend",
  senses: { darkvision: "Dunkelsicht", blindsight: "Blindsicht", tremorsense: "Erschütterungssinn", truesight: "Wahrer Blick" },
  telepathy: "Telepathie",
  times: { action: ["{n} Aktion", "{n} Aktionen"], bonus: ["{n} Bonusaktion", "{n} Bonusaktionen"], reaction: ["{n} Reaktion", "{n} Reaktionen"],
    special: "besonders" },
  units: { turn: ["{n} Zug", "{n} Züge"], round: ["{n} Runde", "{n} Runden"], second: ["{n} Sekunde", "{n} Sekunden"],
    minute: ["{n} Minute", "{n} Minuten"], hour: ["{n} Stunde", "{n} Stunden"], day: ["{n} Tag", "{n} Tage"],
    week: ["{n} Woche", "{n} Wochen"], month: ["{n} Monat", "{n} Monate"], year: ["{n} Jahr", "{n} Jahre"] },
  ranges: { self: "selbst", touch: "Berührung", spec: "besonders", any: "unbegrenzt" },
  durations: { inst: "unmittelbar", disp: "bis der Zauber gebannt wird", dstr: "bis der Zauber gebannt oder ausgelöst wird", perm: "dauerhaft",
    spec: "besonders" },
  melee: "Nahkampf",
  properties: { amm: "Geschosse", fin: "Finesse", hvy: "schwer", lgt: "leicht", lod: "laden", rch: "weitreichend", spc: "besonders", two: "zweihändig" },
  thrown: "Wurfwaffe {range}",
  twoHanded: "{name} (zweihändig)",
  halfOnSave: "halbiert bei Erfolg",
  attackDice: "{f} auf den Angriffswurf",
  attack: "Angriff", save: "Rettungswurf", damageRoll: "Schaden", healRoll: "Heilung",
  ac: "RK", dc: "SG",
  abilities: { str: "Stärke", dex: "Geschicklichkeit", con: "Konstitution", int: "Intelligenz", wis: "Weisheit", cha: "Charisma" },
  coins: { pp: "PM", gp: "GM", ep: "EM", sp: "SM", cp: "KM" },
  consumed: "wird verbraucht",
  partial: ["{max} pro lange Rast, {n} nach einer kurzen Rast zurück", "{max} pro lange Rast, {n} nach einer kurzen Rast zurück"],
  regain: ["{f} {when} zurück", "{f} {when} zurück"],
  regainAll: "Alle {when} zurück",
  loseAll: "Alle {when} verloren",
  recharge: "Aufladung {f}",
  when: { sr: "nach einer kurzen Rast", lr: "nach einer langen Rast", day: "jeden Tag", dawn: "bei Tagesanbruch", dusk: "bei Abenddämmerung",
    initiative: "beim Initiativewurf", turnStart: "zu Beginn Ihres Zuges", turnEnd: "am Ende Ihres Zuges", turn: "in jedem Zug" },
  loose: "Am Körper",
  unidentified: "Nicht identifizierter Gegenstand",
  personality: { trait: "Persönlichkeitsmerkmale", ideal: "Ideale", bond: "Bindungen", flaw: "Makel" },
  weapons: { battleaxe: "Streitaxt", blowgun: "Blasrohr", club: "Knüppel", dagger: "Dolch", dart: "Wurfpfeil", flail: "Flegel", glaive: "Glefe",
    greataxe: "Zweihandaxt", greatclub: "Zweihandknüppel", greatsword: "Zweihandschwert", halberd: "Hellebarde", handaxe: "Beil",
    handcrossbow: "Handarmbrust", heavycrossbow: "Schwere Armbrust", javelin: "Wurfspeer", lance: "Lanze", lightcrossbow: "Leichte Armbrust",
    lighthammer: "Leichter Hammer", longbow: "Langbogen", longsword: "Langschwert", mace: "Streitkolben", maul: "Zweihandhammer",
    morningstar: "Morgenstern", musket: "Muskete", net: "Netz", pike: "Pike", pistol: "Pistole", quarterstaff: "Kampfstab", rapier: "Rapier",
    scimitar: "Krummsäbel", shortbow: "Kurzbogen", shortsword: "Kurzschwert", sickle: "Sichel", sling: "Schleuder", spear: "Speer",
    trident: "Dreizack", warhammer: "Kriegshammer", warpick: "Kriegspicke", whip: "Peitsche" },
};

const IT = {
  damage: { acid: "acido", bludgeoning: "contundente", cold: "freddo", fire: "fuoco", force: "forza", lightning: "fulmine", necrotic: "necrotico",
    piercing: "perforante", poison: "veleno", psychic: "psichico", radiant: "radioso", slashing: "tagliente", thunder: "tuono",
    falling: "caduta", healing: "cure", temphp: "punti ferita temporanei" },
  allDamage: "tutti i danni",
  bypass: "danni fisici tranne quelli di {list}",
  bypasses: { mgc: "armi magiche", sil: "armi argentate", ada: "armi di adamantio" },
  speeds: { fly: "volo", swim: "nuoto", climb: "scalata", burrow: "scavo" },
  hover: "fluttuare",
  senses: { darkvision: "scurovisione", blindsight: "vista cieca", tremorsense: "percezione tellurica", truesight: "vista pura" },
  telepathy: "telepatia",
  times: { action: ["{n} azione", "{n} azioni"], bonus: ["{n} azione bonus", "{n} azioni bonus"], reaction: ["{n} reazione", "{n} reazioni"],
    special: "speciale" },
  units: { turn: ["{n} turno", "{n} turni"], round: ["{n} round", "{n} round"], second: ["{n} secondo", "{n} secondi"],
    minute: ["{n} minuto", "{n} minuti"], hour: ["{n} ora", "{n} ore"], day: ["{n} giorno", "{n} giorni"],
    week: ["{n} settimana", "{n} settimane"], month: ["{n} mese", "{n} mesi"], year: ["{n} anno", "{n} anni"] },
  ranges: { self: "incantatore", touch: "contatto", spec: "speciale", any: "illimitata" },
  durations: { inst: "istantanea", disp: "finché non viene dissolto", dstr: "finché non viene dissolto o attivato", perm: "permanente", spec: "speciale" },
  melee: "Mischia",
  properties: { amm: "munizioni", fin: "accurata", hvy: "pesante", lgt: "leggera", lod: "ricarica", rch: "portata", spc: "speciale", two: "a due mani" },
  thrown: "da lancio {range}",
  twoHanded: "{name} (a due mani)",
  halfOnSave: "dimezzati se superato",
  attackDice: "{f} al tiro per colpire",
  attack: "Attacco", save: "Tiro salvezza", damageRoll: "Danni", healRoll: "Cure",
  ac: "CA", dc: "CD",
  abilities: { str: "Forza", dex: "Destrezza", con: "Costituzione", int: "Intelligenza", wis: "Saggezza", cha: "Carisma" },
  coins: { pp: "mp", gp: "mo", ep: "me", sp: "ma", cp: "mr" },
  consumed: "si consumano",
  partial: ["{max} per riposo lungo, {n} recuperato dopo un riposo breve", "{max} per riposo lungo, {n} recuperati dopo un riposo breve"],
  regain: ["{f} recuperato {when}", "{f} recuperati {when}"],
  regainAll: "Tutti recuperati {when}",
  loseAll: "Tutti persi {when}",
  recharge: "Ricarica {f}",
  when: { sr: "dopo un riposo breve", lr: "dopo un riposo lungo", day: "ogni giorno", dawn: "all’alba", dusk: "al crepuscolo",
    initiative: "quando si tira l’iniziativa", turnStart: "all’inizio del proprio turno", turnEnd: "alla fine del proprio turno", turn: "a ogni turno" },
  loose: "Addosso",
  unidentified: "Oggetto non identificato",
  personality: { trait: "Tratti caratteriali", ideal: "Ideali", bond: "Legami", flaw: "Difetti" },
  weapons: {},
};

const TABLES = Object.freeze({ fr: FR, en: EN, es: ES, de: DE, it: IT });

/** The words of one language; French, the site's own, for a language it does not have. */
export function labelsFor(locale) {
  return TABLES[locale] ?? FR;
}

/** The template with its `{name}` slots filled. */
export function fill(template, values) {
  return String(template ?? "").replace(/\{(\w+)\}/g, (slot, key) => (key in values ? String(values[key]) : slot));
}

/** The singular or the plural of a pair. French counts 0 and 1,5 as singular, the other languages only 1. */
export function plural(pair, count, locale) {
  if (!Array.isArray(pair)) return String(pair ?? "");
  const one = locale === "fr" ? Math.abs(count) < 2 : count === 1;
  return pair[one ? 0 : 1];
}

/**
 * The names an alignment goes by, lower case: the site's in the five languages, and the spellings the premade characters hold
 * (« True Neutral », « Neutral »). The alignment of a dnd5e character is free text.
 */
export const ALIGNMENT_NAMES = Object.freeze({
  lg: ["lawful good", "loyal bon", "legal bueno", "rechtschaffen gut", "legale buono"],
  ng: ["neutral good", "neutre bon", "neutral bueno", "neutral gut", "neutrale buono"],
  cg: ["chaotic good", "chaotique bon", "caótico bueno", "chaotisch gut", "caotico buono"],
  ln: ["lawful neutral", "loyal neutre", "legal neutral", "rechtschaffen neutral", "legale neutrale"],
  tn: ["true neutral", "neutral", "neutre", "neutre strict", "neutrale", "neutrale puro"],
  cn: ["chaotic neutral", "chaotique neutre", "caótico neutral", "chaotisch neutral", "caotico neutrale"],
  le: ["lawful evil", "loyal mauvais", "legal malvado", "rechtschaffen böse", "legale malvagio"],
  ne: ["neutral evil", "neutre mauvais", "neutral malvado", "neutral böse", "neutrale malvagio"],
  ce: ["chaotic evil", "chaotique mauvais", "caótico malvado", "chaotisch böse", "caotico malvagio"],
  unaligned: ["unaligned", "non aligné", "sans alignement", "sin alineamiento", "gesinnungslos", "senza allineamento"],
});
