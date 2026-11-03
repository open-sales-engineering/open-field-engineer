import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { SecretBox, hashPassword, verifyPassword } from '../../apps/server/src/cryptography';
import { accountContext, boundedText } from '../../apps/server/src/context';
import { workspaceSchema } from '@ofe/contracts';

describe('server credential protection and local scope', () => {
  it('requires a valid server encryption key and binds ciphertext to its owner context', () => {
    expect(() => new SecretBox('invalid')).toThrow();
    const box = new SecretBox(randomBytes(32).toString('base64'));
    const encrypted = box.encrypt('synthetic-secret','workspace:user:provider');
    expect(encrypted).not.toContain('synthetic-secret');
    expect(box.decrypt(encrypted,'workspace:user:provider')).toBe('synthetic-secret');
    expect(() => box.decrypt(encrypted,'workspace:other-user:provider')).toThrow();
  });
  it('hashes passwords with a fresh salt and verifies only the correct fixture password', async () => {
    const a = await hashPassword('Synthetic-password-42!');
    const b = await hashPassword('Synthetic-password-42!');
    expect(a).not.toBe(b);
    expect(await verifyPassword('Synthetic-password-42!',a)).toBe(true);
    expect(await verifyPassword('Wrong synthetic password',a)).toBe(false);
    expect(await verifyPassword('fixture','invalid')).toBe(false);
  });
  it('never exposes account records without an explicit selected account', () => {
    const empty = workspaceSchema.parse({revision:0,accounts:[],opportunities:[],engagements:[],tasks:[],artifacts:[],threads:[]});
    expect(accountContext(empty).tools).toEqual([]);
    expect(accountContext(empty).sourceIds).toEqual([]);
  });
  it('bounds multibyte tool evidence and marks truncation', () => {
    const text = boundedText('漢'.repeat(10_000),1000);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(1000);
    expect(text).toContain('truncated');
  });
});
