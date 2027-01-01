import { I18N } from "../constants.js";
import { MapError } from "./errors.js";
import { MAP_VERSION_2, imageExtension } from "./description.js";
import { GRID_SIZE, SCENE_PADDING, absoluteRegionUuid, buildSceneData, normalizeFolder, paddingShift, sceneScale, teleportLinks } from "./translate.js";

/** Files go to the world's user data, the same source the file picker browses first. */
export const DATA_SOURCE = "data";
const REGION_NAMES = ["scene", "level", "link", "stairs", "ladder", "lift", "hatch", "ramp", "water", "ice", "squeeze", "dropSource", "dropDestination", "passage", "portal", "landing", "floor"];
const locks = new Set();

/** The localized names a Region or Level gets (`JDRNINJA.maps.region.<name>`). */
export function localizedNames(localize = key => game.i18n.localize(key)) {
  return Object.fromEntries(REGION_NAMES.map(name => [name, localize(`${I18N}.maps.region.${name}`)]));
}

/**
 * The movement actions a movement cost Region can set: those the game system does not derive from another one, the
 * same filter Foundry applies to the fields of that behavior (`modifyMovementCost`).
 */
export function movementCostActions(actions = globalThis.CONFIG?.Token?.movement?.actions ?? {}) {
  return Object.entries(actions).filter(([, config]) => config.terrainAction === undefined
    && config.deriveTerrainDifficulty === undefined).map(([action]) => action);
}

/**
 * The file permission the import lacks, as the code of its error, or null. Sending the images needs FILES_UPLOAD;
 * making the folder and listing it (to never overwrite a file) go through the file browser's socket, which needs
 * FILES_BROWSE.
 */
export function missingFilePermission(user) {
  if (!user.can("FILES_UPLOAD")) return "noUpload";
  if (!user.can("FILES_BROWSE")) return "noBrowse";
  return null;
}

/**
 * The names (decoded, lowercase) of the files and folders a `browse` listing reports. An upload of an image whose name is
 * in there would silently replace it, so they are the names a new image must not take.
 */
export function folderFileNames(listing) {
  const names = new Set();
  for (const entry of [...(listing?.files ?? []), ...(listing?.dirs ?? [])]) {
    let name = String(entry).split("/").pop();
    try { name = decodeURIComponent(name); } catch { /* keep the name as listed */ }
    names.add(name.toLowerCase());
  }
  return names;
}

/**
 * The name an image is uploaded under: the archive entry's file name made safe, and never one in `used` (the names
 * already in the destination folder, then the ones this import sent). Lowercase: two names that differ only by case
 * are one file on some hosts.
 */
export function uploadName(entry, used) {
  const base = String(entry).split("/").pop();
  const extension = imageExtension(base);
  let stem = base.slice(0, base.length - extension.length - 1).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "carte";
  stem = stem.slice(0, 80);
  let name = `${stem}.${extension}`, n = 1;
  while (used.has(name.toLowerCase())) name = `${stem}-${++n}.${extension}`;
  used.add(name.toLowerCase());
  return name;
}

/**
 * Creates `folder` in the data source, one segment at a time. A segment that already exists is fine: Foundry reports
 * it as an error, which is told apart from a real failure by browsing the folder.
 */
export async function ensureFolder(files, folder, source = DATA_SOURCE) {
  let path = "";
  for (const segment of folder.split("/")) {
    path = path ? `${path}/${segment}` : segment;
    try { await files.createDirectory(source, path); }
    catch (error) {
      const exists = await files.browse(source, path).then(() => true, () => false);
      if (!exists) throw new MapError("folderFailed", { folder }, error);
    }
  }
}

/**
 * The Foundry services the import uses, resolved when it runs. Tests pass their own.
 * @returns {{ game: object, files: object, Scene: object, SquareGrid: Function, config: object, canvas: object, randomID: Function,
 *   resolve: Function }}
 */
export function foundryServices() {
  return {
    game, files: foundry.applications.apps.FilePicker.implementation, Scene: CONFIG.Scene.documentClass,
    SquareGrid: foundry.grid.SquareGrid, config: CONFIG, canvas: globalThis.canvas, randomID: () => foundry.utils.randomID(16),
    resolve: (uuid, relative) => (foundry.utils.fromUuidSync ?? globalThis.fromUuidSync)(uuid, { relative }),
  };
}

/**
 * Whether the behavior leads to exactly these Regions of this Scene: each stored destination resolves to a Region
 * whose parent is the Scene, and together they are the expected set.
 */
