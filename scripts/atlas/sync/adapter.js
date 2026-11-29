// What the sync engine needs from Foundry, as one small object (lot M3). The engine's logic never touches a Foundry
// global: `foundry-adapter.js` builds the real one, the tests build a fake with the same members.
//
// adapter = {
//   settings: { get(key), set(key, value) }                 // keys are `SETTINGS.*` of scripts/atlas/constants.js
//   syncState: { load(worldId) -> object | null,            // the sync state of an Atlas world, kept with the Foundry world
//                save(worldId, state) -> Promise }          //   (a no-op while the world has no Atlas root folder)
//   folders: { list(worldId) -> [{ id, role: "root" | "type", entryType? }],    // the Atlas folders, found by flag, never by name
//              rootName(worldTitle) -> string,                                    // « Atlas : {name} »
//              ensureRoot(worldId, worldTitle) -> Promise<id>,
//              ensureType(worldId, entryType) -> Promise<id> }                    // the subfolder of an article type (the root is made if missing)
//   journals: { list() -> [snapshot], get(id) -> snapshot,
//               createMany(dataList) -> Promise<[snapshot]>,      // ids chosen in advance, kept; the engine passes 50 at a time
//               writeArticle(id, { name, pages }) -> Promise,     // the journal's name, and its text pages replaced by `pages` (one page); other pages stay
//               setLink(id, link | null) -> Promise,              // the `atlasArticle` flag (null removes it)
//               setSend(id, boolean) -> Promise,                  // the « Envoyer vers Atlas » mark
//               setOwnership([{ id, ownership }]) -> Promise,     // the default ownership level, in one call
//               delete(id) -> Promise }                           // only ever called for a row the GM set to « Supprimer le journal »
//   fetchPackage(url, { signal }) -> AsyncIterable<string>      // the package's text, in chunks (the browser un-gzips by itself)
//   clipboard: { copy(text) -> Promise<boolean> }                // Foundry's own helper, never the browser's clipboard API
//   notify: { jobEnded({ state: "done" | "stopped", worldName, count, done, total }) }
//   windowOpen?() -> boolean                                    // the sync window is open: no notification then
//   environment?() -> { moduleVersion, foundryVersion, systemId, systemVersion, origin }
//   account?() -> { connected, atlasEnabled }
//   characterCounts?() -> { total, linked }
//   reportLabels?() -> labels                                   // the report's words in the interface language (`localizedReportLabels`)
//   parseHtml?(html) -> tree                                    // the converter's parser (default: the browser's)
// }
//
// A journal snapshot: { id, name, folderId, folderName, pages: [{ id, name, type, sort, text: { format, content } }],
//   link: the `atlasArticle` flag | null, send: boolean, ownership: the default level (0 none, 2 observer), modifiedTime }.

const REQUIRED = {
  settings: ["get", "set"], syncState: ["load", "save"], folders: ["list", "rootName", "ensureRoot", "ensureType"],
  journals: ["list", "get", "createMany", "writeArticle", "setLink", "setSend", "setOwnership", "delete"], clipboard: ["copy"]
};

/** Throws when the adapter lacks a member the engine calls (a mistake caught at construction, not in the middle of a sync). */
export function assertAdapter(adapter) {
  for (const [group, members] of Object.entries(REQUIRED)) {
    for (const member of members) {
      if (typeof adapter?.[group]?.[member] !== "function") throw new TypeError(`sync adapter: ${group}.${member} is missing`);
    }
  }
  if (typeof adapter.fetchPackage !== "function") throw new TypeError("sync adapter: fetchPackage is missing");
  return adapter;
}
