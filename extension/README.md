# QuantaPool Extension (Antigravity / VS Code)

This directory contains the VS Code-compatible extension host scaffolding for QuantaPool.

## Contents

- `package.json`: Activation events, sidebar view container (`quantapool.sidebarView`), commands, and threshold configuration properties.
- `src/extension.ts`: `WebviewViewProvider` for the compact sidebar, `WebviewPanel` for the expanded Command Center, strict CSP nonce builder, `vscode.window.registerUriHandler` OAuth callback listener, and `postMessage` bridge.
- `src/secretVault.ts`: Thin wrapper around `vscode.SecretStorage` so API keys and OAuth tokens stay in the OS keychain rather than workspace settings.

## Build & Package

1. Build the React webview bundle (`npm run build` from the repository root) and copy the built JS/CSS assets into `extension/media/webview.js` and `extension/media/webview.css`.
2. Compile the extension host:
   ```bash
   cd extension
   npm install
   npm run compile
   ```
3. Press `F5` inside Antigravity IDE or VS Code to launch an Extension Development Host with QuantaPool mounted in the Activity Bar.
