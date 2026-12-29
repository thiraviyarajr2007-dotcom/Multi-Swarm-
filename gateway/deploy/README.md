# QuantaPool Remote Gateway Deployment Guide

Run your own private HTTPS OpenAI-compatible gateway so external tools (Cursor, Cline, Python/JS SDKs, n8n, or curl) can reach your connected accounts from anywhere.

## Option 1 — Run Locally on Your Laptop (Recommended)

1. Generate a unified key inside **Accounts & Power → API Key / Use Anywhere** and copy the SHA-256 hash shown, or set `GATEWAY_BOOTSTRAP_KEY` for a one-time boot.
2. Export at least one real provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`).
3. Start the gateway:

```bash
npm run gateway
```

The server binds strictly to `http://127.0.0.1:8787/v1` so only apps on your computer can reach it.

## Option 2 — Deploy Your Own Private HTTPS Proxy

1. Copy `proxy.env.example` values into your hosting provider's secret settings (Cloud Run, Render, Fly.io, or Docker). Never commit real API keys to git.
2. Set `GATEWAY_KEY_HASHES` to one or more comma-separated SHA-256 hashes of your `sk-swarm-...` keys (plain keys are never stored on the server).
3. Set `GATEWAY_ALLOWED_ORIGINS` to your exact HTTPS app origin if browser apps need access.
4. Build and run with Docker:

```bash
docker build -f gateway/deploy/Dockerfile -t quantapool-gateway .
docker run -p 8787:8787 --env-file proxy.env quantapool-gateway
```

Your endpoint will be `https://your-gateway-domain/v1`. Point Cursor, Cline, or any OpenAI SDK to that Base URL with your `sk-swarm-...` key.
