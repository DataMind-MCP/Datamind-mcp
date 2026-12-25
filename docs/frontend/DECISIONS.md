# Frontend decisions (`client/`)

Decisions for the React dashboard, recorded on `feat/fe-foundation` (F1) and carried into Phase 6 (`feat/phase6-ui`, Stage 3), where the files were copied from the local ref and re-verified. Phase 6 changes are marked **(Phase 6)**. Each entry says what was decided, why, and what would change it. The owner can overrule any entry marked **default**; the rest follow from the Host API or the dependency rules.

Sources: [`docs/api/README.md`](../api/README.md), [`docs/api/sse-protocol.md`](../api/sse-protocol.md), [`docs/contracts/`](../contracts/), the Host code in `host/src`, and the risk register in [`DataMind_Owner_Handoff_Brief.md`](../DataMind_Owner_Handoff_Brief.md) (section 2A).

## 1. Stack

| ID | Decision | Why |
|---|---|---|
| D1 | React 19, TypeScript (strict, `noUncheckedIndexedAccess`), Vite, React Router, TanStack Query, Zod. React Hook Form, Radix UI and a chart library are added in the branch that first uses them, not before. | Owner defaults. Adding a dependency only when code uses it keeps the audit surface small. |
| D2 | **ESLint 10** with `eslint-plugin-jsx-a11y-x` (the eslint-community fork) instead of `eslint-plugin-jsx-a11y`. | `eslint-plugin-jsx-a11y` 6.10.2 (newest, October 2024) only accepts `eslint` up to 9, and npm marks ESLint 9.39.5 as "no longer supported". The fork supports ESLint 9 and 10; with it (and ESLint 10) `npm audit` counted 264 installed packages instead of 376. Switch back if the original adds ESLint 10 support. |
| D3 | **TypeScript 6.0**, not TypeScript 7. | `typescript-eslint` 8.74 requires `typescript >=4.8.4 <6.1.0`. Revisit when typescript-eslint supports 7.x. |
| D4 | Tailwind CSS 4 (built locally, never the CDN) with design tokens as CSS custom properties (`src/styles/tokens.css`), mapped into Tailwind with `@theme inline`. **(Phase 6)** Dark only, with the DESIGN.md prose palette and type scale; the light theme, the theme selector, `public/theme-init.js` and the `dm-theme` storage key were not copied, so the app stores nothing in the browser. | One source of truth; the Project Owner approved a dark-only interface on the Stitch palette. |
| D5 | `engines.node` is `>=22.22.0`; CI runs Node 24. | `react-router` 8 declares `node >=22.22.0`. The Host stays on `>=22` (R19: no silent version changes elsewhere). |

## 2. Talking to the Host

