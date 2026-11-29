// The flag a journal carries when it is linked to an Atlas article (`flags["jdr-ninja"].atlasArticle`).
// Pure functions: no Foundry global.
//
//   atlasEntryId, atlasWorldId   the article and its Atlas world
//   baseRowVersion               the article's version number at the last sync (null: unknown, e.g. a journal just linked by hand)
//   baseHash                     the fingerprint of the journal, converted to the Atlas shape, at the last sync (null: unknown)
//   syncedAtUtc                  when the last sync wrote this flag
//   access, entryType            what the site said at the last sync (kept so a delta that does not carry them can re-apply them)
//   hasGmSecret                  the article's document holds a `gm` secret block (the journal is GM only while secrets are included)
//   secretsIncluded              how the journal was pulled, so one pulled without secrets is never mistaken for one whose secrets were deleted

export function normalizeLink(raw) {
  if (!raw || typeof raw !== "object" || !raw.atlasEntryId) return null;
  const version = Number(raw.baseRowVersion);
  return {
    atlasEntryId: String(raw.atlasEntryId), atlasWorldId: String(raw.atlasWorldId ?? ""),
    baseRowVersion: raw.baseRowVersion == null || !Number.isFinite(version) ? null : version,
    baseHash: raw.baseHash ? String(raw.baseHash) : null,
    syncedAtUtc: raw.syncedAtUtc ?? null,
    access: raw.access ?? null, entryType: raw.entryType ?? null,
    hasGmSecret: raw.hasGmSecret === true, secretsIncluded: raw.secretsIncluded === true
  };
}

/** A complete link: every key present, so a merge of the flag object never keeps a stale key. */
export function makeLink({ atlasEntryId, atlasWorldId, baseRowVersion = null, baseHash = null, syncedAtUtc = null,
  access = null, entryType = null, hasGmSecret = false, secretsIncluded = false }) {
  return normalizeLink({ atlasEntryId, atlasWorldId, baseRowVersion, baseHash, syncedAtUtc, access, entryType, hasGmSecret, secretsIncluded });
}

/** The link of a journal snapshot for this Atlas world, or null (not linked, or linked to another Atlas world). */
export function linkForWorld(journal, worldId) {
  const link = normalizeLink(journal?.link);
  return link && link.atlasWorldId === worldId ? link : null;
}
