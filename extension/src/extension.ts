import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { SecretVault } from './secretVault';

interface WebviewIncomingMessage {
  type:
    | 'READY'
    | 'PROMPT_SUBMIT'
    | 'OPEN_COMMAND_CENTER'
    | 'STORE_SECRET'
    | 'START_GOOGLE_OAUTH'
    | 'HITL_REQUEST'
    | 'SWARM_MODE_CHANGE'
    | 'CONTRACT_SNAPSHOT';
  payload?: Record<string, unknown>;
}

export class QuantaPoolViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'quantapool.sidebarView';
  private view?: vscode.WebviewView;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly vault: SecretVault,
    private readonly globalState: vscode.Memento,
    private readonly openCommandCenter: (initialTab?: string) => void
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };
    webviewView.webview.html = buildWebviewHtml(webviewView.webview, this.extensionUri, 'compact-sidebar');

    webviewView.webview.onDidReceiveMessage(async (msg: WebviewIncomingMessage) => {
      await handleWebviewMessage(msg, webviewView.webview, this.vault, this.globalState, this.openCommandCenter);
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
  openCommandCenter: (initialTab?: string) => void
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
    case 'START_GOOGLE_OAUTH': {
      const state = crypto.randomBytes(16).toString('hex');
      const callbackUri = vscode.Uri.parse(`${vscode.env.uriScheme}://quantapool.quantapool-orchestrator/oauth?state=${state}`);
      const externalCallback = await vscode.env.asExternalUri(callbackUri);
      await vscode.window.showInformationMessage(
        `QuantaPool OAuth handler ready. Configure OAuth redirect URI: ${externalCallback.toString()}`
      );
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
        preset === 'max-speed' || preset === 'balanced' || preset === 'quality-race'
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
  const storedAccountsMeta = context.globalState.get<unknown[]>(GLOBAL_ACCOUNTS_META_KEY, []);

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
        await handleWebviewMessage(msg, commandPanel.webview, vault, context.globalState, openCommandCenter);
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
    openCommandCenter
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
    vscode.window.registerUriHandler({
      async handleUri(uri: vscode.Uri) {
        if (uri.path === '/oauth') {
          const params = new URLSearchParams(uri.query);
          const code = params.get('code');
          if (code) {
            await vault.storeToken(`quantapool.oauth.pending_${Date.now()}`, code);
            vscode.window.showInformationMessage('Google OAuth token stored securely in VS Code SecretStorage.');
          }
        }
      },
    })
  );
}

export function deactivate(): void {
  // Cleanup managed by context.subscriptions
}
