# Real-Time Testing & Evaluation Report

**Test date:** 29 December 2026  
**Test environment:** Fresh isolated Chromium browser session plus direct HTTPS checks from the sandbox  
**Target deployments:**

- Development: `https://ais-dev-6plqiba3isz7kuh3yy33ny-64573058295.asia-southeast1.run.app`
- Shared / deployed: `https://ais-pre-6plqiba3isz7kuh3yy33ny-64573058295.asia-southeast1.run.app`

## 1. Executive verdict

# BROKEN

The shared deployment returns an empty HTTP 404 for both `/` and `/auth/callback`. The development deployment responds, but its root and callback routes enter an AI Studio / Google authentication flow before the application UI becomes available. A clean external browser session therefore cannot reach the app to test its views or workflows.

This is a release-blocking availability problem. The report does not claim that the underlying application UI or API logic is defective; those parts were not reachable in the supplied environment.

## 2. Real scorecard

| Measure | Score | Evidence |
|---|---:|---|
| Overall quality | **5/100** | Shared deployment is 404; dev deployment is auth-gated and does not expose the app to a clean browser. |
| Performance and responsiveness | **10/100** | Edge responses were fast, but the shared response was unusable and the dev response did not reach app content. Browser FCP, LCP, DOM Interactive, full load, and FPS were not measurable for the app. |
| Security and zero-mock integrity | **20/100** | Dev uses an authentication boundary and did not expose fake app data in the observed pages. The zero-fake-data audit could not run against the app UI. |
| Claude Code UI/UX and workflow parity estimate | **0% verified** | No application view rendered in the clean browser session. |

## 3. HTTP and browser evidence

### Development deployment

| Request | Result | Timing |
|---|---|---:|
| `GET /` | HTTP **302** to `/__cookie_check.html?return_url=.../` | Total 52 ms; TTFB 52 ms |
| `GET /auth/callback` | HTTP **302** to `/__cookie_check.html?return_url=.../auth/callback` | Total 46 ms; TTFB 46 ms |
| Browser follow-up | Redirected to Google Accounts sign-in through `aistudio.google.com/applet-auth-bridge` | App UI not reached |

The observed Google redirect URL contained an AI Studio applet bridge and the supplied return URL. It did not contain an explicit `prompt=select_account` parameter. This is recorded as an observation, not a failure by itself, because the application’s own OAuth initiation screen was never reached.

### Shared deployment

| Request | Result | Timing |
|---|---|---:|
| `GET /` | HTTP **404**, empty body | Total 46 ms; TTFB 46 ms |
| `GET /auth/callback` | HTTP **404**, empty body | Total 122 ms; TTFB 122 ms |
| Browser view | Chrome error page: “This page can’t be found” | HTTP ERROR 404 |

The shared service returned `server: Google Frontend`, `content-length: 0`, and no application HTML. This prevents every UI, authentication, API-key, privacy, persistence, and self-test workflow from running.

## 4. Stage-by-stage results

### Stage 1 — Cold load, console, and network health

**Result: FAIL for shared; BLOCKED for dev.**

- Dev `/` and `/auth/callback` returned HTTP 302 and entered the Google sign-in flow.
- Shared `/` and `/auth/callback` returned HTTP 404 with an empty response body.
- No application HTML was loaded in either deployment.
- No JavaScript console errors were emitted in the observed Google sign-in page or shared Chrome error page.
- App-level console, React, hydration, CORS, and request failures could not be measured because the app bundle did not render.
- Browser FCP, LCP, DOM Interactive, full load time, and FPS for the application are **not available**. The direct edge TTFB values above are not substitutes for app-render metrics.

### Stage 2 — Strict zero-fake-data forensic check

**Result: NOT RUN / BLOCKED.**

The clean session never reached the application’s unauthenticated state. `window.__SWARM_DIAGNOSTICS__`, visible account cards, credit counters, timers, and scripted chat output could not be inspected. No fake app data was observed on the Google sign-in or Chrome error pages.

### Stage 3 — UI, animations, and copy audit

**Result: NOT RUN / BLOCKED.**

