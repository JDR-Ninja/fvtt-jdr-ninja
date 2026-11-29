import { MODULE_ID, SETTINGS } from "../constants.js";

export function registerCreatureSettings(onChange) {
  // The switch lives in Connections, the only place that enables a feature, and the two generators open from its line there
  // or from the Actors directory: no line in Configure Settings.
  game.settings.register(MODULE_ID, SETTINGS.creaturesEnabled, {
    scope: "client", config: false, type: Boolean, default: false, onChange,
  });
}
