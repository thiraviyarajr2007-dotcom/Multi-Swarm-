# Google AI Studio engineering prompt — QuantaPool multi-swarm production fix

You are modifying the existing GitHub repository **Multi-Swarm-**. Do not rebuild the product from zero. Preserve the existing real 4-wave swarm engine, provider failover, OAuth PKCE, DLP Privacy Shield, Web Crypto vault, skill importer, plugin scope checks, diagnostics, and VS Code/Antigravity extension scaffold.

The product should feel like a lightweight Claude Code-style command center:

- One clear Build workspace.
- Real connected accounts only. Never seed fake accounts, fake credits, fake timers, or demo chat output.
- A Chief Architect / Planner wave.
- Parallel Builder / Implementer lanes.
- An independent cross-provider Auditor wave.
- Small Fixer / Healer lanes for critical findings.
- Automatic 429, 5xx, timeout, and network failover with the complete prompt/context preserved.
- User approval before destructive actions.
- No API key or OAuth token in localStorage, logs, URLs, HTML, or diagnostics.

## Current repository facts

The existing repository already contains:

- `src/engine/waveOrchestrator.ts`: four-wave orchestration with `Promise.allSettled`, parallel builders, independent audit, and micro-healers.
- `src/engine/providerClient.ts`: real provider calls and failover.
- `src/engine/securityFirewall.ts`: secret redaction and prompt-injection checks.
- `src/auth/oauthRedirectManager.ts`: PKCE and Google Account Chooser flow.
- `src/store/superAgentStore.ts`: Zustand state, encrypted secret references, persistence, presets, skills, plugins, and diagnostics.
- `scripts/verify-deployment.mjs`: deployment smoke checks.
- `src/engine/productionAudit.test.ts`: 24 passing tests in the current checkout.

Do not remove or replace this architecture with mock data.

## Evidence-based problems to fix

1. A clean `npm install` fails with an `ERESOLVE` peer dependency conflict because Vite 8 resolves `esbuild@0.25.x` while Vite 8.4 requires `esbuild@^0.27.0 || ^0.28.0`.
2. With legacy peer resolution, `npm run lint` passes, but `npm run build` fails because Recharts imports `react-is` and the package is not declared.
3. PageSpeed desktop report for `https://omniagen.ai.studio` shows:
   - Performance 100, Accessibility 95, Best Practices 100, SEO 100.
   - FCP 0.4s, LCP 0.4s, TBT 0ms, CLS 0.001, Speed Index 0.5s.
   - Initial JavaScript about 789 KB transfer, with about 560 KB estimated unused.
   - Render-blocking savings about 210 ms.
   - Google Fonts adds a 210 ms request and about 48 KB font transfer.
   - Critical path reaches `/api/health` at about 718 ms.
4. The deployed shared URL previously returned HTTP 404 for `/` and `/auth/callback`. The server source has the correct Express callback and SPA fallback, so deployment must actually build and start this `server.ts` instead of serving an empty/static wrong revision.
5. The external clean browser was redirected to Google AI Studio authentication on the dev URL. The app’s own OAuth builder correctly sets `prompt=select_account consent`; preserve that behavior and make the app callback route reachable on the same origin.

## Required implementation changes

### 1. Fix package versions and build dependencies

Update `package.json` so a normal install works without `--legacy-peer-deps`.

Use compatible explicit versions:

```json
{
  "name": "quantapool-multi-swarm",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "tsx server.ts",
    "start": "NODE_ENV=production tsx server.ts",
    "build": "vite build",
    "preview": "vite preview",
    "clean": "rm -rf dist",
    "lint": "tsc --noEmit",
    "test": "tsx --test src/engine/productionAudit.test.ts",
    "verify:deploy": "node scripts/verify-deployment.mjs"
  }
}
```

Keep the existing dependencies, but make these versions explicit and add the missing package:

```json
"react": "19.0.1",
"react-dom": "19.0.1",
"react-is": "19.0.0",
"vite": "8.4.6",
"esbuild": "0.28.2",
"recharts": "3.11.3"
```

