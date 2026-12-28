# QuantaPool — Multi-Account AI Coding Agent & Quota Orchestrator

QuantaPool is an Antigravity IDE (VS Code-compatible) extension and interactive web command center built to coordinate multiple AI accounts across Google AI / Gemini, OpenRouter, Groq, OpenAI / ChatGPT Plus bridges, Manus, Devin, and custom MCP endpoints.

## Architecture

- `src/types/orchestrator.ts`: Shared TypeScript contracts for accounts, rolling 5-hour windows, burn-rate analytics, multi-agent subtasks, failover events, and `postMessage` extension bridge payloads.
- `src/services/quotaEngine.ts`: Pure quota telemetry engine calculating rolling 5-hour window caps, 24-hour RPD/TPD, RPM/TPM bursts, live reset countdowns, burn velocity (tokens/min and prompts/hr), depletion ETAs, remaining complex coding prompts, and 120-minute Recharts forecast timelines.
- `src/services/orchestrator.ts`: Pure multi-agent task router that analyzes prompt intent, splits work across **Architect / Planner**, **Fast Coder / Implementer**, and **Debugger / Reviewer** roles, runs parallel groups concurrently, handles HTTP `429` and safety-threshold failovers, and preserves workspace context snapshots mid-task.
- `src/services/providerAdapters.ts`: Pluggable provider adapter metadata, endpoint URI validator, Web Crypto AES-GCM preview secret vault, and VS Code `postMessage` bridge helper.
- `src/components/`: Dark obsidian IDE dashboard components supporting both **Expanded Command Center** and **Compact Sidebar View** layouts.
- `extension/`: Ready-to-compile VS Code / Antigravity extension scaffolding (`package.json`, `src/extension.ts`, `src/secretVault.ts`).

## Running Unit Tests

```bash
npx tsx --test src/services/quotaEngine.test.ts src/services/orchestrator.test.ts
```

## Security Safeguards

- API keys and OAuth tokens are never hardcoded or persisted in plaintext `localStorage` (web preview stores submitted credentials in an in-memory Web Crypto AES-GCM vault; the extension delegates storage to `vscode.SecretStorage`).
- Custom provider and MCP endpoints validate URI schemes and block `javascript:`, `data:`, and `vbscript:` links.
- Extension webviews enforce a strict nonce-based Content Security Policy.
