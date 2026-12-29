import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  buildMaskedKeyPrefix,
  createGatewayKey,
  generateSwarmApiKey,
  hashGatewayKey,
  recordGatewayKeyUsage,
  rotateGatewayKey,
  timingSafeEqualHex,
  verifyGatewayRequestAuth,
} from './keyManager.ts';
import {
  VIRTUAL_MODEL_ALIASES,
  isModelAllowedByKey,
  listGatewayModels,
  resolveGatewayModelRoute,
} from './modelRouter.ts';
import { createGatewayServer } from './server.ts';
import { ConnectedAccount } from '../src/engine/quotaMath.ts';

function makeAccount(overrides: Partial<ConnectedAccount>): ConnectedAccount {
  return {
    id: overrides.id ?? 'acc-1',
    name: overrides.name ?? 'Test Account',
    group: overrides.group ?? 'google',
    groupLabel: overrides.groupLabel ?? 'Google Gemini',
    model: overrides.model ?? 'gemini-2.5-pro',
    endpoint: overrides.endpoint ?? 'https://generativelanguage.googleapis.com',
    emailOrHint: overrides.emailOrHint ?? 'test@example.com',
    secretRefId: null,
    enabled: overrides.enabled ?? true,
    pinned: false,
    status: overrides.status ?? 'ready',
    lastError: null,
    lastLatencyMs: overrides.lastLatencyMs ?? 120,
    cooldownUntil: overrides.cooldownUntil ?? null,
    cap5hTokens: overrides.cap5hTokens ?? 100_000,
    cap8hTokens: 0,
    capDailyTokens: 0,
    capWeeklyTokens: 0,
    capDailyRequests: 0,
    usageEvents: overrides.usageEvents ?? [],
    rateLimitHeaders: null,
    createdAt: Date.now(),
  };
}

test('generateSwarmApiKey creates unique 256-bit sk-swarm keys', () => {
  const k1 = generateSwarmApiKey();
  const k2 = generateSwarmApiKey();
  assert.match(k1, /^sk-swarm-[A-Za-z0-9_-]{43}$/);
  assert.match(k2, /^sk-swarm-[A-Za-z0-9_-]{43}$/);
  assert.notEqual(k1, k2);
  assert.equal(buildMaskedKeyPrefix(k1), `${k1.slice(0, 13)}…`);
});

test('createGatewayKey stores ONLY SHA-256 hash and never plaintext secret', async () => {
  const created = await createGatewayKey({
    label: 'Cursor Laptop',
    scope: 'swarm-execute',
    allowedModels: ['swarm/*'],
  });
  const serialized = JSON.stringify(created.record);
  assert.ok(!serialized.includes(created.plaintextKey));
  assert.match(created.record.keyHash, /^[a-f0-9]{64}$/);
  const expectedHash = await hashGatewayKey(created.plaintextKey);
  assert.equal(timingSafeEqualHex(created.record.keyHash, expectedHash), true);
  assert.equal(timingSafeEqualHex(created.record.keyHash, '0'.repeat(64)), false);
});