function reaches(scene, behavior, destinationIds, services) {
  const found = new Set();
  for (const uuid of behavior.system.destinations ?? []) {
    const target = services.resolve(uuid, behavior);
    if (target?.documentName !== "Region" || target.parent?.id !== scene.id || !destinationIds.includes(target.id)) return false;
    found.add(target.id);
  }
  return found.size === destinationIds.length;
}

/**
 * Checks that every teleport behavior of the created Scene reaches all of its destination Regions. Foundry stores them
 * as UUIDs relative to the behavior; if they do not resolve to the expected set (or the behavior was dropped as
 * invalid), the whole set of absolute UUIDs is written with an update, which keeps the behavior and its settings, or
 * the behavior is created again. The result is read back. Returns the behavior ids it could not fix.
 */
export async function ensureTeleports(scene, data, services) {
  const failed = [];
  for (const { regionId, behaviorId, destinationIds } of teleportLinks(data)) {
    const absolute = destinationIds.map(id => absoluteRegionUuid(scene.id, id));
    const region = scene.regions.get(regionId);
    const behavior = region?.behaviors.get(behaviorId);
    try {
      if (!region) { failed.push(behaviorId); continue; }
      if (behavior) {
        if (reaches(scene, behavior, destinationIds, services)) continue;
        await behavior.update({ "system.destinations": absolute });
      } else {
        const source = data.regions.find(r => r._id === regionId).behaviors.find(b => b._id === behaviorId);
        await region.createEmbeddedDocuments("RegionBehavior", [{ ...source, system: { ...source.system, destinations: absolute } }], { keepId: true });
      }
      const repaired = region.behaviors.get(behaviorId);
      if (!repaired || !reaches(scene, repaired, destinationIds, services)) failed.push(behaviorId);
    } catch { failed.push(behaviorId); }
  }
  return failed;
}

/**
 * What a created version 2 Scene is missing, as keys of `JDRNINJA.maps.incomplete.*`: documents Foundry did not keep,
 * and the lighting and starting view it did not save.
 */
export function missingFromScene(scene, data) {
  const problems = [];
  const holds = (collection, documents) => documents.every(document => collection?.get(document._id));
  if (!holds(scene.levels, data.levels)) problems.push("levels");
  if (!holds(scene.walls, data.walls)) problems.push("walls");
  if (!holds(scene.lights, data.lights)) problems.push("lights");
  if (data.tiles && !holds(scene.tiles, data.tiles)) problems.push("tiles");
  if (!data.regions.every(region => {
    const created = scene.regions.get(region._id);
    return created && holds(created.behaviors, region.behaviors);
  })) problems.push("regions");
  const range = data.environment.globalLight.darkness;
  if (scene.environment?.darknessLevel !== data.environment.darknessLevel
    || scene.environment?.globalLight?.enabled !== data.environment.globalLight.enabled
    || (range && ["min", "max"].some(key => scene.environment.globalLight.darkness?.[key] !== range[key]))) problems.push("lighting");
  const initialLevel = scene._source?.initialLevel ?? scene.initialLevel?.id;
  if (initialLevel !== data.initialLevel || (data.initial
    && ["x", "y", "scale"].some(key => scene.initial?.[key] !== data.initial[key]))) problems.push("view");
  return problems;
}

/**
 * A version 2 import is all or nothing: a Scene that lacks something is deleted (it is this import's own) and the
 * failure names what was lost.
 */
async function assertComplete(scene, data, failed, transitionIds, { i18n }, details) {
  const problems = missingFromScene(scene, data).map(key => i18n.localize(`${I18N}.maps.incomplete.${key}`));
  if (failed.length) {
    const transitions = [...new Set(failed.map(id => transitionIds.get(id) ?? id))].join(", ");
    problems.unshift(`${i18n.localize(`${I18N}.maps.incomplete.transitions`)} ${transitions}`);
  }
  if (!problems.length) return;
  const deleted = await Promise.resolve().then(() => scene.delete()).then(() => true, () => false);
  throw new MapError(deleted ? "sceneIncomplete" : "sceneIncompleteKept", { ...details, name: data.name, problems: problems.join("; ") });
}

/**
 * Foundry makes a new Scene's thumbnail from the background of its initial level, which a gallery no longer has (its
 * image is a Tile): draw it here, as Foundry does, when the canvas can. A Scene without one still works.
 */
async function addThumbnail(scene, data, { canvas }) {
  const initial = data.levels.find(level => level._id === data.initialLevel);
  if (initial.background.src || scene.thumb || !canvas?.ready) return;
  try {
    const { thumb } = await scene.createThumbnail();
    await scene.update({ thumb });
  } catch { /* The import stays a success. */ }
}