Regenerate and commit the lockfile that belongs to the package manager used by the project. Do not tell the user to use `--force` or `--legacy-peer-deps`.

### 2. Fix Vite config and split the initial bundle

Update `vite.config.ts`.

- Replace `__dirname` usage with `fileURLToPath(import.meta.url)` and `dirname` so the native config warning disappears.
- Keep Tailwind, React, asset copying, React dedupe, and `DISABLE_HMR` behavior.
- Add production chunking so the first route does not load Recharts and all view code at once.
- Keep initial entry JavaScript under 350 KB where practical.

Use this pattern and adapt it to the current file:

```ts
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig(() => ({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'copy-unbundled-src-assets',
      apply: 'build',
      closeBundle(error?: Error) {
        if (error) return;
        const distDir = path.resolve(__dirname, 'dist');
        const srcAssets = path.resolve(__dirname, 'src/assets');
        const distAssets = path.resolve(distDir, 'src/assets');
        if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
          fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
        }
      },
    },
  ],
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react-is', 'lucide-react'],
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'react-is'],
    alias: { '@': path.resolve(__dirname, '.') },
  },
  build: {
    chunkSizeWarningLimit: 350,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-is'],
          icons: ['lucide-react'],
          charts: ['recharts'],
        },
      },
    },
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
}));
```

If the installed Vite/Rolldown version rejects `rollupOptions`, use the equivalent `rolldownOptions.output` syntax supported by that exact installed version. Do not externalize React, Recharts, or `react-is`.

### 3. Lazy-load non-Build views and charts

In `src/App.tsx`:

- Keep `BuildView`, `AccountsLeftRail`, `CompactAntigravityPanel`, and the modal in the initial route.
- Convert `AccountsPowerView`, `SkillsPluginsView`, and `SafetySpeedView` to `React.lazy(() => import(...))`.
- Wrap the conditional view area in a small dark Suspense fallback with a fixed minimum height so the layout does not shift.
- Preserve all current props and behavior.

In `src/components/claude/AccountsPowerView.tsx`:

- Keep Recharts functionality.
- Do not import chart code from the initial Build route.
- If necessary, move the chart into a lazy child component such as `QuotaCharts.tsx`.
- Render a stable empty state when there are zero real accounts. Never render fabricated quota values.

### 4. Remove render-blocking font dependency

Do not load Google Fonts from CSS or HTML during the critical path.

Use a system-first font stack in `index.html` and `src/index.css`, for example:

```css
:root {
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", sans-serif;
}

code, pre, .font-mono {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}
```

Remove the Google Fonts `<link>` tags from `index.html`. Keep the same visual hierarchy and dark obsidian style. Do not introduce another remote font request.

### 5. Make production serving and callback deployment-safe

Keep the existing Express routes, but make the production contract explicit:

- `GET /` must return non-empty `dist/index.html` with `#root`.
- `GET /auth/callback` and `/auth/callback/` must return branded callback HTML with HTTP 200 for a bare probe.
- `GET /auth/callback?error=access_denied` must return HTTP 400 and a recovery link.
- `GET /api/health` must return HTTP 200 JSON with no secrets.
- Unknown `/api/*` must return JSON HTTP 404.
- Missing production assets must return branded HTTP 404, not SPA HTML.
- If `dist/index.html` is missing, return branded HTTP 503 with a clear build message.

Export the Express app factory for testability without starting a second listener:

```ts
export async function createApp() {
  const app = express();
  // existing middleware and routes
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  createApp().then((app) => {
    app.listen(PORT, HOST, () => {
      console.log(`QuantaPool server listening on port ${PORT}`);
    });
  }).catch((err) => {
    console.error('Failed to start QuantaPool server:', err);
    process.exit(1);
  });
}
```

Adapt this to the current implementation and ensure the app still starts with `npm start`.

### 6. Correct the deployment command

Add or update the deployment configuration so the deployed service executes:

```bash
npm ci
npm run build
npm start
```

Set:

```text
NODE_ENV=production
PORT=8080
```

Set `APP_URL` to the actual deployed origin including no trailing slash. Do not hardcode the temporary development URL. Ensure the platform routes all traffic to the container port from `PORT`.

