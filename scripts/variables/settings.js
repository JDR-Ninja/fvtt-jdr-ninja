import { MODULE_ID } from "../constants.js";
import { emptyStore } from "./schema.js";
import { variableService, STORE_KEYS } from "./service.js";

/** The two windows have no line in Configure Settings: they open from the Stream Deck line of Connections and from the Stream Deck window. */
export function registerVariableSettings() {
  for (const scope of ["world", "personal"]) game.settings.register(MODULE_ID, STORE_KEYS[scope], {
    scope: scope === "personal" ? "user" : "world", config: false, type: Object, default: emptyStore(),
    // The callback userId is the author, not the owner of a user-scoped Setting.
    onChange: () => variableService.invalidate(scope),
  });
}
