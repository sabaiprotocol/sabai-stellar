/**
 * Bytes as lower-case hex - a document or wasm hash.
 *
 * Not `toString('hex')`: contract reads return a plain `Uint8Array`, whose
 * `toString` ignores the argument and answers "171,171,...". The generated
 * bindings type such a field as `Buffer`, so the compiler does not object.
 */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
