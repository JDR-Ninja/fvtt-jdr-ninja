export const MODULE_ID = "jdr-ninja";
export const I18N = "JDRNINJA";
export const DEFAULT_ORIGIN = "https://www.jdr.ninja";
export const SETTINGS = Object.freeze({
  accountOrigin: "accountOrigin",
  accountToken: "accountToken",
  atlasEnabled: "atlasEnabled",
  atlasWorldId: "atlasWorldId",
  atlasCampaignId: "atlasCampaignId",
  atlasMarkClaimable: "atlasMarkClaimable",
  atlasExclusions: "atlasExclusions",
  atlasIncludeSecrets: "atlasIncludeSecrets",
  atlasNewArticleAccess: "atlasNewArticleAccess",
  atlasLiveJobId: "atlasLiveJobId",
  atlasAccountNotice: "atlasAccountNotice",
  atlasSheetLocale: "atlasSheetLocale",
  overlayEnabled: "overlayEnabled",
  overlayForwardFilter: "overlayForwardFilter",
  overlayCardHoldSeconds: "overlayCardHoldSeconds",
  overlayTableCommandsEnabled: "overlayTableCommandsEnabled",
  overlayLastSuccessAt: "overlayLastSuccessAt",
  overlayLastErrorAt: "overlayLastErrorAt",
  overlayLastError: "overlayLastError",
  streamDeckEnabled: "streamDeckEnabled",
  streamDeckUrl: "streamDeckUrl",
  streamDeckKey: "streamDeckKey",
  creaturesEnabled: "creaturesEnabled",
});
export const ENDPOINTS = Object.freeze({
  authorize: "/api/foundry/v1/device/authorize",
  poll: "/api/foundry/v1/device/token",
  account: "/api/foundry/v1/overlay/diagnostics",
  whoami: "/api/foundry/v1/atlas/whoami",
  worlds: "/api/foundry/v1/atlas/worlds",
});

/** The states of a new article on the site that the GM may choose for what Foundry sends (the site's access values). */
export const NEW_ARTICLE_ACCESS = Object.freeze(["draft", "members", "public", "gmSecret"]);
/** The shape of the exclusions setting: article types and single articles left out of the sync. */
export const emptyExclusions = () => ({ types: [], articles: [] });
