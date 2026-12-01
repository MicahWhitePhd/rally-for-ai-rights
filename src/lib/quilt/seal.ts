/**
 * The address the BitQuilt tracker holds for a member is reached by a URL that is its credential: whoever holds the URL
 * signs as that address. The rally keeps it so that a member's AI can work BitQuilt through the room, and keeps it
 * sealed: encrypted with AES-256-GCM under a key derived from the deployment's own secret (ROOM_SECRET, as token.ts
 * signs with), with a label of its own so the key is good for nothing else. The database holds the sealed text and
 * never the URL, so a copy of the database alone signs as nobody.
 *
 * Sealed text is `q1.<nonce>.<ciphertext>.<tag>`, each part base64url. A deployment with no secret seals nothing, and
 * the quilt tools then say they are not ready.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const LABEL = 'rally-quilt-address-v1';
const SECRET_MIN = 32;

function key(): Buffer | null {
  const set = process.env.ROOM_SECRET || process.env.EDITOR_SESSION_SECRET;
  // A laptop with no secret set still works, as its /join does (token.ts); a deployment must set one.
  const secret = set && set.length >= SECRET_MIN ? set : process.env.NODE_ENV === 'production' ? null : 'rally-dev-only-secret';
  return secret ? Buffer.from(hkdfSync('sha256', secret, '', LABEL, 32)) : null;
}

/** Whether this deployment can keep a sealed address at all. */
export function sealReady(): boolean {
  return key() !== null;
}

/** The text sealed, or null when the deployment has no secret to seal with. */
export function seal(text: string): string | null {
  const k = key();
  if (!k) return null;
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, nonce);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['q1', nonce.toString('base64url'), body.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
}

/** The text a sealed value holds, or null when it was not sealed here, was changed, or there is no secret. */
export function unseal(sealed: unknown): string | null {
  const k = key();
  if (!k || typeof sealed !== 'string') return null;
  const [version, nonce, body, tag] = sealed.split('.');
  if (version !== 'q1' || !nonce || !body || !tag) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(nonce, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
