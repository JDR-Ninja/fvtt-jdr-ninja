/**
 * Shared, system-agnostic half of the conversion: the optional portrait payload, the full sheet (full-sheet/) and
 * the whole request body. The per-system summary of the sheet lives in scripts/atlas/converters/<systemId>.js and is dispatched by
 * scripts/atlas/converters/index.js on `game.system.id`; `buildSheet` is re-exported from here so callers
 * keep one import surface.
 */

import { MODULE_ID, SUPPORTED_SYSTEMS, CONTRACT_VERSION, MAX_WRITE_BODY_BYTES, WRITE_BODY_HEADROOM_BYTES }
  from "./constants.js";
import { buildSheet } from "./converters/index.js";
import { FULL_SHEET_SYSTEMS, buildFullSheet, fullSheetFingerprintData } from "./full-sheet/index.js";
import { sha256Hex, hashText } from "../util/hash.js";
import { canonicalJson } from "./lore/canonical.js";

export { buildSheet };

const RASTER_MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

function arrayBufferToBase64(buffer) {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Reads actor.img and returns { hash, mime, base64 } for a raster portrait, or null when there is no
 * usable image (missing, a video/svg/data url, or a fetch failure). The caller decides whether the
 * hash changed vs the actor flag before including it.
 */
export async function buildPortrait(actor, { signal, timeoutMs = 15000 } = {}) {
  const img = actor.img;
  if (!img || img.startsWith("data:") || img.startsWith("icons/svg/")) return null;

  const ext = img.split("?")[0].split(".").pop()?.toLowerCase();
  const mime = RASTER_MIME[ext];
  if (!mime) return null; // not a raster image we can process

  try {
    const deadline = AbortSignal.timeout(timeoutMs);
    const res = await fetch(img, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    if (!res.ok) return null;
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength === 0) return null;
    const hash = await sha256Hex(buffer);
    return { hash, mime, base64: arrayBufferToBase64(buffer) };
  } catch {
    if (!signal?.aborted) console.warn(`${MODULE_ID} | could not read portrait for ${actor.name}`);
    return null;
  }
}

/**
 * The D&D edition a dnd5e Foundry world plays, sent as `rulesEdition`: `"2024"` when the system's `rulesVersion`
 * setting is `"modern"`, `"2014"` when it is `"legacy"` or the setting does not exist (an older release). Other
 * systems send nothing (`undefined`).
 */
export function rulesEdition(systemId = game.system?.id) {
  if (systemId !== "dnd5e") return undefined;
  try {
    return game.settings.get("dnd5e", "rulesVersion") === "modern" ? "2024" : "2014";
  } catch {
    return "2014"; // `game.settings.get` throws for a setting that is not registered
  }
}

/**
 * The summary half of the request body of a push/create, with no portrait and no full sheet. The body names its system twice: `systemSlug` is
 * the Atlas RPG module the sheet targets (from SUPPORTED_SYSTEMS) and `sourceSystemId` the Foundry
 * `game.system.id` it was read from; the server rejects a pair that does not match its registry
 * (VALIDATION_FAILED / SYSTEM_MISMATCH).
 */
export function buildSheetPayload(actor) {
  const systemId = game.system.id;
  const system = SUPPORTED_SYSTEMS[systemId];
  if (!system) {
    // Unreachable behind the runtime guard; a clear error beats a TypeError on `.atlasSlug`.
    throw new Error(`${MODULE_ID} | unsupported game system "${systemId}"`);
  }

  const payload = {
    systemSlug: system.atlasSlug,
    sourceSystemId: systemId,
    sourceSystemVersion: game.system.version,
    rpgData: buildSheet(actor, systemId),
  };
  const edition = rulesEdition(systemId);
  if (edition) payload.rulesEdition = edition;
  return payload;
}

/**
 * The fingerprint of an actor's sheet as it stands now: a hash of the canonical JSON of what a push sends without the portrait,
 * the one-off fields (`name`, `markClaimable`, `takeOver`), the system's version (a system update alone must not mark every
 * character as changed; a sheet it really changes shows in its values) and the state of play of the full sheet. It is kept on
 * the actor's link at each successful push or creation and compared with the sheet later, which is how « Fiche modifiée » is
 * known. A system without a full sheet keeps the fingerprint module 0.7.0 wrote; for the others it differs once, and the push
 * that follows is the one that creates the play sheet.
 */
export function sheetFingerprint(actor, payload = buildSheetPayload(actor)) {
  const { systemSlug, sourceSystemId, rulesEdition: edition, rpgData } = payload;
  return hashText(canonicalJson({ systemSlug, sourceSystemId, rulesEdition: edition ?? null, rpgData,
    ...(FULL_SHEET_SYSTEMS.includes(sourceSystemId) ? { fullSheet: fullSheetFingerprintData(actor, sourceSystemId) } : {}) }));
}

/**
 * Everything a push/create sends and has to remember: `{ payload, sheetHash, fullSheet }`. `payload` is the summary, the
 * full sheet of a system that has one, and the portrait* fields ONLY when the portrait changed vs `previousPortraitHash`
 * (module-side dedup, layer 1). `readLocale` gives the language of the full sheet's printed words. `fullSheet` is null for a
 * system without one, else `{ warnings, blocked }`: a full sheet that cannot be built is left out and never stops the summary.
 */
export async function buildPayload(actor, { previousPortraitHash = null, signal, readLocale = () => undefined } = {}) {
  const payload = buildSheetPayload(actor);
  // Taken before anything is waited for: a sheet edited while this one is being sent then reads as changed.
  const sheetHash = sheetFingerprint(actor, payload);
  let fullSheet = null;
  if (FULL_SHEET_SYSTEMS.includes(payload.sourceSystemId)) {
    const built = await buildFullSheet(actor, { locale: await readLocale(), systemId: payload.sourceSystemId });
    if (built.fullSheet) payload.fullSheet = built.fullSheet;
    fullSheet = { warnings: built.warnings, blocked: built.blocked };
  }
  const portrait = await buildPortrait(actor, { signal });
  if (portrait && portrait.hash !== previousPortraitHash) {
    payload.portraitHash = portrait.hash;
    payload.portraitMime = portrait.mime;
    payload.portraitBase64 = portrait.base64;
  }

  return { payload, sheetHash, fullSheet };
}

/** The exact object api.js posts for a push/create payload. */
export function writeBody(payload) {
  return { contractVersion: CONTRACT_VERSION, ...payload };
}

/** UTF-8 size of the JSON the API client sends for this payload (same object, same serializer). */
export function writeBodyBytes(payload) {
  return new TextEncoder().encode(JSON.stringify(writeBody(payload))).length;
}

/** The largest portrait image, in whole MiB, that fits under the cap beside `payload` (base64 grows it by 4/3). */
export function portraitLimitMegabytes(payload = {}) {
  return Math.floor((MAX_WRITE_BODY_BYTES - WRITE_BODY_HEADROOM_BYTES - writeBodyBytes(payload)) * 3 / 4 / (1024 * 1024));
}

/**
 * Removes the portrait from a finished push/create payload (name and claimable flag included) when
 * the request would exceed the server's body cap, measured on the real JSON body with headroom. Over
 * the cap the server refuses the whole request without its envelope, so the sheet would not sync
 * either. The portrait goes and the full sheet stays: without an image, the body is always under the cap. The caller tells the GM and keeps the previous portrait hash, so a lighter image is sent on
 * a later sync. Returns true when the portrait was removed.
 */
export function dropOversizedPortrait(payload) {
  if (!payload.portraitBase64) return false;
  if (writeBodyBytes(payload) <= MAX_WRITE_BODY_BYTES - WRITE_BODY_HEADROOM_BYTES) return false;
  delete payload.portraitHash;
  delete payload.portraitMime;
  delete payload.portraitBase64;
  return true;
}
