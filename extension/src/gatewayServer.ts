import * as http from 'http';
import * as https from 'https';
import * as crypto from 'crypto';
import { SecretVault } from './secretVault';

export interface ExtensionGatewayKeyRecord {
  id: string;
  label: string;
  prefix: string;
  keyHash: string;
  scope: 'read-only' | 'swarm-execute';
  status: 'active' | 'paused' | 'revoked';
  allowedModels: string[];
  expiresAt: number | null;
  dailyTokenBudget: number | null;
  dailyRequestBudget: number | null;
  dailyWindowDate: string;
  requestsToday: number;
  tokensToday: number;
  totalRequests: number;
  totalTokens: number;
  accountSwitches: number;
  lastUsedAt: number | null;
}

export interface ExtensionAccountMeta {
  id: string;
  name: string;
  group: string;
  model: string;
  endpoint: string;
  secretKeyRef?: string | null;
  enabled?: boolean;
}

const VIRTUAL_MODELS = [
  { id: 'swarm/auto', owned_by: 'quantapool-swarm', description: 'Dynamic 7-layer routing via Team Director.' },
  { id: 'swarm/hyper', owned_by: 'quantapool-swarm', description: 'Full parallel multi-account build.' },
  { id: 'swarm/max-free', owned_by: 'quantapool-swarm', description: 'Prioritizes free and rolling-window accounts.' },
  { id: 'swarm/best-of-n', owned_by: 'quantapool-swarm', description: 'Races top models for strongest answer.' },
  { id: 'swarm/director', owned_by: 'quantapool-swarm', description: 'Routes directly to strongest reasoning account.' },
  { id: 'swarm/fast', owned_by: 'quantapool-swarm', description: 'Routes to fastest healthy account.' },
];

const ALLOWED_HTTPS_HOSTS = new Set([
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'openrouter.ai',
  'api.openai.com',
  'api.anthropic.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.fireworks.ai',
  'api.together.xyz',
]);

const MAX_BODY_BYTES = 1_048_576;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value.trim(), 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function redactSecrets(text: string): { sanitized: string; count: number } {
  let count = 0;
  let out = text;
  const patterns: RegExp[] = [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{2,}\b/g,
    /\b(?:sk-(?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{18,}|AKIA[0-9A-Z]{16})\b/g,
  ];
  for (const re of patterns) {
    out = out.replace(re, () => {
      count += 1;
      return `[REDACTED_SECRET_${count}]`;
    });
  }
  return { sanitized: out, count };
}

function isModelAllowed(model: string, allowed: string[]): boolean {
  const target = model.trim().toLowerCase();
  for (const raw of allowed) {
    const p = raw.trim().toLowerCase();
    if (p === '*' || p === target) return true;
    if (p.endsWith('/*') && target.startsWith(p.slice(0, -1))) return true;
  }
  return false;
}

function isAllowedUpstream(rawUrl: string, group: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (group === 'ollama') {
      return (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
    }
    return u.protocol === 'https:' && ALLOWED_HTTPS_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function postJson(
  urlStr: string,
  headers: Record<string, string>,
  body: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const transport = u.protocol === 'http:' ? http : https;
    const req = transport.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 45_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 500,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Upstream provider request timed out.'));
    });
    req.write(body);
    req.end();
  });
}

