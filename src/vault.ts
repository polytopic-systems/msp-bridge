/**
 * Sealing secrets at rest (Firewalla MSP API tokens) with a post-quantum hybrid envelope.
 *
 *   master key (Worker secret MASTER_KEY, 32 random bytes, base64)
 *     └─ HKDF-SHA256 → 32-byte seed → X-Wing keypair (ML-KEM-768 + X25519, draft-connolly-cfrg-xwing-kem,
 *        @noble/post-quantum `ml_kem768_x25519`)
 *
 *   seal(plaintext, context):
 *     (kemCt, ss) = XWing.encapsulate(pk)                    fresh per secret
 *     k = HKDF-SHA256(ikm = ss, salt = SHA-256(kemCt), info = "msp-bridge/v1/" + context)
 *     ct = AES-256-GCM(k, iv = 12 random bytes, aad = context)(plaintext)
 *     envelope = "v1." + keyId + "." + b64url(kemCt) + "." + b64url(iv) + "." + b64url(ct)
 *
 * `context` binds the envelope to its row (tenant + account + field), so a ciphertext copied into another row or
 * tenant fails to open. Breaking the envelope needs both ML-KEM-768 and X25519 broken (or the master key), and
 * AES-256 and SHA-256 keep their margin against quantum search.
 *
 * Rotation: set MASTER_KEY to the new key and MASTER_KEY_PREVIOUS to the old one; `open` picks by keyId, and
 * `needsRewrap` tells callers to seal again with the current key.
 */
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const VERSION = 'v1';

export class VaultError extends Error {}

type Keypair = { keyId: string; publicKey: Uint8Array; secretKey: Uint8Array };

export function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new VaultError('bad encoding');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeMaster(b64: string): Uint8Array {
  const clean = b64.trim();
  let raw: Uint8Array;
  try {
    raw = unb64url(clean.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  } catch {
    throw new VaultError('MASTER_KEY is not base64');
  }
  if (raw.length !== 32) throw new VaultError('MASTER_KEY must be 32 bytes (base64)');
  return raw;
}

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, length = 32): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, key, length * 8);
  return new Uint8Array(bits);
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

const keypairs = new Map<string, Promise<Keypair>>();

/** The X-Wing keypair derived from one master key; cached per isolate. */
function keypairFor(masterB64: string): Promise<Keypair> {
  let p = keypairs.get(masterB64);
  if (!p) {
    p = (async () => {
      const master = decodeMaster(masterB64);
      const seed = await hkdf(master, enc.encode('msp-bridge/kem-seed'), 'x-wing keypair v1');
      const { publicKey, secretKey } = ml_kem768_x25519.keygen(seed);
      // Key id: 8 bytes of SHA-256 over the public key. Says which master key sealed an envelope, reveals nothing.
      const keyId = b64url((await sha256(publicKey)).slice(0, 8));
      return { keyId, publicKey, secretKey };
    })();
    keypairs.set(masterB64, p);
  }
  return p;
}

export type VaultKeys = { MASTER_KEY: string; MASTER_KEY_PREVIOUS?: string };

export async function currentKeyId(keys: VaultKeys): Promise<string> {
  return (await keypairFor(keys.MASTER_KEY)).keyId;
}

export async function seal(keys: VaultKeys, plaintext: string, context: string): Promise<{ envelope: string; keyId: string }> {
  const kp = await keypairFor(keys.MASTER_KEY);
  const { cipherText: kemCt, sharedSecret } = ml_kem768_x25519.encapsulate(kp.publicKey);
  const k = await hkdf(sharedSecret, await sha256(kemCt), `msp-bridge/${VERSION}/${context}`);
  const aesKey = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, aesKey, enc.encode(plaintext)),
  );
  sharedSecret.fill(0);
  k.fill(0);
  return { envelope: [VERSION, kp.keyId, b64url(kemCt), b64url(iv), b64url(ct)].join('.'), keyId: kp.keyId };
}

export async function open(keys: VaultKeys, envelope: string, context: string): Promise<string> {
  const parts = envelope.split('.');
  if (parts.length !== 5 || parts[0] !== VERSION) throw new VaultError('unknown envelope format');
  const [, keyId, kemB64, ivB64, ctB64] = parts;
  const candidates = [keys.MASTER_KEY, keys.MASTER_KEY_PREVIOUS].filter((k): k is string => !!k && k.trim() !== '');
  let kp: Keypair | undefined;
  for (const m of candidates) {
    const c = await keypairFor(m);
    if (c.keyId === keyId) {
      kp = c;
      break;
    }
  }
  if (!kp) throw new VaultError('sealed with a master key that is not configured');
  const kemCt = unb64url(kemB64);
  if (kemCt.length !== ml_kem768_x25519.lengths.cipherText) throw new VaultError('bad KEM ciphertext');
  const sharedSecret = ml_kem768_x25519.decapsulate(kemCt, kp.secretKey);
  const k = await hkdf(sharedSecret, await sha256(kemCt), `msp-bridge/${VERSION}/${context}`);
  const aesKey = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['decrypt']);
  sharedSecret.fill(0);
  k.fill(0);
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64url(ivB64), additionalData: enc.encode(context) },
      aesKey,
      unb64url(ctB64),
    );
    return dec.decode(pt);
  } catch {
    // Wrong context (row swap), tampering, or a key mismatch: all look the same from here.
    throw new VaultError('envelope did not open');
  }
}

export async function needsRewrap(keys: VaultKeys, envelope: string): Promise<boolean> {
  return envelope.split('.')[1] !== (await currentKeyId(keys));
}

/** The context string for an MSP account's API token. */
export const tokenContext = (tenantId: string, accountId: string) => `msp-token|${tenantId}|${accountId}`;
