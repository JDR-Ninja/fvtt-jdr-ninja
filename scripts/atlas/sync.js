/**
 * Orchestration: glue the converter, the HTTP client and the actor flags together for the two write
 * paths (push an already-linked actor, create-on-sync an unlinked one). Each function returns the API
 * result envelope ({ ok, status, body }, plus `portraitNotice` when a too-large portrait was left out
 * of the request and `playSheet`, what the GM has to know about the full sheet) and writes the flags back on success.
 */

import { MODULE_ID, SETTINGS } from "../constants.js";

import { STATUS, PORTRAIT_OUTCOME, localizeStatus, localizeValidationError, formatRetryDelay, isSyncableActor } from "./constants.js";
import { AtlasApi } from "./api.js";
import { buildPayload, dropOversizedPortrait, portraitLimitMegabytes } from "./converter.js";
import { playSheetOutcome, playSheetNotice, keepNotice } from "./full-sheet/remarks.js";
import { sheetLocale } from "./sheet-locale.js";
import { getLink, setLink, markSynced } from "./flags.js";
import { atlasAccess, connectionStamp, canContinue, watchAtlasOperation } from "./availability.js";

const pendingActors = new Set();

/** `result.portraitNotice` when the portrait was left out of a request because it was too large. */
export const PORTRAIT_NOTICE = { TOO_LARGE: "TOO_LARGE" };

/**
 * The portrait hash to record after a successful write: the one sent, when Atlas answered for that image
 * (it stored it, already had it, e.g. after linking to a character synced from this actor before, or kept
 * its own portrait and ignored Foundry's). Later pushes then stop sending the image.
 * Without a portrait in the request, or when Atlas skipped or failed it, the previous hash stays.
 */
function syncedPortraitHash(result, payload) {
  if (!payload.portraitHash) return undefined;
  return [PORTRAIT_OUTCOME.UPDATED, PORTRAIT_OUTCOME.UNCHANGED, PORTRAIT_OUTCOME.KEPT_ON_SITE].includes(result.body?.portrait)
    ? payload.portraitHash : undefined;
}

/**
 * What a write adds to its result, without touching the shared access/guard objects: the portrait left out (with the size
 * that would have fitted beside this sheet) and what the GM has to know about the full sheet.
 */
function withNotices(result, { payload, portraitTooLarge, playSheet }) {
  return { ...result, ...(portraitTooLarge ? { portraitNotice: PORTRAIT_NOTICE.TOO_LARGE, portraitLimit: portraitLimitMegabytes(payload) } : {}),
    ...(playSheet ? { playSheet } : {}) };
}

/**
 * The language of the full sheet, with at most one request when none is known: a page of one character of any campaign of
 * the world, since the answer is the GM's own setting. The character's campaign first, then the one chosen in the window;
 * only without either is the character looked up.
 */
function readSheetLocale({ campaignId, atlasCharacterId, signal }) {
  return () => sheetLocale(async () => {
    let campaign = campaignId || game.settings.get(MODULE_ID, SETTINGS.atlasCampaignId);
    if (!campaign && atlasCharacterId) campaign = (await AtlasApi.lookup([atlasCharacterId])).body?.items?.[0]?.campaignId;
    if (campaign && !signal.aborted) await AtlasApi.characters(campaign, { pageSize: 1, signal });
  });
}

/** Keeps on the link what a successful write has to remember, and gives what the GM has to know about the full sheet. */
async function recordWrite(actor, result, { payload, sheetHash, fullSheet }) {
  const outcome = playSheetOutcome(fullSheet, result.body.fullSheet);
  await markSynced(actor, {
    syncedAtUtc: result.body.syncedAtUtc ?? new Date().toISOString(),
    portraitHash: syncedPortraitHash(result, payload),
    sheetHash,
    fullSheetRequired: outcome?.required,
  });
  const notice = playSheetNotice(outcome, actor);
  keepNotice(actor, notice);
  // The codes and the paths, for a report: the GM reads neither.
  if (notice) console.warn(`${MODULE_ID} | play sheet of ${actor.name}`, outcome);
  return notice;
}

/**
 * A character managed on the site is never pushed by a routine sync, and the push that follows a link the GM just
 * confirmed (`takeOver`) is the one way to switch it to Foundry. Said before any request leaves.
 */
function managedOnSiteBlock(managedBy, takeOver) {
  return managedBy === "site" && takeOver !== true
    ? { ok: false, status: STATUS.CHARACTER_MANAGED_ON_SITE, body: {} } : null;
}

async function withActor(actor, action) {
  const access = atlasAccess();
  if (!access.ok) return access;
  if (!isSyncableActor(actor)) return { ok: false, status: STATUS.CHARACTER_NOT_FOUND, body: {} };
  if (pendingActors.has(actor.id)) return { ok: false, status: STATUS.SYNC_IN_PROGRESS, body: {} };
  pendingActors.add(actor.id);
  const controller = new AbortController();
  const finish = watchAtlasOperation(controller);
  try { return await action(connectionStamp(), controller.signal); }
  finally { pendingActors.delete(actor.id); finish(); }
}

