#!/usr/bin/env node
/**
 * Deployment Health Check Script for QuantaPool.
 * Usage: node scripts/verify-deployment.mjs [baseUrl]
 * Fails with non-zero exit code if /, /auth/callback, /api/health, or /api 404 checks fail.
 */

const baseUrl = (process.argv[2] || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');

async function check(name, fn) {
  const t0 = performance.now();
  try {
    const detail = await fn();
    const ms = Math.round(performance.now() - t0);
    console.log(`PASS  [${ms}ms] ${name} — ${detail}`);
    return true;
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    console.error(`FAIL  [${ms}ms] ${name} — ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function run() {
  console.log(`Checking deployment at ${baseUrl}`);
  const results = [];

  results.push(
    await check('GET / returns non-empty HTML', async () => {
      const res = await fetch(`${baseUrl}/`, { redirect: 'manual' });
      const body = await res.text();
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status} (location: ${res.headers.get('location') || 'none'})`);
      if (!body || body.trim().length < 50) throw new Error('Response body is empty');
      if (!/root/i.test(body)) throw new Error('Missing #root mount element in HTML');
      return `HTTP ${res.status}, ${body.length} bytes`;
    })
  );

  results.push(
    await check('GET /auth/callback is reachable (HTTP 200)', async () => {
      const res = await fetch(`${baseUrl}/auth/callback`, { redirect: 'manual' });
      const body = await res.text();
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}`);
      if (!/QuantaPool/i.test(body)) throw new Error('Missing branded callback HTML');
      if (/postMessage\([^)]*['"]\*['"]\)/.test(body)) throw new Error('Insecure wildcard postMessage detected');
      return `HTTP ${res.status}, ${body.length} bytes`;
    })
  );

  results.push(
    await check('GET /auth/callback?error=access_denied shows error state', async () => {
      const res = await fetch(`${baseUrl}/auth/callback?error=access_denied`, { redirect: 'manual' });
      const body = await res.text();
      if (res.status !== 400) throw new Error(`Expected HTTP 400, got ${res.status}`);
      if (!/Return to QuantaPool/i.test(body)) throw new Error('Missing recovery link on OAuth error page');
      return `HTTP ${res.status}, error recovery page rendered`;
    })
  );

  results.push(
    await check('GET /api/health returns valid secret-free JSON', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}`);
      const json = await res.json();
      if (json.ok !== true) throw new Error('Expected ok: true');
      const raw = JSON.stringify(json);
      if (/AIza|sk-|gsk_|GEMINI_API_KEY|GOOGLE_CLIENT_SECRET/.test(raw)) {
        throw new Error('Sensitive value pattern detected in /api/health');
      }
      return `HTTP ${res.status}, gemini=${json.geminiConfigured}, googleClientId=${json.googleClientIdConfigured}`;
    })
  );

  results.push(
    await check('GET /api/nonexistent returns JSON 404', async () => {
      const res = await fetch(`${baseUrl}/api/nonexistent`);
      if (res.status !== 404) throw new Error(`Expected HTTP 404, got ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) throw new Error(`Expected JSON 404, got ${ct}`);
      return `HTTP ${res.status} JSON`;
    })
  );

  const passed = results.filter(Boolean).length;
  console.log(`\nSummary: ${passed}/${results.length} checks passed.`);
  if (passed !== results.length) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
