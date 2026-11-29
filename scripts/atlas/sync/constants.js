// Vocabulary of the article sync engine (lot M3). Pure data: no Foundry global.
// Every name below is the name of a prepared string group of lang/*.json, so the window maps each one to its sentence:
// STATE -> `sync.state.<name>`, ACTION -> `sync.action.<name>`, RESULT -> `sync.result.<name>`, JOB_STATE -> `sync.job.*`.

/** The state of a synced element (the mocks' « state words »). */
export const STATE = Object.freeze({
  upToDate: "upToDate",
  siteNewer: "siteNewer",
  foundryNewer: "foundryNewer",
  both: "both",
  newOnSite: "newOnSite",
  newInFoundry: "newInFoundry",
  deletedOnSite: "deletedOnSite",
  deletedInFoundry: "deletedInFoundry",
  cannotSend: "cannotSend",
  excluded: "excluded",
  notIncluded: "notIncluded",
  // Characters (the engine only names them; the character window owns the rows).
  managedOnSite: "managedOnSite",
  /** A linked character managed by Foundry whose sheet changed since its last push (a row of « À traiter »). */
  sheetChanged: "sheetChanged"
});

/** What a row proposes or lets the GM pick. `choose` is « À choisir »: a ticked row with this action blocks « Synchroniser ». */
export const ACTION = Object.freeze({
  receive: "receive",
  send: "send",
  ignore: "ignore",
  choose: "choose",
  keepSite: "keepSite",
  keepFoundry: "keepFoundry",
  unlink: "unlink",
  deleteJournal: "deleteJournal",
  receiveAgain: "receiveAgain",
  exclude: "exclude"
});

/** What a row reports once « Synchroniser » ran. */
export const RESULT = Object.freeze({
  received: "received",
  sent: "sent",
  refused: "refused",
  /** The article and the journal already say the same thing: the link was only brought up to date. */
  unchanged: "unchanged",
  unlinked: "unlinked",
  deleted: "deleted",
  excluded: "excluded",
  skipped: "skipped",
  /** A push refused because the article moved: the row is now « Modifié des deux côtés ». */
  conflict: "conflict"
});

/** The state of a bulk job as the site answers it, plus the module's own. */
export const JOB_STATE = Object.freeze({
  queued: "queued",
  running: "running",
  ready: "ready",
  failed: "failed",
  cancelled: "cancelled",
  expired: "expired",
  /** The package is being read into journals. */
  applying: "applying",
  done: "done"
});

/** Codes of the site's envelope the engine reads that `scripts/atlas/constants.js` does not list. */
export const SITE_STATUS = Object.freeze({
  FIRST_SYNC_REQUIRED: "FIRST_SYNC_REQUIRED",
  CURSOR_EXPIRED: "CURSOR_EXPIRED",
  TICKET_NOT_FOUND: "TICKET_NOT_FOUND",
  JOB_NOT_FOUND: "JOB_NOT_FOUND",
  /** Set by the module: a ticket did not settle in the time the engine waits for one. */
  TICKET_TIMEOUT: "TICKET_TIMEOUT",
  /** Set by the module: a package could not be read or does not match this world. */
  PACKAGE_UNREADABLE: "PACKAGE_UNREADABLE"
});

/** The site's access values, and Foundry's default ownership levels (Foundry's `CONST.DOCUMENT_OWNERSHIP_LEVELS`). */
export const ACCESS = Object.freeze({ draft: "draft", members: "members", public: "public", gmSecret: "gmSecret" });
export const OWNERSHIP = Object.freeze({ none: 0, limited: 1, observer: 2, owner: 3 });

/** How many journals are created at once, and how many article bodies one quick-lane read asks for. */
export const CREATE_BATCH = 50;
export const READ_BATCH = 25;
/**
 * What the first-import summary assumes per article before the site has answered: the API contract's own example is 480
 * articles in 360 seconds. It is only what the summary shows before the job answers with the site's own figure.
 */
export const IMPORT_SECONDS_PER_ARTICLE = 0.75;
/** The operations the module remembers with the Foundry world (« File d'attente »). */
export const HISTORY_LIMIT = 20;
/** The type of an article created from a journal that is not in a type subfolder. */
export const DEFAULT_ENTRY_TYPE = "Note";
/** The format of the package's header line. */
export const PACKAGE_FORMAT = 1;
/** The poll pace used until the site names one, and the longest the module waits between two polls of a job. */
export const DEFAULT_POLL_MS = 5000;
export const MAX_POLL_MS = 60000;
/** Consecutive polls without an answer before the module stops following a job (the job id stays saved). */
export const MAX_POLL_FAILURES = 5;
/** How many times a ticket is polled before the call is given up (a ticket lives two minutes). */
export const MAX_TICKET_POLLS = 120;

/** The states whose row depends on what the site said (the manifest): while one is pending, the cursor stays. */
export const SITE_DEPENDENT = Object.freeze(new Set([
  STATE.siteNewer, STATE.newOnSite, STATE.both, STATE.deletedOnSite, STATE.deletedInFoundry
]));
