// The opaque payload of a protected node: base64(utf8(JSON.stringify(node))). Works on an http address
// (TextEncoder, btoa and atob need no secure context).

export function encodePayload(node) {
  const bytes = new TextEncoder().encode(JSON.stringify(node));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The node held by a payload, or `null` when it does not decode, is not JSON or is not an object with a type. */
export function decodePayload(text) {
  try {
    const binary = atob(String(text ?? "").trim());
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) && typeof value.type === "string" ? value : null;
  } catch {
    return null;
  }
}
