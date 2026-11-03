import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { OperationError } from './errors.js';

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, value) => { if (error) reject(error); else resolve(value); });
  });
}
export const opaqueToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');

export class SecretBox {
  private readonly key: Buffer;
  constructor(encodedKey: string) {
    this.key = Buffer.from(encodedKey, 'base64');
    if (this.key.length !== 32) throw new Error('A random 32-byte master key is required.');
  }
  encrypt(value: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
  }
  decrypt(value: string, context: string): string {
    try {
      const bytes = Buffer.from(value, 'base64');
      if (bytes.length < 28) throw new Error('Invalid encrypted payload');
      const decipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    } catch { throw new OperationError('OFE_CREDENTIAL', 'The encrypted credential could not be opened. Check the server master key or replace the credential.', 503); }
  }
  csrf(sessionHash: string): string {
    return createHmac('sha256', this.key).update(`csrf:${sessionHash}`).digest('base64url');
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(24);
  const key = await derive(password, salt);
  return `scrypt$131072$8$1$${salt.toString('base64')}$${Buffer.from(key).toString('base64')}`;
}
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, n, r, p, salt, digest] = encoded.split('$');
  if (algorithm !== 'scrypt' || n !== '131072' || r !== '8' || p !== '1' || !salt || !digest) return false;
  const expected = Buffer.from(digest, 'base64');
  if (expected.length !== 64) return false;
  const actual = await derive(password, Buffer.from(salt, 'base64'));
  return timingSafeEqual(actual, expected);
}
export function constantEqual(first: string, second: string): boolean {
  const a = Buffer.from(first);
  const b = Buffer.from(second);
  return a.length === b.length && timingSafeEqual(a, b);
}
