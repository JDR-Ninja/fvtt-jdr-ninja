// The fingerprint of an article as it stands in a journal: a hash of the canonical JSON of { title, doc }.
// It is never compared with anything computed on the site.

import { canonicalJson, normalizeDocument } from "./canonical.js";
import { hashText } from "../../util/hash.js";

/** The one function that turns text into a hash: the module's shared non-cryptographic hash (no Web Crypto). */
export { hashText };

/** The text that is hashed: the canonical JSON of the normalised `{ title, doc }`. */
export function fingerprintSource(title, doc) {
  return canonicalJson({ title: String(title ?? ""), doc: normalizeDocument(doc) });
}

/** Fingerprint of an article: `title` and the Atlas `doc` read from the journal as stored. `hash` is injectable. */
export function fingerprintArticle(title, doc, hash = hashText) {
  return hash(fingerprintSource(title, doc));
}
