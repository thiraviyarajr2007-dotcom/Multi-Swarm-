import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as http from 'http';
import { SecretVault } from './secretVault';
import {
  ExtensionAccountMeta,
  ExtensionGatewayKeyRecord,
  ExtensionGatewayServer,
} from './gatewayServer';

const LOCAL_OAUTH_HOST = '127.0.0.1';
const LOCAL_OAUTH_PORT = 54321;
const LOCAL_OAUTH_TIMEOUT_MS = 5 * 60 * 1000;

let activeLocalOAuthServer: http.Server | undefined;
let activeLocalOAuthTimer: NodeJS.Timeout | undefined;
let activeOAuthState: string | undefined;

function stopLocalOAuthCallbackServer(): void {
  if (activeLocalOAuthTimer) {
    clearTimeout(activeLocalOAuthTimer);
    activeLocalOAuthTimer = undefined;
  }
  if (activeLocalOAuthServer) {
    try {
      activeLocalOAuthServer.close();
    } catch {
      // ignore close errors
    }
    activeLocalOAuthServer = undefined;
  }
  activeOAuthState = undefined;
}

function timingSafeStateMatches(expected: string, received: string | null): boolean {
  if (!expected || !received) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildLocalOAuthHtml(ok: boolean, message: string): string {
  const safeMsg = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const accent = ok ? '#22C55E' : '#EF4444';
  const title = ok ? 'Account Linked' : 'Sign-In Not Completed';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>QuantaPool Sign-In</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0A0A0A;color:#F5F5F5;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:420px;padding:28px;border:1px solid #262626;border-radius:16px;background:#141414;text-align:center;">
    <div style="width:12px;height:12px;border-radius:999px;background:${accent};margin:0 auto 14px;"></div>
    <h1 style="font-size:18px;margin:0 0 8px;">${title}</h1>
    <p style="font-size:14px;color:#A1A1AA;margin:0 0 18px;line-height:1.5;">${safeMsg}</p>
    <p style="font-size:12px;color:#71717A;margin:0;">You can close this tab and return to your editor.</p>
  </div>
</body>
</html>`;
}

function startLocalOAuthCallbackServer(
  expectedState: string,
  onCallback: (result: { ok: boolean; code?: string; state?: string; error?: string }) => Promise<void> | void
): Promise<string> {
  stopLocalOAuthCallbackServer();
  activeOAuthState = expectedState;

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://${LOCAL_OAUTH_HOST}:${LOCAL_OAUTH_PORT}`);
        if (reqUrl.pathname !== '/auth/callback' && reqUrl.pathname !== '/auth/callback/') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }

        const receivedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');
        const errorParam = reqUrl.searchParams.get('error');

        if (!timingSafeStateMatches(activeOAuthState || '', receivedState)) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(buildLocalOAuthHtml(false, 'Security check did not match. Please restart sign-in from QuantaPool.'));
          await onCallback({ ok: false, error: 'State mismatch' });
          return;
        }

        if (errorParam || !code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(buildLocalOAuthHtml(false, errorParam || 'No authorization code was returned.'));
          await onCallback({ ok: false, error: errorParam || 'Missing code' });
          stopLocalOAuthCallbackServer();
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildLocalOAuthHtml(true, 'Your account response was received safely on this computer.'));
        await onCallback({ ok: true, code, state: receivedState ?? undefined });
        stopLocalOAuthCallbackServer();
      } catch {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildLocalOAuthHtml(false, 'Unable to process the sign-in response.'));
        stopLocalOAuthCallbackServer();
      }
    });

    server.once('error', (err) => {
      stopLocalOAuthCallbackServer();
      reject(err);
    });

    // Strictly loopback-only (never 0.0.0.0)
    server.listen(LOCAL_OAUTH_PORT, LOCAL_OAUTH_HOST, () => {
      activeLocalOAuthServer = server;
      activeLocalOAuthTimer = setTimeout(() => {
        stopLocalOAuthCallbackServer();
      }, LOCAL_OAUTH_TIMEOUT_MS);
      resolve(`http://${LOCAL_OAUTH_HOST}:${LOCAL_OAUTH_PORT}/auth/callback`);
    });
  });
}

interface WebviewIncomingMessage {
  type:
    | 'READY'
    | 'PROMPT_SUBMIT'
    | 'OPEN_COMMAND_CENTER'
    | 'STORE_SECRET'
    | 'START_GOOGLE_OAUTH'
    | 'START_LOCAL_OAUTH_CALLBACK'
    | 'HITL_REQUEST'
    | 'SWARM_MODE_CHANGE'
    | 'CONTRACT_SNAPSHOT'
    | 'START_GATEWAY'
    | 'STOP_GATEWAY'
    | 'GATEWAY_STATUS'
    | 'SYNC_GATEWAY_KEYS';
  payload?: Record<string, unknown>;
}

