# Frontend architecture (`client/`)

The React dashboard is a single-page app built by Vite into static files. It talks to one backend, the Node.js Host, on the **same origin** (`/api/v1`), with JSON envelope responses and one streamed (`text/event-stream`) answer per question. It never talks to the Python service (`/mcp`, `/internal/v1`), an LLM or a database. Choices and their reasons are in [DECISIONS.md](DECISIONS.md); packages in [DEPENDENCIES.md](DEPENDENCIES.md); headers in [SECURITY_HEADERS.md](SECURITY_HEADERS.md).

Phase 6 status: Stage 3 (P6-08 foundation, P6-09 shell and routes, P6-10 API client, session, guards, Login and stream reader, P6-11 data table and chart wrappers) and Stage 4 (P6-12 to P6-17, the seven product screens) are implemented. The screen-to-Stitch mapping, what each screen omits and the contract gaps are in [SCREENS.md](SCREENS.md). P6-18 (accessibility pass) is Stage 5.

```
Browser (one origin)
  ├── /            static files from client/dist (index.html, /assets/*)
  └── /api/v1/...  proxied to the Host (Vite dev/preview server locally, a reverse proxy in production)
                     ├── JSON envelope responses  (auth, capabilities, sessions, dashboard data)
                     └── SSE over fetch            (POST /analytics/query)
```

## 1. Folder layout

