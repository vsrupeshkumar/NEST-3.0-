/* global JsonWebKey, CryptoKeyPair -- WebCrypto dictionary types: TypeScript knows them, ESLint's globals list does not */
/**
 * Signed Context Passports.
 *
 * The seal (SHA-256 over the canonical body) shows that a passport was not
 * edited, but anyone can compute a SHA-256, so it cannot say who made it. A
 * signature can: ContextCourt signs the seal with a per-installation ECDSA
 * P-256 key and the passport carries the public key. A reader checks the
 * signature offline and compares the key's fingerprint with the one the
 * sender's installation shows. They do that once; the browser then remembers
 * the key.
 *
 * What is signed is a canonical array, so neither the signer label, the time
 * nor the key itself can be swapped without breaking the signature:
 *
 *   ["contextcourt.passport.signature", 1, sealDigest, alg, publicKey, signedAt, signer]
 *
 * Limits, stated plainly: a valid signature proves the passport came from
 * whoever holds that key, and nothing about a key never confirmed with its
 * owner; the fingerprint comparison is what binds a key to a sender. The key
 * belongs to the installation, so anyone who can seal a passport there signs
 * with it. A passport made before 0.13.0 has no signature and still verifies
 * by its seal alone.
 */

export const SIGNATURE_ALG = 'ECDSA-P256-SHA256' as const;
const DOMAIN = 'contextcourt.passport.signature';
const SIGNATURE_VERSION = 1;

export interface PassportSignature {
  alg: typeof SIGNATURE_ALG;
  /** Base64 SubjectPublicKeyInfo (DER) of the signing key. */
  publicKey: string;
  /** Base64 IEEE P1363 signature (r || s, 64 bytes). */
  value: string;
  signedAt: string;
  /** Who signed, as the installation names itself. Covered by the signature. */
  signer: string;
}

export interface SigningKey {
  privateKey: CryptoKey;
  /** Base64 SPKI of the matching public key. */
  publicKey: string;
}

/** How a signing key is kept at rest (Forge secret storage). */
export interface StoredSigningKey {
  v: 1;
  alg: typeof SIGNATURE_ALG;
  privateJwk: JsonWebKey;
  publicKey: string;
  createdAt: string;
}

export type SignatureCheck =
  | { state: 'absent' }
  | { state: 'valid'; fingerprint: string; signer: string; signedAt: string }
  | { state: 'invalid'; reason: string };

const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' } as const;

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0) throw new Error('not base64');
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 of the key's DER bytes, lower-case hex. Always recomputed, never read from a file. */
export async function keyFingerprint(publicKey: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', fromB64(publicKey)));
}

/** First 128 bits, grouped for reading aloud: "3F2A 9C11 ...". */
export function formatFingerprint(fingerprint: string): string {
  return (
    fingerprint
      .slice(0, 32)
      .toUpperCase()
      .match(/.{1,4}/g)
      ?.join(' ') ?? ''
  );
}

/**
 * A fresh key pair. In a browser keep `extractable` false: the private key
 * then cannot leave the tab. Forge needs it extractable once, to store it.
 */
export async function generateSigningKey(extractable = false): Promise<SigningKey & { pair: CryptoKeyPair }> {
  const pair = (await crypto.subtle.generateKey(ECDSA_P256, extractable, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  return { privateKey: pair.privateKey, publicKey: toB64(new Uint8Array(spki)), pair };
}

export async function exportSigningKey(key: SigningKey, now: Date): Promise<StoredSigningKey> {
  return {
    v: 1,
    alg: SIGNATURE_ALG,
    privateJwk: await crypto.subtle.exportKey('jwk', key.privateKey),
    publicKey: key.publicKey,
    createdAt: now.toISOString(),
  };
}

export function isStoredSigningKey(v: unknown): v is StoredSigningKey {
  const s = v as StoredSigningKey | null;
  return (
    !!s &&
    s.v === 1 &&
    s.alg === SIGNATURE_ALG &&
    typeof s.publicKey === 'string' &&
    !!s.privateJwk &&
    s.privateJwk.kty === 'EC' &&
    s.privateJwk.crv === 'P-256' &&
    typeof s.privateJwk.d === 'string'
  );
}

/** Import a stored key for signing only; the imported private key is not extractable. */
export async function importSigningKey(stored: StoredSigningKey): Promise<SigningKey> {
  const privateKey = await crypto.subtle.importKey('jwk', stored.privateJwk, ECDSA_P256, false, ['sign']);
  return { privateKey, publicKey: stored.publicKey };
}

function signedMessage(
  digest: string,
  publicKey: string,
  signedAt: string,
  signer: string,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    JSON.stringify([DOMAIN, SIGNATURE_VERSION, digest, SIGNATURE_ALG, publicKey, signedAt, signer]),
  ) as Uint8Array<ArrayBuffer>;
}

/** Sign a seal digest. */
export async function signSeal(
  digest: string,
  key: SigningKey,
  signer: string,
  now: Date,
): Promise<PassportSignature> {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error('a seal digest is 64 hex characters');
  const signedAt = now.toISOString();
  const label = signer.slice(0, 200);
  const value = await crypto.subtle.sign(
    ECDSA_SHA256,
    key.privateKey,
    signedMessage(digest, key.publicKey, signedAt, label),
  );
  return {
    alg: SIGNATURE_ALG,
    publicKey: key.publicKey,
    value: toB64(new Uint8Array(value)),
    signedAt,
    signer: label,
  };
}

/**
 * Check a passport's signature against the key it carries. `valid` means the
 * seal digest was signed by that key; whether the key belongs to the sender
 * is the fingerprint comparison's job.
 */
export async function verifySignature(p: {
  seal: { digest: string };
  signature?: PassportSignature | null;
}): Promise<SignatureCheck> {
  const s = p.signature;
  if (!s) return { state: 'absent' };
  if (s.alg !== SIGNATURE_ALG)
    return { state: 'invalid', reason: `unsupported algorithm ${String(s.alg).slice(0, 40)}` };
  try {
    const key = await crypto.subtle.importKey('spki', fromB64(s.publicKey), ECDSA_P256, false, ['verify']);
    const sig = fromB64(s.value);
    if (sig.length !== 64) return { state: 'invalid', reason: 'malformed signature' };
    const ok = await crypto.subtle.verify(
      ECDSA_SHA256,
      key,
      sig,
      signedMessage(p.seal.digest, s.publicKey, s.signedAt, s.signer),
    );
    if (!ok) return { state: 'invalid', reason: 'the signature does not match this passport' };
    return {
      state: 'valid',
      fingerprint: await keyFingerprint(s.publicKey),
      signer: s.signer,
      signedAt: s.signedAt,
    };
  } catch {
    return { state: 'invalid', reason: 'malformed public key or signature' };
  }
}