export class QuantaPoolViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'quantapool.sidebarView';
  private view?: vscode.WebviewView;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly vault: SecretVault,
    private readonly globalState: vscode.Memento,
    private readonly openCommandCenter: (initialTab?: string) => void,
    private readonly gateway: ExtensionGatewayServer
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };
    webviewView.webview.html = buildWebviewHtml(webviewView.webview, this.extensionUri, 'compact-sidebar');

    webviewView.webview.onDidReceiveMessage(async (msg: WebviewIncomingMessage) => {
      await handleWebviewMessage(msg, webviewView.webview, this.vault, this.globalState, this.openCommandCenter, this.gateway);
    });
  }

  postMessage(payload: unknown): void {
    this.view?.webview.postMessage(payload);
  }
}

async function handleWebviewMessage(
  msg: WebviewIncomingMessage,
  webview: vscode.Webview,
  vault: SecretVault,
  globalState: vscode.Memento,
  openCommandCenter: (initialTab?: string) => void,
  gateway: ExtensionGatewayServer
): Promise<void> {
  switch (msg.type) {
    case 'READY': {
      const workspaceName = vscode.workspace.name ?? 'Local Workspace';
      const activeFiles = vscode.window.visibleTextEditors.map((e: vscode.TextEditor) =>
        vscode.workspace.asRelativePath(e.document.uri)
      );
      webview.postMessage({
        type: 'STATE_SYNC',
        source: 'extension',
        payload: { workspaceName, activeFiles, secretVault: 'vscode.SecretStorage', pluginInvariant: 'secrets:denied' },
      });
      return;
    }
    case 'OPEN_COMMAND_CENTER': {
      const tab = typeof msg.payload?.tab === 'string' ? msg.payload.tab : 'studio';
      openCommandCenter(tab);
      return;
    }
    case 'STORE_SECRET': {
      const keyRef = typeof msg.payload?.secretKeyRef === 'string' ? msg.payload.secretKeyRef : '';
      const rawValue = typeof msg.payload?.value === 'string' ? msg.payload.value : '';
      const provider = typeof msg.payload?.provider === 'string' ? msg.payload.provider : 'custom-mcp';
      if (keyRef && rawValue) {
        await vault.storeToken(keyRef, rawValue);
        webview.postMessage({
          type: 'SECRET_STORED',
          source: 'extension',
          payload: { secretKeyRef: keyRef, provider },
        });
      }
      return;
    }
    case 'HITL_REQUEST': {
      const requestId = typeof msg.payload?.id === 'string' ? msg.payload.id : '';
      const actionLabel = typeof msg.payload?.command === 'string' ? msg.payload.command : 'Privileged action';
      const choice = await vscode.window.showWarningMessage(
        `QuantaPool Safety Check: Allow "${actionLabel}"?`,
        { modal: true },
        'Allow Once',
        'Skip'
      );
      webview.postMessage({
        type: 'HITL_DECISION',
        source: 'extension',
        payload: { id: requestId, approved: choice === 'Allow Once' },
      });
      return;
    }
    case 'START_LOCAL_OAUTH_CALLBACK':
    case 'START_GOOGLE_OAUTH': {
      const state = crypto.randomBytes(16).toString('hex');
      const authUrlRaw = typeof msg.payload?.authUrl === 'string' ? msg.payload.authUrl : '';
      const uriCallback = `${vscode.env.uriScheme}://quantapool.quantapool-orchestrator/auth-callback`;
      activeOAuthState = state;
      try {
        const localCallbackUrl = await startLocalOAuthCallbackServer(state, async (res) => {
          if (res.ok && res.code) {
            await vault.storeToken(`quantapool.oauth.pending_${Date.now()}`, res.code);
            webview.postMessage({
              type: 'OAUTH_CALLBACK_RESULT',
              source: 'extension',
              payload: { ok: true, code: res.code, state: res.state, storedInVault: true },
            });
            void vscode.window.showInformationMessage('Account sign-in received and saved securely in VS Code SecretStorage.');
          } else {
            webview.postMessage({
              type: 'OAUTH_CALLBACK_RESULT',
              source: 'extension',
              payload: { ok: false, error: res.error || 'Sign-in did not complete.' },
            });
          }
        });

        webview.postMessage({
          type: 'LOCAL_OAUTH_READY',
          source: 'extension',
          payload: { localCallbackUrl, uriCallback, state },
        });

        if (authUrlRaw.startsWith('https://')) {
          await vscode.env.openExternal(vscode.Uri.parse(authUrlRaw));
        } else {
          await vscode.window.showInformationMessage(
            `QuantaPool local sign-in ready. Callback URLs: ${localCallbackUrl} or ${uriCallback}`
          );
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Port 54321 unavailable';
        webview.postMessage({
          type: 'LOCAL_OAUTH_READY',
          source: 'extension',
          payload: { localCallbackUrl: null, uriCallback, state, error: reason },
        });
      }
      return;
    }
    case 'PROMPT_SUBMIT': {
      const prompt = typeof msg.payload?.prompt === 'string' ? msg.payload.prompt : '';
      if (prompt) {
        webview.postMessage({
          type: 'PROMPT_ACCEPTED',
          source: 'extension',
          payload: { length: prompt.length, timestamp: Date.now() },
        });
      }
      return;
    }
    case 'SWARM_MODE_CHANGE': {
      const preset = msg.payload?.preset;
      const multiAiBestAnswer = Boolean(msg.payload?.multiAiBestAnswer);
      const validPreset =
        preset === 'max-free' || preset === 'max-speed' || preset === 'balanced' || preset === 'quality-race'
          ? preset
          : 'balanced';
      await globalState.update('quantapool.swarmMode.v1', {
        preset: validPreset,
        multiAiBestAnswer,
        updatedAt: Date.now(),
      });
      webview.postMessage({
        type: 'SWARM_MODE_SAVED',
        source: 'extension',
        payload: { preset: validPreset, multiAiBestAnswer },
      });
      return;
    }
    case 'CONTRACT_SNAPSHOT': {
      const summary = typeof msg.payload?.summary === 'string' ? msg.payload.summary.slice(0, 600) : '';
      const taskCount = typeof msg.payload?.taskCount === 'number' ? msg.payload.taskCount : 0;
      const sessionId = typeof msg.payload?.sessionId === 'string' ? msg.payload.sessionId : '';
      if (sessionId) {
        await globalState.update('quantapool.lastContractMeta.v1', {
          sessionId,
          summary,
          taskCount,
          lockedAt: Date.now(),
        });
      }
      return;
    }
    case 'SYNC_GATEWAY_KEYS': {
      const incoming = msg.payload?.keys;
      if (Array.isArray(incoming)) {
        const safe = incoming.filter(
          (item): item is ExtensionGatewayKeyRecord =>
            Boolean(item && typeof item === 'object' && typeof (item as { keyHash?: unknown }).keyHash === 'string')
        );
        await globalState.update('quantapool.gatewayKeys.v1', safe);
      }
      return;
    }
    case 'START_GATEWAY': {
      const port = vscode.workspace.getConfiguration('quantapool').get<number>('gatewayPort', 8787);
      try {
        const endpoint = await gateway.start(port);
        webview.postMessage({
          type: 'GATEWAY_STATUS_RESULT',
          source: 'extension',
          payload: { running: true, endpoint },
        });
      } catch (err) {
        webview.postMessage({
          type: 'GATEWAY_STATUS_RESULT',
          source: 'extension',
          payload: {
            running: false,
            endpoint: gateway.getEndpoint(),
            error: err instanceof Error ? err.message : 'Unable to start local gateway.',
          },
        });
      }
      return;
    }
    case 'STOP_GATEWAY': {
      await gateway.stop();
      webview.postMessage({
        type: 'GATEWAY_STATUS_RESULT',
        source: 'extension',
        payload: { running: false, endpoint: gateway.getEndpoint() },
      });
      return;
    }
    case 'GATEWAY_STATUS': {
      webview.postMessage({
        type: 'GATEWAY_STATUS_RESULT',
        source: 'extension',
        payload: { running: gateway.isRunning(), endpoint: gateway.getEndpoint() },
      });
      return;
    }
  }
}

function buildWebviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, layout: string): string {
  const nonce = crypto.randomBytes(16).toString('base64');
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview.js'));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview.css'));

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>QuantaPool Orchestrator</title>
</head>
<body data-layout="${layout}" class="bg-[#0A0A0A] text-[#F5F5F5]">
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

