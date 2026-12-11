/**
 * Full sheet of a Starfinder 2e `character`. The system is a fork of Pathfinder 2e with the same actor shape, so this is
 * the Pathfinder converter (`pf2e.js`, whose header lists the warnings) with the variant of the game: the two more skills
 * (`computers`, `piloting`), the two currencies of the purse (`credits`, `upb`) and nothing else, the eight damage types the
 * sheet has a code for (the three physical ones, `acid`, `cold`, `electricity`, `fire`, `sonic`; any other, such as `void`
 * or `force`, is written in the strike's damage notes, with STRIKE_ADJUSTED), and the magazine of a strike. Data paths
 * checked live on sf2e 1.7.2, guarded from 1.0.0.
 */
import { PENALISED, PF2E, build as buildFamily, prepare } from "./pf2e.js";

export const system = "sf2e";
export { prepare };

const SKILLS = { ...PF2E.skills, computers: "int", piloting: "dex" };
const DAMAGE_TYPES = { ...PF2E.damageTypes, acid: "acid", cold: "cold", electricity: "electricity", fire: "fire", sonic: "sonic" };

/** What the site's Starfinder sheet prints differently from Pathfinder's. */
export const SF2E = Object.freeze({ system, skills: SKILLS, coins: ["credits", "upb"], coinMax: 999_999_999, damageTypes: DAMAGE_TYPES, magazine: true, penalised: [...PENALISED, "piloting"] });

export function build(actor, ctx) {
  return buildFamily(actor, { ...ctx, variant: SF2E });
}
