/**
 * Shared constants for Atlas Character Sync.
 */

import { MODULE_ID, SETTINGS as ROOT_SETTINGS } from "../constants.js";
export { MODULE_ID };
export const LEGACY_MODULE_ID = "jdr-ninja-atlas-sync";

/**
 * The game systems this module can sync, keyed by Foundry `game.system.id`. Per entry: `min` is the
 * lowest system version whose data paths the matching converter was checked against (older → the
 * guard reports tooOld), `atlasSlug` is the Atlas RPG module the sheet is validated and stored under
 * (sent as `systemSlug`, alongside `sourceSystemId` = the key), and the optional `actorTypes` lists
 * the Foundry actor types that are player characters for that system and can sync (default
 * `["character"]`; see `isSyncableActor`). The guard (system-guard.js), the
 * converter dispatch (converters/index.js) and the payload (converter.js) all read this table, so
 * adding a system is one entry here + one converter file. tor2e's floor is the first release built
 * on Foundry data models (6.0.0); pf2e's is the last data-path move its converter reads (speeds at
 * `system.movement.speeds`, 7.5.0); sf2e's is the first release that can host a V14 module at all
 * (1.0.0), every path predating it; wfrp4e's is the first V13 line of that system (its data
 * migration has not moved since the V12 line; paths checked against 9.6.4); daggerheart's and
 * fallout's are their first V14 releases (2.0.0, paths checked against 2.0.0 and 2.10.7; 11.17.0,
 * paths unchanged in 11.17.1); mgt2's is the release the converter was checked against (0.2.18).
 */
export const SUPPORTED_SYSTEMS = {
  dnd5e: { min: "3.0.0", atlasSlug: "dnd5e-compatible" },
  tor2e: { min: "6.0.0", atlasSlug: "tor2e-compatible" },
  pf2e: { min: "7.5.0", atlasSlug: "pf2e-compatible" },
  sf2e: { min: "1.0.0", atlasSlug: "sf2e-compatible" },
  wfrp4e: { min: "9.0.0", atlasSlug: "wfrp4e-compatible" },
  daggerheart: { min: "2.0.0", atlasSlug: "daggerheart-compatible" },
  // Fallout player characters are `character` actors, and Mister Handy PCs `robot` ones.
  fallout: { min: "11.17.0", atlasSlug: "fallout-compatible", actorTypes: ["character", "robot"] },
  // The owner's own system: `character` actors only (no `npc`, no `robot`).
  mgt2: { min: "0.2.18", atlasSlug: "mgt2-compatible" },
};

/** The supported system ids as one readable list, for the guard messages ("dnd5e, wfrp4e"). */
export function supportedSystemIds() {
  return Object.keys(SUPPORTED_SYSTEMS).join(", ");
}

/** The actor types a system syncs when its SUPPORTED_SYSTEMS entry has no `actorTypes`. */
const DEFAULT_ACTOR_TYPES = ["character"];

/** The actor types the given system (default: the active one) can sync. */
export function syncableActorTypes(systemId = globalThis.game?.system?.id) {
  const types = Object.hasOwn(SUPPORTED_SYSTEMS, systemId) ? SUPPORTED_SYSTEMS[systemId].actorTypes : undefined;
  return Array.isArray(types) && types.length > 0 ? types : DEFAULT_ACTOR_TYPES;
}

/**
 * True when `actor` is a player-character actor the active system can sync: its type is in the
 * system's `actorTypes`. Every sync entry point (context menu, window, push/create) asks this instead
 * of comparing `actor.type` to "character", so a system with another player-character type (a
 * robot, say) is a one-line entry in SUPPORTED_SYSTEMS.
 */
export function isSyncableActor(actor, systemId = globalThis.game?.system?.id) {
  return syncableActorTypes(systemId).includes(actor?.type);
}

/**
 * World-scope settings keys. Atlas has no credential setting: its requests use the account's token and address (the
 * client settings `accountToken` and `accountOrigin`), and the Atlas world they write to is `worldId`.
 */