The four requested views—Build, Accounts & Power, Team & Skills, and Safety & Setup—did not render. Full-mode and 420×850 compact-sidebar screenshots could not be captured for the application. Alignment, clipping, matte-black styling, animation smoothness, and jargon exposure remain unverified.

Evidence screenshots captured by the browser:

- [Development Google sign-in page](/home/ubuntu/screenshots/accounts_google_2026-12-29_08-27-47_2036.webp)
- [Shared deployment 404 page](/home/ubuntu/screenshots/chromewebdata_2026-12-29_08-28-22_8462.webp)

### Stage 4 — End-to-end interactive feature testing

**Result: BLOCKED.**

No application control was available for the following workflows:

- Google sign-in or Add Account OAuth initiation.
- Provider API-key connection modals and invalid-key rejection.
- Team and Skills presets, sample `SKILL.md` attachment, and MCP plugin toggles.
- Privacy Shield secret masking.
- Built-in System Health Self-Test.
- Any state persistence check after reload.

The only interactive page reached was Google’s sign-in form. No credentials were entered and no external account action was taken.

### Stage 5 — Live execution and latency test

**Result: NOT RUN.**

No test API key was supplied. The app’s unauthenticated prompt behavior could not be checked because the app UI was not reachable. No live request, first-token time, stream rendering, usage counter, reset timer, or undo operation was observed.

### Stage 6 — Persistence and stress check

**Result: NOT RUN / BLOCKED.**

Repeated app reloads and rapid tab navigation could not be performed. The shared target remained a 404 and the dev target remained in the external authentication flow.

## 5. Feature-by-feature matrix

| Feature | Status | Evidence |
|---|---|---|
| Dev root availability | **PARTIAL** | HTTP 302 auth bootstrap in 52 ms; app UI not reached. |
| Dev callback availability | **PARTIAL** | HTTP 302 auth bootstrap in 46 ms; app UI not reached. |
| Shared root availability | **FAIL** | HTTP 404 with empty body. |
| Shared callback availability | **FAIL** | HTTP 404 with empty body. |
| Clean unauthenticated app state | **FAIL** | No app state rendered in the clean browser. |
| Zero fake accounts / credits / timers | **PARTIAL** | No fake data observed, but app state was not reachable. |
| Build view | **PARTIAL** | Not reachable; no UI evidence. |
| Accounts & Power view | **PARTIAL** | Not reachable; no UI evidence. |
| Team & Skills view | **PARTIAL** | Not reachable; no UI evidence. |
| Safety & Setup view | **PARTIAL** | Not reachable; no UI evidence. |
| Google OAuth flow | **PARTIAL** | Dev reaches Google/A​​I Studio auth bridge; explicit `prompt=select_account` was not observed. |
| Provider key connection | **PARTIAL** | Not reachable. |
| Invalid-key network rejection | **PARTIAL** | Not reachable. |
| Preset switching | **PARTIAL** | Not reachable. |
| Skill attachment and plugin persistence | **PARTIAL** | Not reachable. |
| Privacy Shield masking | **PARTIAL** | Not reachable. |
| Built-in diagnostics | **PARTIAL** | Not reachable. |
| No-key prompt handling | **PARTIAL** | Not reachable. |
| Reload and stress behavior | **PARTIAL** | Not reachable. |

`PARTIAL` in this matrix means “not testable because the deployment gate prevented access,” not “working.”

## 6. Prioritized bug list

### Critical — Shared deployment routes are missing or misrouted

**Impact:** The deployed application is unavailable to every visitor.

**Reproduction:**

1. Open `https://ais-pre-6plqiba3isz7kuh3yy33ny-64573058295.asia-southeast1.run.app/`.
2. Observe HTTP 404 and an empty body.
3. Open `/auth/callback` on the same host.
4. Observe HTTP 404 and an empty body again.

**Expected:** The shared deployment should serve the application entry point and expose the callback route required by the authentication flow.

**Measured:** Root TTFB 46 ms; callback TTFB 122 ms; both responses HTTP 404.

### Critical — Development deployment is not externally testable without an AI Studio session

**Impact:** A clean browser cannot load the application to perform QA or use the product.

**Reproduction:**