function readRequestJson(req: http.IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

export class ExtensionGatewayServer {
  private server?: http.Server;
  private activePort = 8787;

  constructor(
    private readonly vault: SecretVault,
    private readonly getKeys: () => ExtensionGatewayKeyRecord[],
    private readonly saveKeys: (next: ExtensionGatewayKeyRecord[]) => Promise<void>,
    private readonly getAccounts: () => ExtensionAccountMeta[]
  ) {}

  isRunning(): boolean {
    return Boolean(this.server?.listening);
  }

  getEndpoint(): string {
    return `http://127.0.0.1:${this.activePort}/v1`;
  }

  async start(port: number = 8787): Promise<string> {
    await this.stop();
    const safePort = Number.isFinite(port) && port >= 1024 && port <= 65535 ? Math.round(port) : 8787;
    this.activePort = safePort;

    return new Promise((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        try {
          await this.handleRequest(req, res);
        } catch {
          if (!res.headersSent) {
            sendJson(res, 500, { error: { message: 'Gateway internal error.' } });
          }
        }
      });

      server.once('error', (err) => reject(err));
      // Strictly loopback-only for local IDE safety
      server.listen(safePort, '127.0.0.1', () => {
        this.server = server;
        resolve(this.getEndpoint());
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = undefined;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  private async authenticate(
    authHeader: string | undefined,
    requiredScope: 'read-only' | 'swarm-execute',
    requestedModel?: string
  ): Promise<{ ok: true; key: ExtensionGatewayKeyRecord } | { ok: false; status: number; error: string }> {
    const match = authHeader?.trim().match(/^Bearer\s+(\S+)$/i);
    const token = match ? match[1] : '';
    if (!token || !token.startsWith('sk-swarm-')) {
      return { ok: false, status: 401, error: 'Missing or invalid Bearer API key (sk-swarm-…).' };
    }

    const digest = sha256Hex(token);
    const keys = this.getKeys();
    const found = keys.find((k) => timingSafeHexEqual(k.keyHash, digest));
    if (!found) return { ok: false, status: 401, error: 'Invalid API key.' };
    if (found.status === 'revoked') return { ok: false, status: 401, error: 'This API key has been revoked.' };
    if (found.status === 'paused') return { ok: false, status: 401, error: 'This API key is currently paused.' };
    if (found.expiresAt !== null && Date.now() >= found.expiresAt) {
      return { ok: false, status: 401, error: 'This API key has expired.' };
    }
    if (requiredScope === 'swarm-execute' && found.scope === 'read-only') {
      return { ok: false, status: 403, error: 'This API key is read-only.' };
    }
    if (requestedModel && !isModelAllowed(requestedModel, found.allowedModels)) {
      return { ok: false, status: 403, error: `Model "${requestedModel}" is not allowed for this key.` };
    }

    const today = new Date().toISOString().slice(0, 10);
    const reqToday = found.dailyWindowDate === today ? found.requestsToday : 0;
    const tokToday = found.dailyWindowDate === today ? found.tokensToday : 0;
    if (requiredScope === 'swarm-execute') {
      if (found.dailyRequestBudget !== null && reqToday >= found.dailyRequestBudget) {
        return { ok: false, status: 429, error: 'Daily request budget reached.' };
      }
      if (found.dailyTokenBudget !== null && tokToday >= found.dailyTokenBudget) {
        return { ok: false, status: 429, error: 'Daily token budget reached.' };
      }
    }

    return { ok: true, key: found };
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${this.activePort}`);
    const pathname = reqUrl.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && (pathname === '/health' || pathname === '/v1/health')) {
      const accounts = this.getAccounts().filter((a) => a.enabled !== false);
      const keys = this.getKeys();
      sendJson(res, 200, {
        ok: true,
        service: 'quantapool-extension-gateway',
        mode: 'local-companion',
        privacyShield: true,
        connectedAccounts: accounts.length,
        activeKeys: keys.filter((k) => k.status === 'active').length,
      });
      return;
    }

    if (method === 'GET' && pathname === '/v1/models') {
      const auth = await this.authenticate(req.headers.authorization, 'read-only');
      if (!auth.ok) {
        sendJson(res, auth.status, { error: { message: auth.error } });
        return;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const data = [
        ...VIRTUAL_MODELS.map((m) => ({ ...m, object: 'model', created: nowSec })),
        ...this.getAccounts()
          .filter((a) => a.enabled !== false)
          .map((a) => ({
            id: `${a.group}/${a.model}`,
            object: 'model',
            created: nowSec,
            owned_by: a.group,
            description: a.name,
          })),
      ];
      sendJson(res, 200, { object: 'list', data });
      return;
    }

    if (method === 'GET' && pathname === '/v1/usage') {
      const auth = await this.authenticate(req.headers.authorization, 'read-only');
      if (!auth.ok) {
        sendJson(res, auth.status, { error: { message: auth.error } });
        return;
      }
      sendJson(res, 200, {
        object: 'usage',
        key: {
          id: auth.key.id,
          label: auth.key.label,
          prefix: auth.key.prefix,
          scope: auth.key.scope,
          requestsToday: auth.key.requestsToday,
          tokensToday: auth.key.tokensToday,
          totalRequests: auth.key.totalRequests,
          totalTokens: auth.key.totalTokens,
          accountSwitches: auth.key.accountSwitches,
        },
      });
      return;
    }

    if (method === 'POST' && pathname === '/v1/chat/completions') {
      const body = await readRequestJson(req);
      if (!body) {
        sendJson(res, 400, { error: { message: 'Invalid or oversized JSON body.' } });
        return;
      }

      const requestedModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'swarm/auto';
      const wantStream = Boolean(body.stream);
      const auth = await this.authenticate(req.headers.authorization, 'swarm-execute', requestedModel);
      if (!auth.ok) {
        sendJson(res, auth.status, { error: { message: auth.error } });
        return;
      }

      const accounts = this.getAccounts().filter((a) => a.enabled !== false);
      if (accounts.length === 0) {
        sendJson(res, 503, {
          error: { message: 'No connected provider accounts available inside the extension yet.' },
        });
        return;
      }

      const rawMsgs = Array.isArray(body.messages) ? (body.messages as Array<{ role?: string; content?: string }>) : [];
      let redactedTotal = 0;
      const messages = rawMsgs.map((m) => {
        const resRed = redactSecrets(typeof m.content === 'string' ? m.content : '');
        redactedTotal += resRed.count;
        return { role: m.role || 'user', content: resRed.sanitized };
      });

      const directGroup = requestedModel.includes('/') && !requestedModel.startsWith('swarm/')
        ? requestedModel.split('/')[0].toLowerCase()
        : null;
      const candidates = directGroup
        ? accounts.filter((a) => a.group.toLowerCase() === directGroup)
        : accounts;
      if (candidates.length === 0) {
        sendJson(res, 503, { error: { message: `No connected account matches "${requestedModel}".` } });
        return;
      }

      let outputText = '';
      let totalTokens = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let servedBy = candidates[0];
      let switchedFrom: string | null = null;
      let ok = false;
      let lastError = 'Upstream provider request failed.';

      for (let i = 0; i < candidates.length; i++) {
        const acc = candidates[i];
        const secret = acc.secretKeyRef ? await this.vault.getToken(acc.secretKeyRef) : undefined;
        if (acc.group !== 'ollama' && !secret) {
          lastError = `No key saved in SecretStorage for ${acc.name}.`;
          continue;
        }
        const endpoint =
          acc.group === 'google'
            ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(acc.model)}:generateContent`
            : acc.endpoint;
        if (!isAllowedUpstream(endpoint, acc.group)) {
          lastError = `Blocked disallowed host for ${acc.name}.`;
          continue;
        }

        try {
          if (acc.group === 'google') {
            const payload = JSON.stringify({
              contents: messages
                .filter((m) => m.role !== 'system')
                .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
            });
            const upstream = await postJson(endpoint, { 'x-goog-api-key': secret || '' }, payload);
            const json = JSON.parse(upstream.body) as {
              candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
              usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
              error?: { message?: string };
            };
            if (upstream.status >= 200 && upstream.status < 300) {
              outputText = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
              inputTokens = Number(json.usageMetadata?.promptTokenCount ?? 0);
              outputTokens = Number(json.usageMetadata?.candidatesTokenCount ?? 0);
              totalTokens = Number(json.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens);
              servedBy = acc;
              if (i > 0) switchedFrom = candidates[0].name;
              ok = true;
              break;
            }
            lastError = json.error?.message || `Google returned HTTP ${upstream.status}`;
          } else {
            const payload = JSON.stringify({ model: acc.model, messages, stream: false });
            const headers: Record<string, string> = secret ? { Authorization: `Bearer ${secret}` } : {};
            const upstream = await postJson(endpoint, headers, payload);
            const json = JSON.parse(upstream.body) as {
              choices?: Array<{ message?: { content?: string } }>;
              message?: { content?: string };
              usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
              error?: { message?: string };
            };
            if (upstream.status >= 200 && upstream.status < 300) {
              outputText = json.choices?.[0]?.message?.content ?? json.message?.content ?? '';
              inputTokens = Number(json.usage?.prompt_tokens ?? 0);
              outputTokens = Number(json.usage?.completion_tokens ?? 0);
              totalTokens = Number(json.usage?.total_tokens ?? inputTokens + outputTokens);
              servedBy = acc;
              if (i > 0) switchedFrom = candidates[0].name;
              ok = true;
              break;
            }
            lastError = json.error?.message || `Provider returned HTTP ${upstream.status}`;
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : 'Upstream request error.';
        }
      }

      if (!ok) {
        sendJson(res, 502, { error: { message: lastError } });
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const updatedKeys = this.getKeys().map((k) => {
        if (k.id !== auth.key.id) return k;
        const resetDay = k.dailyWindowDate !== today;
        return {
          ...k,
          dailyWindowDate: today,
          lastUsedAt: Date.now(),
          requestsToday: (resetDay ? 0 : k.requestsToday) + 1,
          tokensToday: (resetDay ? 0 : k.tokensToday) + totalTokens,
          totalRequests: k.totalRequests + 1,
          totalTokens: k.totalTokens + totalTokens,
          accountSwitches: k.accountSwitches + (switchedFrom ? 1 : 0),
        };
      });
      await this.saveKeys(updatedKeys);

      const id = `chatcmpl-${Date.now().toString(36)}`;
      const created = Math.floor(Date.now() / 1000);
      if (wantStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(
          `data: ${JSON.stringify({
            id,
            object: 'chat.completion.chunk',
            created,
            model: requestedModel,
            choices: [{ index: 0, delta: { role: 'assistant', content: outputText }, finish_reason: 'stop' }],
            quantapool: { servedBy: servedBy.name, switchedFrom, privacyRedactedCount: redactedTotal },
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      sendJson(res, 200, {
        id,
        object: 'chat.completion',
        created,
        model: requestedModel,
        choices: [{ index: 0, message: { role: 'assistant', content: outputText }, finish_reason: 'stop' }],
        usage: { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: totalTokens },
        quantapool: { servedBy: servedBy.name, switchedFrom, privacyRedactedCount: redactedTotal },
      });
      return;
    }

    sendJson(res, 404, { error: { message: 'Unknown gateway endpoint.' } });
  }
}
