/**
 * Real OAuth 2.0 + PKCE Redirect Manager.
 * Supports:
 *  - Google AI / Gemini with `prompt=select_account consent` (always opens Google Account Chooser)
 *  - OpenRouter official secret-free PKCE OAuth redirect
 *  - Strict single-use CSRF state & exact same-origin popup postMessage validation
 *  - Web callback (`/auth/callback`) + Antigravity IDE callbacks (`vscode://` & `127.0.0.1:54321`)
 */

export type OAuthProviderId = 'google' | 'openrouter';

export const ANTIGRAVITY_URI_CALLBACK = 'vscode://quantapool.quantapool-orchestrator/auth-callback';
export const ANTIGRAVITY_LOCAL_CALLBACK = 'http://127.0.0.1:54321/auth/callback';

const PENDING_STATE_TTL_MS = 10 * 60 * 1000;

interface PendingPkceSession {
  provider: OAuthProviderId;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

// Held strictly in RAM (never in localStorage or URL hashes)
const pendingOAuthSessions = new Map<string, PendingPkceSession>();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  method: 'S256';
}> {
  const codeVerifier = generateRandomToken(48);
  const encoded = new TextEncoder().encode(codeVerifier);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge, method: 'S256' };
}

export function getWebOAuthCallbackUrl(overrideOrigin?: string): string {
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return `${window.location.origin.replace(/\/+$/, '')}/auth/callback`;
  }
  const base = overrideOrigin?.replace(/\/+$/, '') || 'http://localhost:3000';
  return `${base}/auth/callback`;
}

export function registerPendingPkceSession(
  state: string,
  session: Omit<PendingPkceSession, 'createdAt'>
): void {
  const now = Date.now();
  for (const [key, entry] of pendingOAuthSessions.entries()) {
    if (now - entry.createdAt > PENDING_STATE_TTL_MS) {
      pendingOAuthSessions.delete(key);
    }
  }
  pendingOAuthSessions.set(state, { ...session, createdAt: now });
}

export function consumePendingPkceSession(state: string | null | undefined): PendingPkceSession | null {
  if (!state) return null;
  const entry = pendingOAuthSessions.get(state);
  if (!entry) return null;
  pendingOAuthSessions.delete(state); // Single-use CSRF consumption
  if (Date.now() - entry.createdAt > PENDING_STATE_TTL_MS) return null;
  return entry;
}

/**
 * Builds Google OAuth 2.0 + PKCE URL configured with `prompt=select_account consent`
 * so users can link Google Account #1, #2, ... #10 via the official Google Account Chooser.
 */
export function buildGoogleOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId.trim());
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set(
    'scope',
    'openid email profile https://www.googleapis.com/auth/generative-language.retriever'
  );
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'select_account consent');
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', params.state);
  return url.toString();
}

/**
 * Builds official OpenRouter PKCE OAuth URL (secret-free public client flow).
 */
