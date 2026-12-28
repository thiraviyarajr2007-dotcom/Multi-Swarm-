/**
 * Device-local AES-GCM encrypted secret storage for web preview mode.
 * In Antigravity / VS Code extension mode, credentials delegate to vscode.SecretStorage.
 */

const VAULT_PREFIX = 'quantapool.vault.enc.v1.';
const MASTER_KEY_STORE = 'quantapool.vault.mk.v1';

interface EncryptedPayload {
  iv: string;
  ct: string;
  v: 1;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function hasSubtleCrypto(): boolean {
  return typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle);
}

let cachedCryptoKey: CryptoKey | null = null;

async function getOrCreateAesKey(): Promise<CryptoKey> {
  if (cachedCryptoKey) return cachedCryptoKey;
  const storedRaw = typeof window !== 'undefined' ? window.localStorage.getItem(MASTER_KEY_STORE) : null;
  let rawKeyBytes: Uint8Array<ArrayBuffer>;
  if (storedRaw) {
    const decoded = base64ToBytes(storedRaw);
    rawKeyBytes = new Uint8Array(new ArrayBuffer(decoded.length));
    rawKeyBytes.set(decoded);
  } else {
    rawKeyBytes = new Uint8Array(new ArrayBuffer(32));
    globalThis.crypto.getRandomValues(rawKeyBytes);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(MASTER_KEY_STORE, bytesToBase64(rawKeyBytes));
    }
  }
  const keyBuf = rawKeyBytes.buffer;
  cachedCryptoKey = await globalThis.crypto.subtle.importKey('raw', keyBuf, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
  return cachedCryptoKey;
}

export async function encryptSecretValue(plaintext: string): Promise<string> {
  if (!hasSubtleCrypto()) {
    throw new Error('Encrypted browser storage is unavailable in this environment.');
  }
  const key = await getOrCreateAesKey();
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv) },
    key,
    encoded
  );
  const payload: EncryptedPayload = {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(payload);
}

export async function decryptSecretValue(serialized: string): Promise<string> {
  if (!hasSubtleCrypto()) {
    throw new Error('Encrypted browser storage is unavailable in this environment.');
  }
  const parsed = JSON.parse(serialized) as EncryptedPayload;
  if (!parsed?.iv || !parsed?.ct) {
    throw new Error('Invalid encrypted vault record.');
  }
  const key = await getOrCreateAesKey();
  const ivBytes = new Uint8Array(base64ToBytes(parsed.iv));
  const ctBytes = new Uint8Array(base64ToBytes(parsed.ct));
  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes },
    key,
    ctBytes
  );
  return new TextDecoder().decode(decrypted);
}

export async function storeVaultSecret(refId: string, secretValue: string): Promise<void> {
  if (!refId || !secretValue.trim()) return;
  const encrypted = await encryptSecretValue(secretValue.trim());
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(VAULT_PREFIX + refId, encrypted);
  }
}

export async function readVaultSecret(refId: string): Promise<string | null> {
  if (typeof window === 'undefined' || !refId) return null;
  const raw = window.localStorage.getItem(VAULT_PREFIX + refId);
  if (!raw) return null;
  try {
    return await decryptSecretValue(raw);
  } catch {
    return null;
  }
}

export function deleteVaultSecret(refId: string): void {
  if (typeof window === 'undefined' || !refId) return;
  window.localStorage.removeItem(VAULT_PREFIX + refId);
}

export function hasVaultSecret(refId: string): boolean {
  if (typeof window === 'undefined' || !refId) return false;
  return window.localStorage.getItem(VAULT_PREFIX + refId) !== null;
}

/**
 * Deterministic self-test used by the System Health & Self-Test modal.
 */
export async function runVaultCryptoSelfTest(): Promise<{ ok: boolean; durationMs: number; detail: string }> {
  const t0 = performance.now();
  try {
    if (!hasSubtleCrypto()) {
      return { ok: false, durationMs: 0, detail: 'Web Crypto API unavailable.' };
    }
    const probe = `qp-check-${Date.now()}`;
    const cipher = await encryptSecretValue(probe);
    const plain = await decryptSecretValue(cipher);
    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    const ok = plain === probe && !cipher.includes(probe);
    return {
      ok,
      durationMs,
      detail: ok ? 'Encrypted & restored cleanly without exposing plaintext.' : 'Round-trip verification failed.',
    };
  } catch (err) {
    return {
      ok: false,
      durationMs: Math.round((performance.now() - t0) * 10) / 10,
      detail: err instanceof Error ? err.message : 'Vault crypto check failed.',
    };
  }
}
