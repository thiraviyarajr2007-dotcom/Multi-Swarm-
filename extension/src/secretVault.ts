import * as vscode from 'vscode';

/**
 * Wrapper around VS Code SecretStorage API so OAuth tokens and API keys
 * are always persisted inside the OS keychain instead of settings.json.
 */
export class SecretVault {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async storeToken(keyRef: string, token: string): Promise<void> {
    if (!keyRef.trim() || !token.trim()) {
      throw new Error('Secret reference and value are required.');
    }
    await this.secrets.store(keyRef, token);
  }

  async getToken(keyRef: string): Promise<string | undefined> {
    return this.secrets.get(keyRef);
  }

  async deleteToken(keyRef: string): Promise<void> {
    await this.secrets.delete(keyRef);
  }

  async hasToken(keyRef: string): Promise<boolean> {
    const val = await this.secrets.get(keyRef);
    return Boolean(val && val.length > 0);
  }
}