export function buildOpenRouterOAuthUrl(params: {
  callbackUrl: string;
  codeChallenge: string;
  state: string;
}): string {
  const cb = new URL(params.callbackUrl);
  cb.searchParams.set('state', params.state);
  cb.searchParams.set('provider', 'openrouter');

  const url = new URL('https://openrouter.ai/auth');
  url.searchParams.set('callback_url', cb.toString());
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export interface OAuthExchangeResult {
  ok: boolean;
  provider: OAuthProviderId;
  apiKeyOrToken?: string;
  email?: string;
  displayName?: string;
  error?: string;
}

/**
 * Opens provider authorization URL directly in a popup (never inside the iframe),
 * waits for same-origin postMessage callback with single-use CSRF state check,
 * and exchanges the authorization code via the backend route.
 */
export async function startOAuthPopupFlow(params: {
  provider: OAuthProviderId;
  googleClientId?: string;
  appBaseUrl?: string;
}): Promise<OAuthExchangeResult> {
  if (typeof window === 'undefined') {
    return { ok: false, provider: params.provider, error: 'OAuth popup requires a browser window.' };
  }

  if (params.provider === 'google' && !params.googleClientId?.trim()) {
    return {
      ok: false,
      provider: 'google',
      error: 'Add your Google OAuth Client ID first in Safety & Setup.',
    };
  }

  // Open blank popup immediately inside user click gesture to prevent popup blockers
  const popup = window.open(
    'about:blank',
    'quantapool_oauth_popup',
    'width=560,height=680,menubar=no,toolbar=no,status=no'
  );
  if (!popup) {
    return {
      ok: false,
      provider: params.provider,
      error: 'Popup was blocked by your browser. Allow popups for this site and try again.',
    };
  }

  const pkce = await generatePkcePair();
  const state = generateRandomToken(24);
  const redirectUri = getWebOAuthCallbackUrl(params.appBaseUrl);

  registerPendingPkceSession(state, {
    provider: params.provider,
    codeVerifier: pkce.codeVerifier,
    redirectUri,
  });

  const authUrl =
    params.provider === 'google'
      ? buildGoogleOAuthUrl({
          clientId: params.googleClientId!.trim(),
          redirectUri,
          codeChallenge: pkce.codeChallenge,
          state,
        })
      : buildOpenRouterOAuthUrl({
          callbackUrl: redirectUri,
          codeChallenge: pkce.codeChallenge,
          state,
        });

  popup.location.href = authUrl;

  return new Promise<OAuthExchangeResult>((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedPoll);
      window.clearTimeout(timeoutId);
    };

    const finish = (res: OAuthExchangeResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source && event.source !== popup) return;
      const data = event.data as {
        type?: string;
        code?: string;
        state?: string;
        error?: string;
      } | null;
      if (!data?.type) return;

      if (data.type === 'OAUTH_AUTH_ERROR') {
        finish({
          ok: false,
          provider: params.provider,
          error: data.error || 'Sign-in was canceled or declined.',
        });
        return;
      }

      if (data.type === 'OAUTH_PKCE_CODE') {
        const pending = consumePendingPkceSession(data.state);
        if (!pending || !data.code) {
          finish({
            ok: false,
            provider: params.provider,
            error: 'Sign-in check expired or did not match. Please try again.',
          });
          return;
        }

        try {
          const res = await fetch('/api/oauth/exchange', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: pending.provider,
              code: data.code,
              codeVerifier: pending.codeVerifier,
              redirectUri: pending.redirectUri,
              clientId: params.googleClientId?.trim() || undefined,
            }),
          });
          const payload = (await res.json()) as {
            ok?: boolean;
            apiKey?: string;
            accessToken?: string;
            email?: string;
            displayName?: string;
            error?: string;
          };
          if (!res.ok || !payload.ok) {
            finish({
              ok: false,
              provider: params.provider,
              error: payload.error || `Token exchange failed (HTTP ${res.status}).`,
            });
            return;
          }
          finish({
            ok: true,
            provider: params.provider,
            apiKeyOrToken: payload.apiKey || payload.accessToken,
            email: payload.email,
            displayName: payload.displayName,
          });
        } catch (err) {
          finish({
            ok: false,
            provider: params.provider,
            error: err instanceof Error ? err.message : 'Unable to complete sign-in exchange.',
          });
        }
      }
    };

    window.addEventListener('message', onMessage);

    const closedPoll = window.setInterval(() => {
      if (popup.closed) {
        consumePendingPkceSession(state);
        finish({
          ok: false,
          provider: params.provider,
          error: 'Sign-in window closed before completing.',
        });
      }
    }, 500);

    const timeoutId = window.setTimeout(() => {
      consumePendingPkceSession(state);
      try {
        popup.close();
      } catch {
        // ignore
      }
      finish({
        ok: false,
        provider: params.provider,
        error: 'Sign-in timed out. Please try again.',
      });
    }, 5 * 60 * 1000);
  });
}
