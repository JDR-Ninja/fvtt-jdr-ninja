// Test helper (not a test): what a suite about the pushes needs so that it depends on no system's real converter and on no
// request for the site's language.

import { useFullSheetConverters } from "../scripts/atlas/full-sheet/index.js";
import { rememberSheetLocale, resetSheetLocale } from "../scripts/atlas/sheet-locale.js";

/** A converter that reads a few fields: `system.label` and the items' descriptions are the sheet, `system.wounds` is the state of play. */
export const stubConverter = system => ({
  system,
  build: (actor, ctx) => ({
    ...(system === "dnd5e" ? { edition: "2024" } : {}),
    identity: { label: actor.system?.label ?? "" },
    features: [...actor.items ?? []].map(item => ({ ext: item.id, name: item.name, text: ctx.text(item.description, { ref: item.id }) })),
    state: { wounds: actor.system?.wounds ?? 0 }
  })
});

export const stubConverters = (overrides = {}) =>
  Object.fromEntries(["dnd5e", "daggerheart", "pf2e", "sf2e", "mgt2"].map(id => [id, { ...stubConverter(id), ...overrides[id] }]));

/** The stub converters, and the site's language known for the account of the suite's `game.settings` (none when null). */
export function stubFullSheets({ locale = "fr", overrides } = {}) {
  useFullSheetConverters(stubConverters(overrides));
  resetSheetLocale();
  if (locale) void rememberSheetLocale(locale);
  else void globalThis.game.settings.set("jdr-ninja", "atlasSheetLocale", {});
}