| Path | Contents |
|---|---|
| `src/main.tsx` | Entry point: Zod config, env check, React root with error hooks |
| `src/api/` | **(P6-10)** `http.ts` (`ApiClient`: same-origin URLs, timeout, cancellation, strict envelope parsing, one shared refresh and one retry on 401), `session.ts` (`SessionManager`: in-memory access token, single-flight refresh, sign-in, sign-out, end reasons), `sse.ts` (incremental SSE parser and `streamAnalyticsQuery`), `errors.ts` (`ApiError`, safe messages by code), `endpoints.ts` (typed function per contract endpoint), `queries.ts` (TanStack Query hooks and keys), `schemas/` (strict Zod mirrors of REST contract 1.0.0 and the MCP `finalResponse`/`sseEvents`) |
| `src/app/` | `App` (providers), `services.ts` (one `ApiClient`, `SessionManager`, API and `QueryClient` per page load), `ServicesProvider` (`useSession`, `useApi`, `useCurrentUser`), `guards.tsx` (`RequireAuth`, `RequireRole`, `PublicOnly`, `safeReturnTo`), `SignedInShell` (guard + shell + user menu), `router.tsx` (route tree), `AppShell` (responsive layout), `navigation.ts` (the seven sidebar entries and their roles), `screens.ts` (screen-to-task mapping), `queryClient.ts` (retry policy), `ConfigErrorScreen` |
| `src/components/data/` | `MetricCard` (mono KPI, no invented delta), status badges (session, churn risk, churn source), `ToolCallPill`, **(P6-11)** `DataTable` (columns, `aria-sort` sort buttons, client or server sort, server or client pagination, skeleton rows, empty and safe error states, column hiding below 768/1024 px, horizontal scroll) |
| `src/components/charts/` | `chartTheme.ts` (token colours for SVG, axis and grid props), `ChartFrame` (states, summary, legend, table toggle), `ChartTooltipContent`, `ChartLegend`, **(P6-11)** `charts.tsx` (`TimeSeriesChart` line/area, `BarSeriesChart` grouped/stacked/histogram, `DonutChart`, `chartState`), `apiSeries.ts` (adapters from validated overview and churn data) |
| `src/features/` | **(Stage 4)** One folder per screen, each page a lazy chunk: `workspace/` (P6-12: `WorkspacePage`, `useConversation`, `TurnCard`, `AnswerView`, answer adapters), `history/` and `traces/` (P6-13), `overview/` (P6-14, incl. `SystemStatusPanel`), `customers/` (P6-15: `CustomersPage`, `CustomerDetail`, per-source probability display), `churn/` (P6-16: `ChurnPage`, model panels, `PredictPanel`), `settings/` (P6-17: `SettingsPage`, `UserAdmin`, admin error mapping); every folder has its component tests |
| `src/components/layout/` | `PageHeader` (heading, description, eyebrow badges, actions, document title) |
| `src/pages/` | `LoginPage`, `NotFoundPage` (the Stage 3 screen placeholder is removed) |
| `src/components/ui/` | Primitives: `Button`, `TextField`, `SelectField`, `Dialog`, `Badge`, `Card`, `Skeleton`, `Tooltip`, table primitives, `Icon` (inline SVG) |
| `src/components/states/` | Loading, empty, error (with reference id), forbidden, model-unavailable and demo views; **(P6-11)** `ApiErrorState`/`errorView` (403 → forbidden, `MODEL_UNAVAILABLE` → model unavailable, else the mapped message, reference id and a retry for transient errors) |
| `src/components/toast/` | `ToastProvider` and `useToast` (one notification region) |
| `src/components/` | Error boundaries and fallback, page loading |
| `src/config/` | `env.ts` (pure schema, also used by `vite.config.ts`), `runtime.ts` (reads `import.meta.env`) |
| `src/lib/` | Framework-free helpers: `csv.ts` (**(Stage 4)** client-side CSV of displayed rows, formula-injection guard), `labels.ts` (contract enum labels), `mask.ts` (**(P6-11)** `maskEmail` re-masks defensively, `displayCustomerId`), `cn.ts` (class join, lookup tables), `format.ts` (numbers, money, percent, probability, dates, UTC timestamps, durations), `logger.ts`, `zodConfig.ts` |
| `src/styles/` | `tokens.css` (dark-only design tokens), `index.css` (Tailwind theme, type scale, base styles) |
| `src/test/` | Vitest setup with the MSW server (`msw.ts`), `fakeHost.ts` (test-only Host auth model and contract-example data routes), `contractFixtures.ts`, `renderApp.tsx` |
| `src/assets/` | `datamind-logo.png` (the Stitch Login logo, byte-identical copy) |
| `config/` | Node-side build config: `security-headers.ts` |
| `e2e/` | Playwright tests against the production build: `shell.spec.ts`, `login.spec.ts` (no Host), `charts.spec.ts` (chart harness), and the opt-in real-Host suites `auth.spec.ts` and `screens.spec.ts` (every screen for three roles, live or demo mode; shared helpers in `live.ts`) |
| `harness/`, `vite.harness.config.ts` | **(P6-11)** Test-only page with the chart and table wrappers on REST contract examples, built into `dist-harness/` and served on port 4174 with the production headers for `e2e/charts.spec.ts`; never part of `dist/` |
| `public/` | Files served as-is: `favicon.svg` |

## 2. Startup

1. `lib/zodConfig.ts` switches Zod to jitless mode. Without it, Zod's `new Function` probe is reported as a CSP violation.
2. `getEnv()` validates the public config. If it is invalid, `ConfigErrorScreen` lists the problems (key names only) and the app does not start. `vite build` runs the same check, so a bad config normally never ships.
3. `createRoot` gets `onCaughtError`, `onUncaughtError` and `onRecoverableError`, which go to the development-only logger.
4. `App` creates the services (API client, session, query cache), one `ToastProvider` and one browser router, inside `AppErrorBoundary`.
5. `ServicesProvider` calls `session.restore()` once: one `POST /auth/refresh` with the HttpOnly cookie. Until it answers, guarded routes show "Checking your session".

## 3. Routing and layout