The release must run `npm run verify:deploy "$APP_URL"` after deployment. Do not mark the deployment healthy if `/` or `/auth/callback` returns 404.

### 7. Keep OAuth secure and selectable

Preserve `src/auth/oauthRedirectManager.ts` behavior:

```ts
url.searchParams.set('prompt', 'select_account consent');
url.searchParams.set('code_challenge_method', 'S256');
url.searchParams.set('state', params.state);
```

Additional requirements:

- Callback URL must be derived from the current same-origin HTTPS deployment.
- Never accept a callback URL with a different origin.
- Keep state single-use and expire it after the existing TTL.
- Never put access tokens, API keys, or code verifiers into localStorage, URL fragments, console logs, or `window.__SWARM_DIAGNOSTICS__`.
- Do not use `postMessage('*')`.
- Display a clear setup message when Google Client ID is missing.

### 8. Preserve real multi-swarm behavior

Do not replace provider calls with hardcoded strings or simulated success.

Keep these guarantees:

- No connected accounts means the Build view asks the user to connect one and never fabricates an answer.
- Invalid API keys remain disconnected and show the real provider rejection.
- 429, 5xx, timeout, and network failures can fail over to another healthy account.
- Retry uses the same sanitized prompt and Blackboard context.
- Wave 2 builders run concurrently with `Promise.allSettled`.
- Wave 3 auditor should prefer a different provider family when one exists.
- Critical findings may create at most two concurrent healer lanes.
- Destructive actions require approval.
- Privacy Shield redacts API keys, JWTs, database URLs, and similar secrets before dispatch.

Fix any race conditions you find in store updates, especially concurrent builder progress updates and account usage persistence. Do not persist raw API keys in `localStorage`.

### 9. Accessibility and mobile quality

Fix the PageSpeed accessibility gap without changing the visual design:

- Every icon-only button needs an accessible label.
- Every form input needs a visible or programmatic label.
- Dialogs need `role="dialog"`, `aria-modal="true"`, a labelled heading, Escape close, and focus-safe buttons.
- Interactive elements must be keyboard reachable.
- Maintain the 420×850 compact sidebar layout with no horizontal overflow.
- Add `aria-live="polite"` to build progress and connection status.
- Ensure color contrast remains WCAG AA.

### 10. Add automated regression checks

Add tests for:

1. Normal `npm install` compatibility through the lockfile.
2. Production build succeeds without missing `react-is`.
3. Built `dist/index.html` contains `#root`.
4. `/auth/callback` returns 200 branded HTML.
5. `/auth/callback?error=access_denied` returns 400 recovery HTML.
6. `/api/health` is secret-free.
7. Invalid API key verification returns `ok: false` and never adds an account.
8. Empty account state contains no account, credit, timer, or demo response.
9. Privacy Shield masks `OPENAI_API_KEY=sk-test1234567890abcdef` and `JWT=eyJhbGciOiJIUzI1NiJ9.test.sig`.
10. Existing 4-wave, failover, plugin, OAuth, and extension tests still pass.

## Required final commands

Run these commands and fix all failures:

```bash
rm -rf node_modules dist
npm ci
npm run lint
npm run build
npm test
npm run verify:deploy http://localhost:3000
```

If the local server is required for the final command, start it in a test process, run the verifier, then shut it down cleanly.

Also run a production smoke check with:

```bash
NODE_ENV=production PORT=8080 npm start
```

Then confirm:

```bash
curl -i http://localhost:8080/
curl -i http://localhost:8080/auth/callback
curl -i http://localhost:8080/auth/callback?error=access_denied
curl -i http://localhost:8080/api/health
```

## Final response format

Return only:

1. Files changed.
2. Exact commands run and pass/fail results.
3. Final bundle sizes.
4. Final measured FCP, LCP, CLS, TBT, and Speed Index if PageSpeed was rerun.
5. Any remaining blocker.

Do not claim production-ready unless the normal install, lint, build, tests, deployment verifier, root route, callback route, and clean browser smoke test all pass.
