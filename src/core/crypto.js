/**
 * NODERA Secrets Vault — AES-256-GCM Envelope Encryption (WebCrypto API, zero npm deps).
 *
 * Binds ciphertext to (workspaceId, integrationId, secretName) via AAD so an encrypted
 * secret can NEVER be transplanted or decrypted under a different workspace.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64ToBytes(b64 = "") {
  const bin = atob(String(b64).trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let s = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

async function importAesKey(rawKeyString = "") {
  const trimmed = String(rawKeyString || "").trim();
  if (!trimmed) {
    throw new Error("NODERA_ENCRYPTION_KEY is not configured");
  }
  // Derive a clean 256-bit key via SHA-256 so any high-entropy Cloudflare secret works safely
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(trimmed));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function buildAad(workspaceId, integrationId, secretName) {
  return enc.encode(`${workspaceId}:${integrationId}:${secretName}`);
}

export async function encryptWorkspaceSecret(
  env,
  { workspaceId, integrationId, secretName, plaintext, keyVersion = 1 }
) {
  if (!workspaceId || !integrationId || !secretName) {
    throw new Error("Missing AAD scope for secret encryption");
  }
  const key = await importAesKey(env?.NODERA_ENCRYPTION_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = buildAad(workspaceId, integrationId, secretName);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    enc.encode(String(plaintext ?? ""))
  );
  return {
    ciphertextB64: bytesToB64(new Uint8Array(cipherBuf)),
    ivB64: bytesToB64(iv),
    keyVersion
  };
}

export async function decryptWorkspaceSecret(
  env,
  { workspaceId, integrationId, secretName, ciphertextB64, ivB64 }
) {
  const iv = b64ToBytes(ivB64);
  const cipher = b64ToBytes(ciphertextB64);
  const aad = buildAad(workspaceId, integrationId, secretName);

  const candidates = [env?.NODERA_ENCRYPTION_KEY, env?.NODERA_ENCRYPTION_KEY_PREV].filter(Boolean);
  if (!candidates.length) {
    throw new Error("NODERA_ENCRYPTION_KEY is not configured");
  }

  let lastErr = null;
  for (const rawKey of candidates) {
    try {
      const key = await importAesKey(rawKey);
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: aad },
        key,
        cipher
      );
      return dec.decode(plainBuf);
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Secret decryption failed (invalid key or workspace AAD mismatch): ${lastErr?.message || "auth error"}`);
}