1. Open the dev root in a fresh browser context.
2. Observe a 302 to `/__cookie_check.html`.
3. Follow redirects.
4. Observe Google Accounts sign-in through the AI Studio applet-auth bridge.

**Expected:** If authentication is required, the product should present a stable, documented login flow that returns to the application. If the shared URL is intended to be directly public, it should not depend on a private AI Studio session.

**Measured:** Dev root 302 with 52 ms TTFB; callback 302 with 46 ms TTFB. No application HTML reached the browser.

### High — Callback route behavior is not validated in the shared environment

**Impact:** OAuth completion cannot return users to the deployed product.

**Reproduction:** Request the shared `/auth/callback` route directly.

**Expected:** The route should accept the provider response, validate state and code, and redirect to the app or a clear error page.

**Measured:** HTTP 404 with zero-byte body.

### Medium — Deployment health lacks a user-facing failure page

**Impact:** A misrouted release produces only a generic browser error, which gives users no recovery path.

**Reproduction:** Open the shared root.

**Expected:** The edge or application should return a branded health/error page with deployment status and a useful next step, while preserving a failing status code.

**Measured:** Generic Chrome 404 page with no app-provided message.

## 7. Ready-to-use fix prompt for Google AI Studio

```text
Fix the deployment and authentication routing for the All-in-One Multi-Account AI Hyper-Swarm Coding Agent. Treat this as a release-blocking issue and verify the result with a fresh unauthenticated Chromium browser.

1. Repair the shared deployment at https://ais-pre-6plqiba3isz7kuh3yy33ny-64573058295.asia-southeast1.run.app. GET / currently returns HTTP 404 with an empty body. GET /auth/callback also returns HTTP 404 with an empty body. Confirm the correct service, revision, ingress, port, and route mapping are deployed to the shared URL.
2. Make sure / serves the application entry point and that /auth/callback is registered in the same deployment. Preserve SPA fallback behavior only for valid client routes; do not hide missing server routes behind a blank 404.
3. Test the OAuth flow from a clean browser. The dev deployment currently returns 302 to /__cookie_check.html and then Google/A​​I Studio applet-auth-bridge. Confirm the intended authentication boundary and document or implement the correct return path to the app. Include prompt=select_account when the product initiates Google account selection, or show clear setup guidance if the host requires AI Studio authentication.
4. Verify that a successful OAuth callback returns to the app without a loop, and that an OAuth error shows a user-facing error state instead of a blank page.
5. Add a deployment health check that fails the release if GET / or GET /auth/callback returns 404. The check must assert a non-empty HTML response for / and a valid callback response for /auth/callback.
6. After the routing fix, run an unauthenticated QA pass at 1440x900 and 420x850. Confirm the Build, Accounts & Power, Team & Skills, and Safety & Setup views render without fake accounts, fake credits, fake timers, or scripted demo chat output.
7. Test invalid provider keys and confirm the UI only marks a provider connected after a real validation response. Test the Privacy Shield with OPENAI_API_KEY=sk-test1234567890abcdef and JWT=eyJhbGciOiJIUzI1NiJ9.test.sig; verify masking before transmission and confirm secrets do not appear in console logs or URL parameters.
8. Test reload persistence for presets, attached SKILL.md content, and MCP plugin toggles. Run the built-in self-test and compare its results with browser console and network observations.
9. Report the final URLs, HTTP status codes, redirect chain, console errors, measured TTFB/FCP/LCP/DOM Interactive/full load times, and exact reproduction steps for any remaining issue. Do not claim production readiness unless both deployments and the callback route are reachable in a clean browser.
```

## 8. Test artifacts

- [Dev Google sign-in screenshot](/home/ubuntu/screenshots/accounts_google_2026-12-29_08-27-47_2036.webp)
- [Shared 404 screenshot](/home/ubuntu/screenshots/chromewebdata_2026-12-29_08-28-22_8462.webp)
- Browser console capture for dev: `/home/ubuntu/console_outputs/view_console_2026-12-29_08-27-54_168.log` (no console output observed)
- Browser console capture for shared: `/home/ubuntu/console_outputs/view_console_2026-12-29_08-28-26_655.log` (no console output observed)