export const SETTINGS = {
  worldId: ROOT_SETTINGS.atlasWorldId,
  campaignId: ROOT_SETTINGS.atlasCampaignId,
  markCreatedAsClaimable: ROOT_SETTINGS.atlasMarkClaimable,
  exclusions: ROOT_SETTINGS.atlasExclusions,
  includeSecrets: ROOT_SETTINGS.atlasIncludeSecrets,
  newArticleAccess: ROOT_SETTINGS.atlasNewArticleAccess,
  liveJobId: ROOT_SETTINGS.atlasLiveJobId,
};

/** Path of the actor flag bag that links an actor to its Atlas PC. */
export const FLAG_LINK = "atlasLink";

/** The `contractVersion` of the Atlas envelope, and the one every push/create/lookup body carries. */
export const CONTRACT_VERSION = 2;

/** The most character ids one lookup request may carry; the window splits a longer list. */
export const LOOKUP_BATCH = 200;

/**
 * The Atlas API accepts push/create bodies up to 3 MiB. A larger body may be refused
 * without an Atlas JSON envelope.
 */
export const MAX_WRITE_BODY_BYTES = 3 * 1024 * 1024;

/** Headroom kept under MAX_WRITE_BODY_BYTES, so a body measured just under the cap is never refused. */
export const WRITE_BODY_HEADROOM_BYTES = 64 * 1024;

/**
 * The API's `portrait` outcomes of a successful push/create that settle the image whose hash was sent.
 * Each one means Atlas has answered for that image: it stored it (UPDATED), it already had it (UNCHANGED),
 * or the character's portrait is chosen on the site and Atlas ignored the image (KEPT_ON_SITE).
 */
export const PORTRAIT_OUTCOME = {
  UPDATED: "updated",
  UNCHANGED: "unchanged",
  KEPT_ON_SITE: "kept_on_site",
};

/**
 * Machine status codes the GM can be told about. The module owns the localized string for each
 * (see lang/*.json `JDRNINJA.atlas.status.<CODE>`, or `STATUS_TEXT` below); the server never localizes. Some come
 * from the server's envelope (the API contract's table); the others are set by the module itself, for a request that
 * never reached the server or came back without the envelope (NETWORK_ERROR, REQUEST_TOO_LARGE, SERVER_ERROR) and for
 * its own guards. The codes of the article sync that are not sentences (they are states or follow-ups) are in
 * `SYNC_STATUS`.
 */
export const STATUS = {
  OK: "OK",
  INVALID_TOKEN: "INVALID_TOKEN",
  WRONG_DEVICE_KIND: "WRONG_DEVICE_KIND",
  TIER_REQUIRED: "TIER_REQUIRED",
  WORLD_NOT_FOUND: "WORLD_NOT_FOUND",
  CAMPAIGN_NOT_FOUND: "CAMPAIGN_NOT_FOUND",
  CHARACTER_NOT_FOUND: "CHARACTER_NOT_FOUND",
  CHARACTER_MANAGED_ON_SITE: "CHARACTER_MANAGED_ON_SITE",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  SECRET_NOT_ALLOWED: "SECRET_NOT_ALLOWED",
  LIMIT_REACHED: "LIMIT_REACHED",
  MODULE_OUTDATED: "MODULE_OUTDATED",
  TOO_MANY_REQUESTS: "TOO_MANY_REQUESTS",
  NETWORK_ERROR: "NETWORK_ERROR",
  REQUEST_TOO_LARGE: "REQUEST_TOO_LARGE",
  SERVER_ERROR: "SERVER_ERROR",
  INTEGRATION_DISABLED: "INTEGRATION_DISABLED",
  LEGACY_MODULE_ACTIVE: "LEGACY_MODULE_ACTIVE",
  GM_REQUIRED: "GM_REQUIRED",
  OPERATION_CANCELLED: "OPERATION_CANCELLED",
  SYNC_IN_PROGRESS: "SYNC_IN_PROGRESS",
  /** Set by the module: no Atlas world is chosen yet for this Foundry world. */
  WORLD_REQUIRED: "WORLD_REQUIRED",
  /** Set by the module: the account owns no Atlas world. */
  NO_WORLD: "NO_WORLD",
};