- Route tree in `src/app/router.tsx`: `/login` outside the shell (behind `PublicOnly`, which sends a signed-in user to the requested page); inside `SignedInShell` (`RequireAuth` + `AppShell` with the user's role, email and Sign out) the seven screens `/` (Overview), `/workspace`, `/customers`, `/churn`, `/traces` (and `/traces/:sessionId`), `/history`, `/settings`, and a not-found page. Each screen route lazily loads its page from `src/features/` (Stage 4). A pathless route with `RouteErrorPage` wraps all pages, so a page error or a failed chunk load renders inside the shell; `AppErrorBoundary` covers everything above the router.
- `AppShell` (DESIGN.md layout): skip link first; from 1024 px a persistent navy sidebar beside the content; below 1024 px the sidebar is a modal drawer opened from the header (focus moves in, Tab stays inside, Escape or a link closes it, focus returns to the menu button). After a client-side navigation, focus moves to `<main>`; each page sets its own `<title>`.

## 4. Authentication and API (P6-10)

- **Tokens.** The access token is a private field of `SessionManager`; it is not in React state, web storage, a cookie, the URL or a log. The refresh token is the Host's HttpOnly cookie `dm_rt` (path `/api/v1/auth`, SameSite Lax in development, Strict in production); JavaScript never sees it.
- **Requests.** `ApiClient.request(path, schema)` builds `<origin>/api/v1<path>`, sends `Authorization: Bearer` from memory and an `X-Correlation-ID`, applies a 15 s timeout (10 s for auth) and the caller's `AbortSignal`, and parses the strict envelope and `data` schema. Failures become `ApiError` with a kind (`http`, `network`, `timeout`, `aborted`, `invalid_response`, `interrupted`), the status, the code, the `traceId` (shown as a reference id) and `Retry-After`; the message is chosen from the code, never copied from the server.
- **Refresh.** A 401 `UNAUTHORIZED` on a Bearer request triggers `session.refresh()`, which is single flight: every caller in the tab shares one `/auth/refresh`. The request is retried once with the new token; a second 401 ends the session. Refresh itself is never retried. Any failed refresh ends the session with a reason (`expired`, `reuse`, `rate_limited`, `unavailable`), clears the token, the user and the query cache, and `RequireAuth` redirects to `/login?returnTo=...`.
- **Sign-out.** `POST /auth/logout` (the Host revokes the token and clears the cookie), then local state is cleared whatever the Host answered.
- **Queries.** `queries.ts` hooks pass the query `AbortSignal` to fetch; keys start with `dm` and hold only filter values. Retries: at most one, only for network, timeout, interrupted streams and 502/503/504 (`retryOnce`).
- **Streaming.** `streamAnalyticsQuery` POSTs with `Accept: text/event-stream` and reads `response.body` with `SseParser`: streaming UTF-8 decoding, LF/CRLF/CR line ends (a CR at a chunk end waits for the next chunk), frames split over chunks and several frames per chunk, comments ignored, a 1,000,000-character frame limit. Each frame is validated against its contract schema; the stream ends at the one `result` or `error` frame, and a stream that closes without one is `interrupted`. A JSON error before the stream (401 with one refresh and one retry, 429 with `Retry-After`) is read as a normal envelope. The AI Workspace screen that uses it is P6-12.

## 5. Tables and charts (P6-11)

- **Tables.** `DataTable` renders a real `<table>` with a caption. Sortable headers are buttons inside `<th aria-sort>`; with `onSortChange` the sort is sent to the Host (the customer list sorts server-side), otherwise rows are sorted locally by `sortValue` (stable, missing values last). Server pagination shows "Showing a–b of n" and Previous/Next; `clientPageSize` pages loaded rows. Loading shows skeleton rows with one status message and `aria-busy`; `busy` dims a page that is being replaced. Cells show only what the caller passes: customer emails always go through `maskEmail`, money and numbers through `lib/format.ts`, a missing value is an em dash.
- **Charts.** The wrappers take `SeriesPoint` (x plus a value per series) or `DonutSlice` values produced by `apiSeries.ts` from data that passed the API schemas; they never have default data. Every chart sits in `ChartFrame`: loading, empty or safe error state, a screen-reader summary (count, range, highest and last value per series), an HTML legend, and a data table with exactly the plotted values. The SVG is `aria-hidden` and not focusable (`accessibilityLayer={false}`, Pie `rootTabIndex={-1}`). Tooltips show formatted values only. Animations are off.

## 6. Screens (Stage 4)

- Every page renders `PageHeader`, reads data only through the `queries.ts` hooks (or the Stage 3 stream reader) and shows loading, empty, safe-error and permission states; see [SCREENS.md](SCREENS.md) for each Stitch mapping.
- **Roles.** Navigation shows all seven entries to every role (the Host gives VIEWER read access to every screen). Inside screens, role-restricted parts are not rendered and their requests are never made for other roles: customer activity, scoring and the ranked at-risk list (ADMIN, DATA_ANALYST), system status and user administration (ADMIN). Field rules the Host applies (VIEWER probabilities `null`) are shown as "Hidden for your role". The Host remains the authority; a 403 always shows the permission state.
- **Churn source per customer.** `model` rows show the stored prediction of the active model; `rule` rows show a Rule_V1 band and never a probability (`features/customers/churnDisplay.tsx`).
- **Demo mode.** The shell shows a persistent demo notice when `/analytics/capabilities` reports demo mode; every business response's `dataMode` is shown as a badge; demo model metrics are not-trained and the demo scoring formula is never presented as the trained model.
- **Workspace.** One question at a time; the conversation lives in the page; cancel aborts the fetch (the Host records the session as aborted); a finished answer is linked to its session by matching the masked title in the refreshed session list (`titleMatches`).
- **CSV export.** Customer Analytics and the ranked at-risk list export the rows on screen with their masked values (`lib/csv.ts`); no server export exists.

## 7. Styling

Dark only. Design tokens are CSS custom properties in `src/styles/tokens.css` (the DESIGN.md prose palette: canvas `#0B0D12`, navigation `#111520`, cards `#161B26`, hairlines `#232A3B`, text `#F3F4F6`/`#94A3B8`, accent `#3B82F6`, AI violet `#8B5CF6`, data palette blue, violet, emerald, amber, rose). `index.css` maps them into Tailwind with `@theme inline` and removes Tailwind's default palette, so only token colours exist. The DESIGN.md type scale (`text-headline-lg` ... `text-mono-label`), radii and breakpoints are set in `@theme`. Inter and JetBrains Mono are self-hosted through `@fontsource-variable/*` (woff2 files bundled into `/assets`, `font-src 'self'`); icons are inline SVG (`Icon`), not the Material Symbols font. Charts use the same colours through `chartTheme.ts` (SVG attributes cannot read CSS variables; a test keeps both equal). Numbers render with tabular figures; formatting is fixed to en-US and labelled UTC (`lib/format.ts`), and a missing value is an em dash, never 0. Where a DESIGN.md colour fails WCAG 2.2 AA in a role, a nearby shade is used for that role (solid buttons `#2563EB`, blue and violet text `#60A5FA`/`#A78BFA`, control borders `#64748B`); `tokens.test.ts` checks every text, control, focus and chart pair.

## 8. Configuration

| Variable | Where it is read | Default | Notes |
|---|---|---|---|
| `VITE_API_BASE_URL` | browser bundle (public) | `/api/v1` | same-origin path only; an absolute URL fails the build |
| `HOST_PROXY_TARGET` | `vite.config.ts` only | `http://localhost:4000` | where the dev and preview servers forward `/api` |

Any other `VITE_*` key, or one whose name looks like a secret, fails `vite build` and the startup check.

## 9. Security model

| Requirement | Status | Where |
|---|---|---|
| Strict CSP and security headers | Done: production policy without inline code or eval, `connect-src 'self'` only, `frame-ancestors 'none'`, Trusted Types | `config/security-headers.ts`, unit and e2e tests |
| No `dangerouslySetInnerHTML` or raw HTML sinks | Done: lint error | `eslint.config.js` |
| No console output in production | Done | `src/lib/logger.ts`, `src/main.tsx`, `src/app/App.tsx` |
| Nothing stored in the browser | Guarded: lint bans `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` everywhere | `eslint.config.js` |
| Network only through the API module | Guarded: lint bans `fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket` outside `src/api/http.ts` and `src/api/sse.ts` | `eslint.config.js` |
| Public config only in `VITE_*`, same origin only | Done | `src/config/env.ts`, `src/api/http.ts` (URL check at request time) |
| Access token in memory only, refresh token HttpOnly | Done (P6-10): unit tests and the live e2e check (`context.cookies()`: `httpOnly: true`, path `/api/v1/auth`) | `src/api/session.ts`, `e2e/auth.spec.ts` |
| Validated responses | Done (P6-10): strict schemas, contract-example test, real Host responses in e2e | `src/api/schemas/`, `src/api/contract.test.ts` |

Hiding a control in the UI is never the access check: the Host enforces roles, and the UI handles 401 and 403 wherever they can occur.

## 10. Testing

| Layer | Tool | What it covers |
|---|---|---|
| Unit and component | Vitest, jsdom, Testing Library | env schema, token contrast, security headers (with a docs drift check), routing, focus, drawer, error boundaries, primitives, state views, toasts |
| API, auth and stream (P6-10) | Vitest + MSW 3 (test-only fake Host) | `http.test.ts` (same origin, credentials, timeout, abort, network, invalid envelope, safe messages, one refresh and one retry, no loop), `session.test.ts` (sign-in, invalid credentials, rate limit, deactivated, Host down, restore, five concurrent 401s → one refresh, expiry, reuse, sign-out, refresh during sign-out), `sse.test.ts` (chunk boundaries byte by byte, UTF-8 splits, CR/CRLF, malformed and unknown frames, error frame, interruption, abort, connection drop, 401 retry), `contract.test.ts`, `errors.test.ts`, `auth.test.tsx` (guards, Login states, sign-out, session-end notices, three roles) |
| Tables and charts (P6-11) | Vitest + MSW 3 | `dataTable.test.tsx` (headers, `aria-sort`, client and server sort, server and client pages, skeleton, empty, safe error with retry, forbidden, masking; the customer list through `useCustomers` with sort sent to the Host), `charts.test.tsx` (overview and churn charts through `useOverview`/`useChurnOverview`: summaries, legends, tables equal to the contract values, band colours, non-focusable SVG, safe error, empty states, gaps) |
| End to end | Playwright (Chromium) + axe-core | production build under the production CSP: headers, dark only, no third-party request, self-hosted fonts, WCAG 2.2 AA scan, Login at 375/768/1280 px; chart harness under the production CSP and Trusted Types: five charts drawn, no console output, tooltip on hover, table toggle, keyboard sort, masked emails, 375/768/1280 px without overflow and with axe 0 violations |
| Screens (Stage 4) | Vitest + MSW 3 (fake Host with contract examples, demo mode, failures, SSE scripts, admin store) | `workspace`, `history`, `overview`, `customers`, `churn`, `settings` tests: data from the responses, role visibility and absent requests, loading, empty, safe error and permission states, demo labels, CSV |
| Live screens (opt-in) | Playwright against the real Host | `screens.spec.ts`: one sign-in per role, every screen, values compared with the captured Host responses, cross-user session 404, masked emails and CSV, admin changes that are reverted, axe 0 and no overflow at 375/768/1280 px, no foreign request, empty storage, no console output; `E2E_HOST_MODE=demo` against a demo-mode Host |
| Live (opt-in) | Playwright against the real Host | `E2E_LIVE_HOST=1` + seed passwords in `E2E_*_PASSWORD`: three role sign-ins, token not stored, HttpOnly cookie, real responses parsed with the client schemas, 403 for other roles, restore, three concurrent tabs, sign-out, failed refresh, reuse detection |

`react-client-ci` in `.github/workflows/ci.yml` runs format check, lint, typecheck, unit tests, build and a runtime-dependency audit on Node 24. End-to-end tests run locally (`npm run e2e:install` once, then `npm run e2e`).