test('verifyGatewayRequestAuth enforces scope, model allowlist, expiry, pause, revocation, and daily budgets', async () => {
  const now = Date.UTC(2026, 11, 29, 12, 0, 0);
  const full = await createGatewayKey({
    label: 'Full Key',
    scope: 'swarm-execute',
    allowedModels: ['swarm/*', 'groq/*'],
    dailyRequestBudget: 2,
    dailyTokenBudget: 1000,
    nowMs: now,
  });
  const ro = await createGatewayKey({
    label: 'Read Only',
    scope: 'read-only',
    allowedModels: ['*'],
    nowMs: now,
  });
  const expired = await createGatewayKey({
    label: 'Expired Key',
    scope: 'swarm-execute',
    allowedModels: ['*'],
    expiresAt: now - 1000,
    nowMs: now - 10_000,
  });

  // Read-only allowed for read-only endpoints, rejected (403) on swarm-execute
  const roRead = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${ro.plaintextKey}`,
    keys: [ro.record],
    requiredScope: 'read-only',
    nowMs: now,
  });
  assert.equal(roRead.ok, true);

  const roExec = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${ro.plaintextKey}`,
    keys: [ro.record],
    requiredScope: 'swarm-execute',
    requestedModel: 'swarm/auto',
    nowMs: now,
  });
  assert.equal(roExec.ok, false);
  assert.equal(roExec.status, 403);

  // Model allowlist check
  assert.equal(isModelAllowedByKey('swarm/hyper', ['swarm/*']), true);
  assert.equal(isModelAllowedByKey('openai/gpt-4.1-mini', ['swarm/*', 'groq/*']), false);
  const disallowedModel = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${full.plaintextKey}`,
    keys: [full.record],
    requiredScope: 'swarm-execute',
    requestedModel: 'openai/gpt-4.1-mini',
    nowMs: now,
  });
  assert.equal(disallowedModel.status, 403);

  // Expired -> 401
  const expiredRes = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${expired.plaintextKey}`,
    keys: [expired.record],
    requiredScope: 'read-only',
    nowMs: now,
  });
  assert.equal(expiredRes.status, 401);

  // Paused -> 401
  const pausedRes = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${full.plaintextKey}`,
    keys: [{ ...full.record, status: 'paused' }],
    requiredScope: 'read-only',
    nowMs: now,
  });
  assert.equal(pausedRes.status, 401);

  // Rotation revokes old key and activates new key
  const rotated = await rotateGatewayKey(full.record, now + 5000);
  const oldAuth = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${full.plaintextKey}`,
    keys: [rotated.revokedRecord, rotated.newRecord],
    requiredScope: 'read-only',
    nowMs: now + 5000,
  });
  assert.equal(oldAuth.status, 401);
  const newAuth = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${rotated.plaintextKey}`,
    keys: [rotated.revokedRecord, rotated.newRecord],
    requiredScope: 'swarm-execute',
    requestedModel: 'swarm/auto',
    nowMs: now + 5000,
  });
  assert.equal(newAuth.ok, true);

  // Daily request budget -> 429, resets next UTC day
  let rec = recordGatewayKeyUsage(full.record, 250, 0, now);
  rec = recordGatewayKeyUsage(rec, 250, 1, now + 1000);
  assert.equal(rec.requestsToday, 2);
  assert.equal(rec.accountSwitches, 1);
  const overBudget = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${full.plaintextKey}`,
    keys: [rec],
    requiredScope: 'swarm-execute',
    requestedModel: 'swarm/auto',
    nowMs: now + 2000,
  });
  assert.equal(overBudget.status, 429);

  const nextDay = await verifyGatewayRequestAuth({
    authHeader: `Bearer ${full.plaintextKey}`,
    keys: [rec],
    requiredScope: 'swarm-execute',
    requestedModel: 'swarm/auto',
    nowMs: now + 24 * 60 * 60 * 1000,
  });
  assert.equal(nextDay.ok, true);
});

test('modelRouter exposes all virtual swarm aliases and routes through MasterLayerDirector', () => {
  const google = makeAccount({
    id: 'g1',
    name: 'Google Pro',
    group: 'google',
    groupLabel: 'Google Gemini',
    model: 'gemini-2.5-pro',
    lastLatencyMs: 280,
  });
  const groq = makeAccount({
    id: 'q1',
    name: 'Groq Fast',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    lastLatencyMs: 70,
  });

  const listed = listGatewayModels([google, groq]);
  assert.equal(listed.object, 'list');
  for (const alias of VIRTUAL_MODEL_ALIASES) {
    assert.ok(listed.data.some((m) => m.id === alias.id), `missing alias ${alias.id}`);
  }
  assert.ok(listed.data.some((m) => m.id === 'google/gemini-2.5-pro'));
  assert.ok(listed.data.some((m) => m.id === 'groq/llama-3.3-70b-versatile'));

  const directorRoute = resolveGatewayModelRoute({
    model: 'swarm/director',
    prompt: 'Design distributed queue',
    accounts: [google, groq],
  });
  assert.equal(directorRoute.targetAccount?.id, 'g1');

  const fastRoute = resolveGatewayModelRoute({
    model: 'swarm/fast',
    prompt: 'Fix typo in button',
    accounts: [google, groq],
  });
  assert.equal(fastRoute.targetAccount?.id, 'q1');

  const directRoute = resolveGatewayModelRoute({
    model: 'groq/llama-3.3-70b-versatile',
    prompt: 'Write helper',
    accounts: [google, groq],
  });
  assert.equal(directRoute.isDirectPassThrough, true);
  assert.equal(directRoute.targetAccount?.id, 'q1');
});