/**
 * The codes of the 0.7.0 contract that the article sync reads as states or follow-ups, not as sentences of
 * `atlas.status`: the engine (not this lot) decides what each does. They pass through `atlasRequest` unchanged.
 */
export const SYNC_STATUS = {
  UNCHANGED: "UNCHANGED",
  QUEUED: "QUEUED",
  ARTICLE_NOT_FOUND: "ARTICLE_NOT_FOUND",
  ARTICLE_CONFLICT: "ARTICLE_CONFLICT",
  WORLD_READ_ONLY: "WORLD_READ_ONLY",
  JOB_ALREADY_RUNNING: "JOB_ALREADY_RUNNING",
  BULK_COOLDOWN: "BULK_COOLDOWN",
};

/**
 * A status whose sentence is an existing string of another group, so no `atlas.status.<CODE>` twin exists. An
 * unknown world and a world the account does not own are one answer (no existence leak): it reads as the owner rule.
 */
export const STATUS_TEXT = Object.freeze({
  MODULE_OUTDATED: "JDRNINJA.status.moduleOutdated",
  WORLD_NOT_FOUND: "JDRNINJA.sync.blocked.notOwner",
  NO_WORLD: "JDRNINJA.sync.noWorld",
  WORLD_REQUIRED: "JDRNINJA.sync.header.pickWorld",
  WRONG_DEVICE_KIND: "JDRNINJA.notice.reconnectAccount",
  CHARACTER_MANAGED_ON_SITE: "JDRNINJA.sync.characters.managedOnSiteHint",
  SECRET_NOT_ALLOWED: "JDRNINJA.sync.refusal.secretNotAllowed",
  TOO_LARGE: "JDRNINJA.atlas.error.TOO_LARGE",
  JOB_ALREADY_RUNNING: "JDRNINJA.sync.job.pill",
});

/** Localizes an API status code via the module's lang files. */
export function localizeStatus(code) {
  const key = STATUS_TEXT[code] ?? `JDRNINJA.atlas.status.${code}`;
  const translated = game.i18n.localize(key);
  // Fall back to a generic message if a new server code has no string yet.
  return translated === key ? game.i18n.localize("JDRNINJA.atlas.status.UNKNOWN") : translated;
}

/**
 * The `errors[].code` values of a VALIDATION_FAILED response the module has a specific string for
 * (`JDRNINJA.atlas.error.<CODE>`). The server also sends REQUIRED and VALIDATION_FAILED itself
 * as codes; those keep the generic status string, like any code added server-side later.
 */
export const VALIDATION_ERROR = {
  SYSTEM_MISMATCH: "SYSTEM_MISMATCH",
  TOO_LARGE: "TOO_LARGE",
  MALFORMED_BODY: "MALFORMED_BODY",
};

/**
 * Localizes the first error code of a VALIDATION_FAILED result, or returns null when the code is
 * not one of VALIDATION_ERROR (or its string is missing), so the caller falls back to the generic
 * status message.
 */
export function localizeValidationError(code) {
  if (typeof code !== "string" || !Object.hasOwn(VALIDATION_ERROR, code)) return null;
  const key = `JDRNINJA.atlas.error.${code}`;
  const translated = game.i18n.localize(key);
  return translated === key ? null : translated;
}

/** Humanizes a cooldown (seconds) into a compact "23 h 5 min" style string for the retry hint. */
export function formatRetryDelay(totalSeconds) {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const u = (unit) => game.i18n.localize(`JDRNINJA.atlas.time.${unit}`);
  const parts = [];
  if (h > 0) parts.push(`${h} ${u("hours")}`);
  if (m > 0) parts.push(`${m} ${u("minutes")}`);
  // Under a minute (or an exact hour with no minutes left): show seconds so it is never empty.
  if (parts.length === 0) parts.push(`${s % 60} ${u("seconds")}`);
  return parts.join(" ");
}
