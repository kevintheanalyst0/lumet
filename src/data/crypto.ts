// Passphrase encryption for the cloud backup. WebCrypto only, no dependencies.
// Envelope (one string): "lumet1.<salt>.<iv>.<ciphertext>", each part base64url. Wrong passphrase or any
// tampering makes AES-GCM authentication fail, which we report as one clear error.

const VERSION = 'lumet1';
const ITERATIONS = 250_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export class CryptoError extends Error {
  constructor(
    readonly code: 'bad-passphrase' | 'malformed',
    message: string,
  ) {
    super(message);
    this.name = 'CryptoError';
  }
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(text: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (text.length % 4)) % 4);
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptText(plain: string, passphrase: string, iterations = ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)));
  return [VERSION, toB64(salt), toB64(iv), toB64(cipher)].join('.');
}

export async function decryptText(envelope: string, passphrase: string, iterations = ITERATIONS): Promise<string> {
  const parts = envelope.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new CryptoError('malformed', 'El respaldo en la nube no tiene un formato válido');
  let salt: Uint8Array<ArrayBuffer>, iv: Uint8Array<ArrayBuffer>, cipher: Uint8Array<ArrayBuffer>;
  try {
    [salt, iv, cipher] = [fromB64(parts[1]!), fromB64(parts[2]!), fromB64(parts[3]!)];
  } catch {
    throw new CryptoError('malformed', 'El respaldo en la nube no tiene un formato válido');
  }
  const key = await deriveKey(passphrase, salt, iterations);
  try {
    return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher));
  } catch {
    throw new CryptoError('bad-passphrase', 'La frase de cifrado no coincide, o el respaldo está dañado');
  }
}
