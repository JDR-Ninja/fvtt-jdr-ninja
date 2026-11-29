// Where the window gets the sync engine. The window never imports the engine directly: it asks this function, which the
// tests replace with a fake (`setAtlasEngineProvider`), so every state of the window can be reached without a site.

import { getSyncEngine } from "../sync/index.js";

const real = () => getSyncEngine();
let provider = real;

/** The engine of this Foundry world (created once, with its notification and window options, by `wiring.js`). */
export const atlasEngine = () => provider();

/** Replaces the engine the window uses (tests); no argument restores the real one. */
export function setAtlasEngineProvider(fn) { provider = typeof fn === "function" ? fn : real; }
