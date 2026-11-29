// The module's own identifiers. They use `crypto.getRandomValues`, which every page has: the Web Crypto UUID function
// is missing on a plain-http address (a secure-context API), so it is never called.

/** `size` random bytes, from `getRandomValues` when there is one and `Math.random` on a page that has neither. */
export function randomBytes(size, crypto = globalThis.crypto) {
  const bytes = new Uint8Array(size);
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < size; i++) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const dashed = digits => `${digits.slice(0, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}-${digits.slice(16, 20)}-${digits.slice(20)}`;

/** A random id of `size` bytes as hex (a nonce, a token). */
export const randomHex = (size = 16, crypto = globalThis.crypto) => hex(randomBytes(size, crypto));

/** A random (version 4) UUID in its dashed form. */
export function guid(crypto = globalThis.crypto) {
  const bytes = randomBytes(16, crypto);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return dashed(hex(bytes));
}

/** A version 7 UUID: the millisecond timestamp, then random bits. Sortable, which request ids and journal ids like. */
export function uuid7(crypto = globalThis.crypto, now = Date.now()) {
  if (!(Number.isSafeInteger(now) && now >= 0 && now < 2 ** 48)) throw new RangeError("Invalid timestamp");
  const data = randomBytes(16, crypto);
  for (let i = 5, timestamp = now; i >= 0; i--, timestamp = Math.floor(timestamp / 256)) data[i] = timestamp % 256;
  data[6] = (data[6] & 15) | 112; data[8] = (data[8] & 63) | 128;
  return dashed(hex(data));
}
