// Shared vocabulary of the article converters (Atlas document <-> Foundry journal page).
// Pure data: no Foundry global, no DOM global.

/** Defaults of the attributes the converters leave out when writing and fill in when reading. */
export const DEFAULTS = Object.freeze({
  textAlign: "left",
  calloutVariant: "info",
  secretAudience: "gm",
  factBoxVariant: "neutral",
  boxKind: "aside",
  boxFrame: "card",
  boxTone: "neutral",
  boxAlign: "full",
  boxWidth: "column"
});

export const ALLOWED = Object.freeze({
  calloutVariant: ["info", "tip", "warning", "danger", "neutral", "mystic"],
  factBoxVariant: ["neutral", "world", "campaign", "danger", "mystic"],
  boxKind: ["aside", "readAloud", "handout"],
  boxFrame: ["card", "band", "rule", "double", "ghost"],
  boxTone: ["neutral", "gold", "info", "tip", "warning", "danger", "mystic"],
  boxAlign: ["full", "left", "right"],
  boxWidth: ["column", "wide"]
});

export const ICON_PATTERN = /^[a-z0-9-]{1,48}$/;
export const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Block nodes the converters carry as an opaque payload. */
export const PROTECTED_BLOCKS = Object.freeze(["image", "youtube", "tableOfContents", "atlasMapView"]);
/** Inline nodes the converters carry as an opaque payload. */
export const PROTECTED_INLINES = Object.freeze(["playerCharacterMention", "sessionMention", "arcMention", "npcMention"]);

export const LIMITS = Object.freeze({
  title: 120,
  factBoxSubtitle: 180,
  factBoxRows: 24,
  factBoxLabel: 80,
  factBoxValue: 300,
  referenceSource: 500,
  referenceLabel: 200,
  documentBytes: 1024 * 1024,
  headingMax: 3
});

/** Stable codes returned by the converters. The window turns each into one sentence (see the report of lot M2). */
export const WARNING = Object.freeze({
  imageDropped: "imageDropped",
  mediaDropped: "mediaDropped",
  nonTextPages: "nonTextPages",
  pagesMerged: "pagesMerged"
});

export const REFUSAL = Object.freeze({
  secretNotAllowed: "secretNotAllowed",
  factBoxTitleMissing: "factBoxTitleMissing",
  factBoxEmpty: "factBoxEmpty",
  factBoxTooLong: "factBoxTooLong",
  boxInBox: "boxInBox",
  titleTooLong: "titleTooLong",
  documentTooLarge: "documentTooLarge",
  payloadDamaged: "payloadDamaged",
  referenceTooLong: "referenceTooLong"
});

/** Raised by `toHtml` for a node it does not know: writing nothing would delete content on the next push. */
export class ConversionError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ConversionError";
    this.code = code;
  }
}
