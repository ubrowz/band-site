// Decryption of build output: nonce (12 bytes) || ciphertext || tag (16 bytes), AES-256-GCM.
// Used by the app and by the build tests (tests/test_browser_format.py, via Node).

const NONCE_LEN = 12;

export function b64ToBytes(b64) {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function importKey(b64) {
  const raw = b64ToBytes(b64);
  if (raw.length !== 32) throw new Error("ongeldige sleutel");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
}

// Returns an ArrayBuffer; throws when the key is wrong or the data was altered.
export async function decryptBytes(key, buf) {
  const bytes = new Uint8Array(buf);
  if (bytes.length < NONCE_LEN + 16) throw new Error("versleuteld bestand is te kort");
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, NONCE_LEN) },
    key,
    bytes.subarray(NONCE_LEN),
  );
}

export async function decryptJson(key, buf) {
  return JSON.parse(new TextDecoder().decode(await decryptBytes(key, buf)));
}