/**
 * Imports a map archive (see readMapArchive): makes the folder, uploads each level image, builds the Scene and creates
 * it with its ids kept. GM only, with the permissions to upload files and to use the file browser. An image never takes
 * the name of a file the folder already holds, so an earlier import's images are never replaced. Nothing is created in
 * the world unless every image was uploaded; a failure after some uploads lists them in `error.details.uploaded`. A
 * version 2 map whose Scene comes out incomplete is deleted and reported as a failure.
 *
 * @param {{ carte: object, images: Map<string, {bytes: Uint8Array, type: string}> }} archive
 * @param {{ folder: string, onProgress?: (state: {step: string, current?: number, total?: number, file?: string}) => void }} options
 * @returns {Promise<{ scene: object, folder: string, uploaded: string[], warnings: string[] }>}
 */
export async function importMap(archive, { folder, onProgress = () => {} } = {}, services = foundryServices()) {
  const { game: current, files, Scene } = services;
  if (!current.user?.isGM) throw new MapError("notGM");
  const missing = missingFilePermission(current.user);
  if (missing) throw new MapError(missing);
  const path = normalizeFolder(folder);
  if (!path) throw new MapError("invalidFolder");
  const lock = `${current.world?.id ?? ""}`;
  if (locks.has(lock)) throw new MapError("busy");
  locks.add(lock);
  const uploaded = [];
  try {
    const { carte } = archive;
    const { distance, units } = sceneScale(carte, current.system?.grid?.units);

    onProgress({ step: "folder" });
    await ensureFolder(files, path);

    // The server replaces a media file that has the name of an upload: the names to avoid are those already in the folder.
    let listing;
    try { listing = await files.browse(DATA_SOURCE, path); }
    catch (error) { throw new MapError("folderUnreadable", { folder: path }, error); }
    const used = folderFileNames(listing), images = Object.create(null);
    for (const [index, level] of carte.levels.entries()) {
      const image = archive.images.get(level.image.file);
      const name = uploadName(level.image.file, used);
      onProgress({ step: "upload", current: index + 1, total: carte.levels.length, file: name });
      let response;
      try { response = await files.upload(DATA_SOURCE, path, new File([image.bytes], name, { type: image.type }), {}, { notify: false }); }
      catch (error) { throw new MapError("uploadFailed", { file: name, uploaded: [...uploaded] }, error); }
      if (!response?.path) throw new MapError("uploadFailed", { file: name, uploaded: [...uploaded] });
      images[level.id] = response.path;
      uploaded.push(response.path);
    }

    onProgress({ step: "scene" });
    const width = (carte.grid.columns + 2 * carte.grid.paddingCells) * GRID_SIZE;
    const height = (carte.grid.rows + 2 * carte.grid.paddingCells) * GRID_SIZE;
    // Foundry's own square grid decides how far it shifts the scene rectangle for its padding.
    const { x, y } = services.SquareGrid
      ? new services.SquareGrid({ size: GRID_SIZE, distance, units }).calculateDimensions(width, height, SCENE_PADDING)
      : paddingShift(width, height, GRID_SIZE, SCENE_PADDING);
    const transitionIds = new Map();
    const data = buildSceneData(carte, {
      transitionIds,
      gridSize: GRID_SIZE, padding: SCENE_PADDING, distance, units, images, paddingShift: { x, y },
      sceneId: services.randomID(), names: localizedNames(key => current.i18n.localize(key)),
      movementActions: movementCostActions(services.config?.Token?.movement?.actions),
    });
    let scene;
    try { scene = await Scene.create(data, { keepId: true, keepEmbeddedIds: true, renderSheet: false }); }
    catch (error) { throw new MapError("sceneFailed", { uploaded: [...uploaded], folder: path }, error); }
    if (!scene) throw new MapError("sceneFailed", { uploaded: [...uploaded], folder: path });

    const warnings = [];
    const failed = await ensureTeleports(scene, data, services);
    if (carte.version === MAP_VERSION_2) {
      await assertComplete(scene, data, failed, transitionIds, current, { uploaded: [...uploaded], folder: path });
    } else if (failed.length) warnings.push("drops");
    await addThumbnail(scene, data, services);
    return { scene, folder: path, uploaded, warnings };
  } catch (error) {
    if (error instanceof MapError) {
      if (error.details.uploaded === undefined && uploaded.length) error.details.uploaded = [...uploaded];
      throw error;
    }
    throw new MapError("unknown", { uploaded: [...uploaded] }, error);
  } finally { locks.delete(lock); }
}