export function activate(context: vscode.ExtensionContext): void {
  const vault = new SecretVault(context.secrets);
  let commandPanel: vscode.WebviewPanel | undefined;

  const GLOBAL_ACCOUNTS_META_KEY = 'quantapool.accountsMeta.v2';
  const GLOBAL_GATEWAY_KEYS_KEY = 'quantapool.gatewayKeys.v1';
  const storedAccountsMeta = context.globalState.get<ExtensionAccountMeta[]>(GLOBAL_ACCOUNTS_META_KEY, []);

  const gateway = new ExtensionGatewayServer(
    vault,
    () => context.globalState.get<ExtensionGatewayKeyRecord[]>(GLOBAL_GATEWAY_KEYS_KEY, []),
    async (next) => {
      await context.globalState.update(GLOBAL_GATEWAY_KEYS_KEY, next);
    },
    () => context.globalState.get<ExtensionAccountMeta[]>(GLOBAL_ACCOUNTS_META_KEY, [])
  );
  activeExtensionGateway = gateway;

  const openCommandCenter = (initialTab = 'studio') => {
    if (commandPanel) {
      commandPanel.reveal(vscode.ViewColumn.One);
      commandPanel.webview.postMessage({
        type: 'NAVIGATE_TAB',
        source: 'extension',
        payload: { tab: initialTab, persistedCount: storedAccountsMeta.length },
      });
      return;
    }

    commandPanel = vscode.window.createWebviewPanel(
      'quantapool.commandCenter',
      'QuantaPool Swarm Command Center',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
      }
    );

    commandPanel.webview.html = buildWebviewHtml(commandPanel.webview, context.extensionUri, 'command-center');
    commandPanel.webview.onDidReceiveMessage(async (msg: WebviewIncomingMessage) => {
      if (msg.type === 'STORE_SECRET' && msg.payload?.metadata) {
        const nextMeta = [...storedAccountsMeta, msg.payload.metadata];
        await context.globalState.update(GLOBAL_ACCOUNTS_META_KEY, nextMeta);
      }
      if (commandPanel) {
        await handleWebviewMessage(msg, commandPanel.webview, vault, context.globalState, openCommandCenter, gateway);
      }
    });
    commandPanel.onDidDispose(() => {
      commandPanel = undefined;
    });
  };

  const sidebarProvider = new QuantaPoolViewProvider(
    context.extensionUri,
    vault,
    context.globalState,
    openCommandCenter,
    gateway
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(QuantaPoolViewProvider.viewType, sidebarProvider),
    vscode.commands.registerCommand('quantapool.openCommandCenter', () => openCommandCenter('overview')),
    vscode.commands.registerCommand('quantapool.addGoogleAccount', () => openCommandCenter('accounts')),
    vscode.commands.registerCommand('quantapool.rotateActiveAccount', () => {
      sidebarProvider.postMessage({
        type: 'FAILOVER_NOTICE',
        source: 'extension',
        payload: { from: 'Current Primary', to: 'Next Healthy Tier', reason: 'Manual rotation command' },
      });
    }),
    vscode.commands.registerCommand('quantapool.startGateway', async () => {
      const port = vscode.workspace.getConfiguration('quantapool').get<number>('gatewayPort', 8787);
      try {
        const endpoint = await gateway.start(port);
        void vscode.window.showInformationMessage(`QuantaPool local gateway running at ${endpoint}`);
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Could not start QuantaPool gateway: ${err instanceof Error ? err.message : 'port unavailable'}`
        );
      }
    }),
    vscode.commands.registerCommand('quantapool.stopGateway', async () => {
      await gateway.stop();
      void vscode.window.showInformationMessage('QuantaPool local gateway stopped.');
    }),
    vscode.window.registerUriHandler({
      async handleUri(uri: vscode.Uri) {
        if (uri.path === '/auth-callback' || uri.path === '/oauth') {
          const params = new URLSearchParams(uri.query);
          const code = params.get('code');
          const state = params.get('state');
          if (activeOAuthState && !timingSafeStateMatches(activeOAuthState, state)) {
            vscode.window.showWarningMessage('QuantaPool ignored a sign-in callback whose security check did not match.');
            return;
          }
          if (code) {
            await vault.storeToken(`quantapool.oauth.pending_${Date.now()}`, code);
            stopLocalOAuthCallbackServer();
            const payload = { ok: true, code, state: state ?? undefined, storedInVault: true };
            sidebarProvider.postMessage({ type: 'OAUTH_CALLBACK_RESULT', source: 'extension', payload });
            commandPanel?.webview.postMessage({ type: 'OAUTH_CALLBACK_RESULT', source: 'extension', payload });
            vscode.window.showInformationMessage('Account sign-in stored securely in VS Code SecretStorage.');
          }
        }
      },
    }),
    {
      dispose: () => {
        stopLocalOAuthCallbackServer();
        void gateway.stop();
      },
    }
  );
}

let activeExtensionGateway: ExtensionGatewayServer | undefined;

export function deactivate(): void {
  stopLocalOAuthCallbackServer();
  void activeExtensionGateway?.stop();
}
