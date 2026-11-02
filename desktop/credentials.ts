import {
  connectorSaveSchema, providerSaveSchema,
  type ConnectorConfig, type ConnectorSave, type ProviderConfig, type ProviderSave,
} from '../src/shared/contracts';
import { WorkspaceStore } from './store';
import { OperationError } from './errors';

export interface CredentialCodec {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string | undefined;
  encryptString(text: string): Buffer;
  decryptString(bytes: Buffer): string;
}

export class CredentialResolver {
  constructor(
    private readonly store: WorkspaceStore,
    private readonly codec: CredentialCodec,
    private readonly environment: Record<string, string | undefined>,
  ) {}

  get secureStorage(): boolean {
    return this.codec.isEncryptionAvailable() && this.codec.getSelectedStorageBackend?.() !== 'basic_text';
  }

  private encryptedKey(config: ProviderConfig | ConnectorConfig, apiKey: string | undefined): Buffer | null | undefined {
    if (config.keyMode !== 'stored') return null;
    if (!this.secureStorage) {
      throw new OperationError('OFE_KEYRING', 'Secure OS credential encryption is unavailable. Use an environment-variable key or configure your OS keyring.');
    }
    if (apiKey) {
      try {
        return this.codec.encryptString(apiKey);
      } catch {
        throw new OperationError('OFE_KEYRING', 'The OS keyring could not encrypt this key. Use an environment-variable key or unlock the OS keyring.');
      }
    }
    if (!this.store.credential(config.id)) {
      throw new OperationError('OFE_KEY_MISSING', 'Enter an API key, or choose an environment variable.');
    }
    return undefined;
  }

  saveProvider(input: ProviderSave): void {
    const parsed = providerSaveSchema.parse(input);
    this.store.saveProvider(parsed.config, this.encryptedKey(parsed.config, parsed.apiKey));
  }

  saveConnector(input: ConnectorSave): void {
    const parsed = connectorSaveSchema.parse(input);
    this.store.saveConnector(parsed.config, this.encryptedKey(parsed.config, parsed.apiKey));
  }

  hasKey(config: ProviderConfig | ConnectorConfig): boolean {
    if (config.keyMode === 'none') return false;
    if (config.keyMode === 'environment') return Boolean(config.keyEnv && this.environment[config.keyEnv]?.trim());
    return Boolean(this.store.credential(config.id));
  }

  providerKey(config: ProviderConfig | ConnectorConfig): string | undefined {
    if (config.keyMode === 'none') return undefined;
    if (config.keyMode === 'environment') {
      const key = config.keyEnv ? this.environment[config.keyEnv]?.trim() : undefined;
      if (!key) throw new OperationError('OFE_KEY_MISSING', 'The configured environment variable is unset. Set it before starting the desktop app.');
      return key;
    }
    if (!this.secureStorage) {
      throw new OperationError('OFE_KEYRING', 'The OS keyring is unavailable. Unlock it or switch to environment-variable credentials.');
    }
    const encrypted = this.store.credential(config.id);
    if (!encrypted) throw new OperationError('OFE_KEY_MISSING', 'The API key is missing. Replace it in Settings.');
    try {
      return this.codec.decryptString(encrypted);
    } catch {
      throw new OperationError('OFE_KEYRING', 'The saved key could not be decrypted. Unlock the OS keyring or replace this key in Settings.');
    }
  }
}