/**
 * Pushes a linked actor's sheet (+ portrait if changed and small enough) into its Atlas PC.
 * `managedBy` is what the character list or the lookup said (`"foundry"` or `"site"`): a character managed on the site
 * is refused here without a request (`CHARACTER_MANAGED_ON_SITE`) unless `takeOver` is true, which only the push that
 * follows a link the GM just confirmed sets. The site answers the same 409 when it is asked anyway.
 * `settle` runs the request through the quick lane's pace (`createTransport(...).call`): a window that sends several
 * characters passes it, so a ticket is waited out before the link is marked synced. The default sends the request as it is.
 * `campaignId` is the campaign of the Atlas character, when the caller knows it.
 */
export async function pushActor(actor, { managedBy, takeOver = false, campaignId, settle = send => send() } = {}) {
  return withActor(actor, async (stamp, signal) => {
    const link = getLink(actor);
    if (!link?.atlasCharacterId) {
      return { ok: false, status: STATUS.CHARACTER_NOT_FOUND, body: {} };
    }
    const blocked = managedOnSiteBlock(managedBy, takeOver);
    if (blocked) return blocked;

    const write = await buildPayload(actor, { previousPortraitHash: link.portraitHash, signal,
      readLocale: readSheetLocale({ campaignId, atlasCharacterId: link.atlasCharacterId, signal }) });
    const { payload } = write;
    if (takeOver === true) payload.takeOver = true;
    const portraitTooLarge = dropOversizedPortrait(payload);
    const ready = canContinue(stamp);
    if (!ready.ok) return ready;
    const result = await settle(() => AtlasApi.push(link.atlasCharacterId, payload));

    let playSheet = null;
    if (result.ok) {
      const current = canContinue(stamp);
      if (!current.ok) return current;
      playSheet = await recordWrite(actor, result, write);
    }
    return withNotices(result, { payload, portraitTooLarge, playSheet });
  });
}

/** Creates a new Atlas PC from an unlinked actor, then links the actor to it. `settle` is the quick lane's pace, as for `pushActor`. */
export async function createActor(actor, campaignId, markCreatedAsClaimable, { settle = send => send() } = {}) {
  return withActor(actor, async (stamp, signal) => {
    const write = await buildPayload(actor, { previousPortraitHash: null, signal, readLocale: readSheetLocale({ campaignId, signal }) });
    const { payload } = write;
    payload.name = actor.name;
    payload.markClaimable = Boolean(markCreatedAsClaimable);
    const portraitTooLarge = dropOversizedPortrait(payload);

    const ready = canContinue(stamp);
    if (!ready.ok) return ready;
    const result = await settle(() => AtlasApi.create(campaignId, payload));

    let playSheet = null;
    if (result.ok && result.body.id) {
      const current = canContinue(stamp);
      if (!current.ok) return current;
      await setLink(actor, result.body.id);
      playSheet = await recordWrite(actor, result, write);
    }
    return withNotices(result, { payload, portraitTooLarge, playSheet });
  });
}

/**
 * The localized warning for a portrait left out of a successful sync, or null. The sheet itself
 * synced, so this comes in addition to the success message, never instead of it.
 */
export function portraitMessage(result) {
  if (!result?.ok || result.portraitNotice !== PORTRAIT_NOTICE.TOO_LARGE) return null;
  return game.i18n.format("JDRNINJA.atlas.notify.portraitTooLarge", { size: Math.max(1, result.portraitLimit ?? portraitLimitMegabytes()) });
}

/**
 * The localized, user-facing message for a failed API result: rate-limit-aware, and specific for
 * the validation failures the GM can act on (a wrong game system, a sheet over the server cap, a
 * body the server could not read); any other error code keeps the generic status string.
 */
export function resultMessage(result) {
  // Rate limited: the server tells us the cooldown remaining, so say when to retry.
  if (result.status === STATUS.RATE_LIMITED && result.body?.retryAfterSeconds > 0) {
    return game.i18n.format("JDRNINJA.atlas.status.RATE_LIMITED_RETRY", {
      delay: formatRetryDelay(result.body.retryAfterSeconds),
    });
  }
  // Validation failed: the body carries `errors: [{ code, path }]`; the first code names the cause.
  if (result.status === STATUS.VALIDATION_FAILED) {
    const specific = localizeValidationError(result.body?.errors?.[0]?.code);
    if (specific) return specific;
  }
  return localizeStatus(result.status);
}

/**
 * Surfaces an API result to the user as a localized notification, plus a portrait left out and what there is to know about
 * the full sheet. The list of remarks stays in the sync window: the notification says where.
 */
export function notify(result, successKey = "JDRNINJA.atlas.notify.synced") {
  if (result.ok) {
    ui.notifications.info(game.i18n.localize(successKey));
    const portrait = portraitMessage(result);
    if (portrait) ui.notifications.warn(portrait);
    if (result.playSheet) {
      const { level, line, remarks } = result.playSheet;
      ui.notifications[level === "info" ? "info" : "warn"](remarks.length ? `${line} ${game.i18n.localize("JDRNINJA.sync.playSheet.where")}` : line);
    }
    return;
  }
  ui.notifications.warn(resultMessage(result));
}