test('live gateway HTTP server handles health, auth, Privacy Shield, failover, JSON & SSE streaming, and 503 with 0 accounts', async () => {
  const full = await createGatewayKey({
    label: 'CLI Test',
    scope: 'swarm-execute',
    allowedModels: ['*'],
  });
  const ro = await createGatewayKey({
    label: 'Metrics Reader',
    scope: 'read-only',
    allowedModels: ['*'],
  });

  const seenPrompts: string[] = [];
  const accPrimary = makeAccount({
    id: 'p1',
    name: 'Primary Google',
    group: 'google',
    model: 'gemini-2.5-pro',
    lastLatencyMs: 140,
  });
  const accBackup = makeAccount({
    id: 'p2',
    name: 'Backup Groq',
    group: 'groq',
    groupLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    lastLatencyMs: 80,
  });

  const gw = createGatewayServer({
    host: '127.0.0.1',
    port: 0,
    accounts: [accPrimary, accBackup],
    keys: [full.record, ro.record],
    customInvoker: async ({ account, messages }) => {
      seenPrompts.push(messages.map((m) => m.content).join('\n'));
      if (account.id === 'p1') {
        return {
          ok: false,
          status: 429,
          outputText: '',
          model: account.model,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          latencyMs: 25,
          error: 'Rate limit exceeded',
        };
      }
      return {
        ok: true,
        status: 200,
        outputText: 'Hello from real backup lane!',
        model: account.model,
        inputTokens: 12,
        outputTokens: 6,
        totalTokens: 18,
        latencyMs: 42,
      };
    },
  });

  await new Promise<void>((resolve) => gw.server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = gw.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Public /health leaks zero secrets
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.ok(!healthText.includes(full.plaintextKey));
    assert.ok(!healthText.includes(full.record.keyHash));
    const health = JSON.parse(healthText);
    assert.equal(health.ok, true);
    assert.equal(health.connectedAccounts, 2);

    // 2. Unauthenticated /v1/models -> 401
    const unauth = await fetch(`${baseUrl}/v1/models`);
    assert.equal(unauth.status, 401);

    // 3. Disallowed Origin blocked (no wildcard CORS)
    const badOrigin = await fetch(`${baseUrl}/v1/models`, {
      headers: {
        Origin: 'https://evil.example.com',
        Authorization: `Bearer ${ro.plaintextKey}`,
      },
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.headers.get('access-control-allow-origin'), null);

    // 4. Read-only key works on /v1/models and /v1/usage, rejected on completions
    const modelsRes = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${ro.plaintextKey}` },
    });
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.ok(modelsJson.data.some((m: { id: string }) => m.id === 'swarm/auto'));

    const roChat = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ro.plaintextKey}`,
      },
      body: JSON.stringify({
        model: 'swarm/auto',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    assert.equal(roChat.status, 403);

    // 5. Full key triggers Privacy Shield + 429 failover + JSON response + usage tracking
    const chatRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${full.plaintextKey}`,
      },
      body: JSON.stringify({
        model: 'swarm/director',
        messages: [{ role: 'user', content: 'Check OPENAI_API_KEY="sk-live-secret1234567890abcd"' }],
      }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = await chatRes.json();
    assert.equal(chatJson.choices[0].message.content, 'Hello from real backup lane!');
    assert.equal(chatJson.quantapool.switchedFrom, 'Primary Google');
    assert.ok(chatJson.quantapool.privacyRedactedCount >= 1);
    assert.ok(seenPrompts.every((p) => !p.includes('sk-live-secret1234567890abcd')));

    // 6. SSE streaming response
    const streamRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${full.plaintextKey}`,
      },
      body: JSON.stringify({
        model: 'swarm/fast',
        stream: true,
        messages: [{ role: 'user', content: 'Say hello' }],
      }),
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
    const sseText = await streamRes.text();
    assert.ok(sseText.includes('chat.completion.chunk'));
    assert.ok(sseText.includes('Hello from real backup lane!'));
    assert.ok(sseText.includes('data: [DONE]'));

    // 7. Real /v1/usage reflects completed requests and switch count
    const usageRes = await fetch(`${baseUrl}/v1/usage`, {
      headers: { Authorization: `Bearer ${full.plaintextKey}` },
    });
    assert.equal(usageRes.status, 200);
    const usageJson = await usageRes.json();
    assert.equal(usageJson.key.totalRequests, 2);
    assert.equal(usageJson.key.totalTokens, 36);
    assert.equal(usageJson.key.accountSwitches, 1);
  } finally {
    await new Promise<void>((resolve) => gw.server.close(() => resolve()));
  }

  // 8. Honest 503 when zero provider accounts are connected
  const emptyGw = createGatewayServer({
    host: '127.0.0.1',
    port: 0,
    accounts: [],
    keys: [full.record],
  });
  await new Promise<void>((resolve) => emptyGw.server.listen(0, '127.0.0.1', () => resolve()));
  const emptyPort = (emptyGw.server.address() as AddressInfo).port;
  try {
    const emptyRes = await fetch(`http://127.0.0.1:${emptyPort}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${full.plaintextKey}`,
      },
      body: JSON.stringify({
        model: 'swarm/auto',
        messages: [{ role: 'user', content: 'Hello?' }],
      }),
    });
    assert.equal(emptyRes.status, 503);
  } finally {
    await new Promise<void>((resolve) => emptyGw.server.close(() => resolve()));
  }
});
