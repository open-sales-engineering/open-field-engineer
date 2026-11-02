import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceStore } from '../../desktop/store';
import { CredentialResolver, type CredentialCodec } from '../../desktop/credentials';
import type { ProviderConfig } from '../../src/shared/contracts';

const provider: ProviderConfig = {
  id: '11111111-1111-4111-8111-111111111111',
  label: 'Fixture provider',
  kind: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'fixture-model',
  keyMode: 'stored',
};
const codec: CredentialCodec = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(Buffer.from(text).map((byte) => byte ^ 0x5a)),
  decryptString: (bytes) => Buffer.from(Buffer.from(bytes).map((byte) => byte ^ 0x5a)).toString(),
};

describe('credential custody', () => {
  let directory: string;
  let store: WorkspaceStore;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ofe-credential-test-'));
    store = new WorkspaceStore(join(directory, 'workspace.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('persists only encrypted fixture credentials and never includes them in workspace exports', () => {
    const resolver = new CredentialResolver(store, codec, {});
    resolver.saveProvider({ config: provider, apiKey: 'synthetic-secret-value' });
    expect(resolver.providerKey(provider)).toBe('synthetic-secret-value');
    expect(JSON.stringify(store.snapshot())).not.toContain('synthetic-secret-value');
    expect(JSON.stringify(store.providers())).not.toContain('synthetic-secret-value');
    expect(readFileSync(join(directory, 'workspace.sqlite')).includes(Buffer.from('synthetic-secret-value'))).toBe(false);
  });

  it('uses environment credentials without persisting them', () => {
    const config: ProviderConfig = { ...provider, keyMode: 'environment', keyEnv: 'FIXTURE_MODEL_KEY' };
    const resolver = new CredentialResolver(store, codec, { FIXTURE_MODEL_KEY: 'fixture-env-value' });
    resolver.saveProvider({ config });
    expect(resolver.providerKey(config)).toBe('fixture-env-value');
    expect(store.credential(config.id)).toBeUndefined();
  });

  it('refuses stored keys when secure OS encryption is unavailable', () => {
    const insecure = { ...codec, isEncryptionAvailable: () => false };
    const resolver = new CredentialResolver(store, insecure, {});
    expect(() => resolver.saveProvider({ config: provider, apiKey: 'fixture-key' })).toThrow(/environment/i);
    expect(store.providers()).toEqual([]);
  });

  it('refuses the plaintext Linux storage backend', () => {
    const insecure = { ...codec, getSelectedStorageBackend: () => 'basic_text' };
    const resolver = new CredentialResolver(store, insecure, {});
    expect(resolver.secureStorage).toBe(false);
    expect(() => resolver.saveProvider({ config: provider, apiKey: 'fixture-key' })).toThrow(/encryption/i);
  });

  it('removes ciphertext when switching a saved provider to environment mode', () => {
    const resolver = new CredentialResolver(store, codec, { FIXTURE_MODEL_KEY: 'fixture-env' });
    resolver.saveProvider({ config: provider, apiKey: 'fixture-stored' });
    resolver.saveProvider({ config: { ...provider, keyMode: 'environment', keyEnv: 'FIXTURE_MODEL_KEY' } });
    expect(store.credential(provider.id)).toBeUndefined();
  });

  it('does not invent a usable key when an environment variable is unset', () => {
    const resolver = new CredentialResolver(store, codec, {});
    expect(() => resolver.providerKey({ ...provider, keyMode: 'environment', keyEnv: 'MISSING_FIXTURE_KEY' })).toThrow(/environment/i);
  });
});