| ID | Decision | Why |
|---|---|---|
| D6 | **(Phase 6)** Same origin only: `VITE_API_BASE_URL` must be a path (default `/api/v1`); absolute URLs fail the build, and nothing is added to `connect-src`. **Same-origin in development:** the Vite dev server and `vite preview` proxy `/api` to the Host (`HOST_PROXY_TARGET`, default `http://localhost:4000`). The app calls `VITE_API_BASE_URL`, default `/api/v1`. | The refresh cookie (`dm_rt`, path `/api/v1/auth`) and `connect-src 'self'` work without cross-origin rules. Real CORS was still checked against the Host (F1 report): a preflight from `http://localhost:5173` returns 204 with `Access-Control-Allow-Origin: http://localhost:5173` and credentials; another origin gets no CORS headers. In production the cookie is `SameSite=Strict`, so the dashboard and `/api` should also be served from one site (one reverse proxy). |
| D7 | `VITE_*` variables hold public configuration only. The env schema refuses any `VITE_*` key it does not know, and the build refuses names that look like secrets. | Vite inlines every `VITE_*` value into the public bundle. |
| D8 | **Access token in memory only; refresh token only in the `httpOnly` cookie `dm_rt`.** No token in `localStorage`, `sessionStorage`, IndexedDB or the URL. | The Host already sets the cookie and returns only the access token in the body (`host/src/presentation/controllers/auth.controller.ts`), so the "refresh token in the body" fallback is not needed. |
| D9 | Refresh is single-flight per tab, at most one retry per request, then the session ends and the user returns to Login. Session restore on page load costs exactly one `/auth/refresh`. **(Phase 6)** Tabs share the cookie, so concurrent refreshes from several tabs are absorbed by the Host's 5-second rotation grace window; no cross-tab channel is used. | Since P6-07 `/auth/refresh` has its own bucket (30 per 15 minutes, `RATE_LIMIT_REFRESH_*`), separate from login (5 per 15 minutes); O1 is resolved. |
| D10 | Every response body and every SSE frame is parsed with strict Zod schemas (`src/api/schemas/`); an unknown key, a wrong type or an unknown SSE event is an `invalid_response` error, never half-used data. **(Phase 6, P6-10)** `src/api/contract.test.ts` parses every example of the frozen REST contract (`docs/contracts/rest-api-contract.json` 1.0.0) inside a real envelope, compares every `$defs` enum, and compares the keys and required keys of `finalResponse` and `sseEvents` in `docs/contracts/mcp-tool-contract.json`; `e2e/auth.spec.ts` parses real Host responses with the same schemas. | A changed or broken payload must fail loudly in tests, not render half a result. |
| D11 | The live trace shows only the events the Host really sends: `progress` (`started`, `tools_discovered`, `thinking`, `answering`), `tool`, `result`, `error`. | See discrepancy X1. Showing `parameters_validated` would invent an event. |
| D12 | MSW is used in tests only. The running app never shows sample data unless the Host says so (`meta.demoFallbackMode`), and then it always shows the demo label. **(Phase 6, P6-10)** MSW 3 (`msw/node`) with `onUnhandledFrame: 'error'` and no default handlers; `src/test/fakeHost.ts` models the Host's auth rules (rotation, 401, 429, reuse, deactivation) and answers data routes with the REST contract examples. Live evidence comes from `e2e/auth.spec.ts` against the real Host, never from MSW. | Owner rule: no mock data in the running app. |

## 3. Security

| ID | Decision | Why |
|---|---|---|
| D13 | **CSP and security headers are sent as HTTP headers**, built in one place (`client/config/security-headers.ts`) and used by `vite preview`. The production policy has no `unsafe-inline` or `unsafe-eval`, sets `frame-ancestors 'none'` and requires Trusted Types. The dev server uses a looser policy that Vite's hot reload needs. The reverse proxy must send the production set (`docs/frontend/SECURITY_HEADERS.md`). | `frame-ancestors` cannot be set from a `<meta>` tag, so the proxy has to send it. |
| D14 | ESLint bans `dangerouslySetInnerHTML`, `console`, `localStorage`, `sessionStorage`, `indexedDB` and `document.cookie` in all app code (**(Phase 6)** the theme module that was the one exception is gone), and `fetch`/`XMLHttpRequest`/`EventSource`/`WebSocket` outside `src/api/http.ts` and `src/api/sse.ts`. Tests and e2e files may read storage to prove it is empty. | Mechanical guard for the token and XSS rules. |
| D15 | UI hiding is not authorization. The UI hides tools the role cannot use (from `/analytics/capabilities`), but the Host decides; 403 is still handled. | RBAC lives in the Host (two gates). |
| D19 | Zod runs in jitless mode (`src/lib/zodConfig.ts`). | Zod 4 otherwise probes `new Function`, which the production CSP reports as a violation (found by the end-to-end console check). Parsing is slower than with compiled parsers but still fast for payloads capped at 100 rows. |
| D20 | **(Phase 6, P6-10)** `credentials: 'same-origin'` only on `/auth/login`, `/auth/refresh` and `/auth/logout`; every other request uses `credentials: 'omit'` (the cookie path `/api/v1/auth` already keeps it off data routes). All requests use `redirect: 'error'`, `cache: 'no-store'`, `referrerPolicy: 'no-referrer'` and an `X-Correlation-ID`. API paths are checked segment by segment and resolved against the page origin; a path parameter that does not match its contract pattern (customer id, uuid) is rejected before any request. | Least privilege for the cookie; a redirect can never take a Bearer token elsewhere. |
| D21 | **(Phase 6, P6-10)** Session end reasons: `signed_out`, `expired` (401 on refresh, including a deactivated account), `reuse` (`TOKEN_REUSE_DETECTED`), `rate_limited` (429 on refresh), `unavailable` (network or 5xx). Any failed refresh ends the session, clears the token, the user and the whole query cache, and the guard sends the user to Login with that reason. A refresh still in flight during a sign-out cannot sign the user back in (generation counter). A first visit without a cookie is not reported as "expired". | Safe unauthenticated state; no loops; the next user of the browser never sees cached data. |
| D22 | **(Phase 6, P6-10)** Login errors come from status and code only: 401 → "The email or password is incorrect, or the account is deactivated." (the Host answers both the same way, so the UI cannot and does not tell them apart), 429 → the wait from `Retry-After` in minutes, 400 → field rule, network/5xx → the shared messages. The password lives only in the form state, is cleared after every failed attempt and is never logged. "Forgot password?", "Remember this device" and the certification footer of the Stitch file are omitted (OD-P6-12: no such features); the radial gradient is dropped and the 40 px grid kept. | No account enumeration, no raw server text, no invented features. |
| D23 | **(Phase 6, P6-10)** Vite never inlines font files (`build.assetsInlineLimit` returns `false` for `.woff`/`.woff2`). | Found by the new Login e2e console check: a font subset smaller than Vite's 4 KiB inline limit had been inlined as a `data:` URI since P6-09, and the production CSP (`font-src 'self'`) blocked it. |
| D24 | **(Phase 6, P6-10)** Return paths after sign-in are limited to `/`, `/<section>` and `/<section>/<id>` for the seven sections; anything else (another origin, `//host`, backslashes, query strings) becomes `/`. After an explicit sign-out the next sign-in starts at Overview. | Open-redirect protection. |

## 4. Process

| ID | Decision | Why |
|---|---|---|
| D16 | Dependencies are pinned to exact versions, installed with `npm install --save-exact --before=<date 14 days ago>` so transitive packages are also at least 14 days old, and listed one per line in `DEPENDENCIES.md`. | Owner rule; `--before` applies the age rule to the whole tree, not just direct dependencies. |
| D17 | **(Phase 6)** The CI job keeps the id and name `react-client-ci` ("React Client CI") so branch protection keeps matching (O3), and runs the foundation's `client-ci` steps: `npm ci`, format check, lint, typecheck, test, build, and `npm audit --omit=dev --audit-level=high` (runtime dependencies only). Node 24, no `continue-on-error`. | Owner gate. The audit step covers only code that ships to browsers, so a dev-tool advisory does not block unrelated work. |
| D18 | End-to-end tests (Playwright + axe-core) run against the production build served by `vite preview`, so they also exercise the production CSP. They run locally in F1 and join CI in a later branch. | A CSP that breaks the app should fail a test, not a demo. |

## 5. Docs, code and prompt disagreements

| ID | Where | What differs | Handling |
|---|---|---|---|
| X1 | Frontend prompt and owner brief (section 3, A5) vs Host code | The brief lists `tools_discovered`, `tool_selected`, `parameters_validated`, `tool_executed`, `result_received`. The Host emits `progress` stages and one `tool` event per call (`host/src/domain/analytics/agentEvents.ts`); `sse-protocol.md` matches the code. | Follow the code (D11). The UI maps `tools_discovered` to "tools discovered", `tool` to "tool executed" with its status, `result` to "result received". There is no separate "parameters validated" event; an `invalid` tool status covers rejected arguments. |
| X2 | Prompt (login "lockout") vs Host | The Host has no account lockout, only the per-IP rate limit (429 with `Retry-After`). | The login page shows the wait time from `Retry-After`; it does not claim the account is locked. |
| X3 | Prompt (session filters) vs Host | `GET /analytics/sessions` accepts only `limit` and `cursor`; unknown query keys get 400. | Filtering by status or text is done client-side on the loaded pages and labelled as such. |

## 6. Open issues for the owner

| ID | Issue | Suggested fix (Host side, not done here) |
|---|---|---|
| O1 | **Resolved in P6-07.** `/auth/refresh` shared the login bucket: 5 calls per 15 minutes per IP. A user who logs in and reloads the page four times is locked out of refresh **and** login for up to 15 minutes. Everyone behind one NAT (a demo room) shares the same bucket. | Give `/auth/refresh` its own limiter with a larger budget (for example 30 per 15 minutes), or key it by token family instead of IP. |
| O2 | `origin/main` is behind `develop` (the backend completion is only on `develop`). | Merge `develop` into `main` when the owner is ready. |
| O3 | **Resolved in Phase 6:** the job name `react-client-ci` ("React Client CI") is kept; only its steps changed. | If branch protection lists the old check as required, replace it with the new name. |
