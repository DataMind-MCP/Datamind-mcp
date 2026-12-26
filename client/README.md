# DataMind MCP dashboard (`client/`)

React 19 + TypeScript + Vite single-page app for the DataMind Host. Dark only; same-origin `/api/v1` only. Design and decisions: [`docs/frontend/`](../docs/frontend/). Visual references: [`design-preference/`](../design-preference/) (never modified).

## Run locally

Requires Node `>=22.22.0` (CI uses Node 24). Start the Host first (`host/`, default `http://localhost:4000`).

```powershell
npm ci
npm run dev        # http://localhost:5173, /api is proxied to the Host
```

Optional settings: copy `.env.example` to `.env.local`. Never put a secret in a `VITE_*` variable; the build refuses names that look like one, and `VITE_API_BASE_URL` accepts a same-origin path only.

## Scripts

| Script                            | What it does                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Dev server with hot reload and the `/api` proxy                                                   |
| `npm run build`                   | Production build into `dist/`                                                                     |
| `npm run preview`                 | Serves `dist/` on http://localhost:4173 with the production security headers and the `/api` proxy |
| `npm run lint`                    | ESLint, zero warnings allowed                                                                     |
| `npm run format` / `format:check` | Prettier write / check                                                                            |
| `npm run typecheck`               | TypeScript for the app and for the Node-side config                                               |
| `npm test`                        | Vitest unit, component, API, auth and stream tests (MSW, test-only)                               |
| `npm run e2e:install`             | Downloads Playwright's Chromium (once)                                                            |
| `npm run e2e`                     | Builds, starts `preview`, runs Playwright + axe-core                                              |

## Signing in

The Login screen calls the real Host (`POST /api/v1/auth/login`). The access token stays in memory; the refresh token is the Host's HttpOnly cookie, so a page reload restores the session with one `/auth/refresh`. Seed accounts are created by `host/prisma/seed.ts` (passwords from the Host's seed env, never committed).

## Live end-to-end checks (real Host)

`npm run e2e` without a Host runs the shell, Login and chart-harness specs; the live specs are skipped (Phase 6 final gate: `17 passed, 11 skipped`).

The live specs run only with `E2E_LIVE_HOST=1`. With the Host running (and its MCP server), set the seed passwords in `E2E_ADMIN_PASSWORD`, `E2E_ANALYST_PASSWORD`, `E2E_VIEWER_PASSWORD`, point the preview proxy at the Host with `HOST_PROXY_TARGET` (for example `http://localhost:4010`), then run one spec at a time:

| Spec                     | What it checks                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `e2e/auth.spec.ts`       | Sign-in, reload with one refresh, role guards, sign-out, token storage                                                                       |
| `e2e/login.spec.ts`      | Login screen states (also runs offline)                                                                                                      |
| `e2e/screens.spec.ts`    | Every screen for ADMIN, DATA_ANALYST and VIEWER at 375, 768, 1024 and 1280 px, axe WCAG 2.2 AA, no horizontal overflow, same origin          |
| `e2e/acceptance.spec.ts` | Keyboard and focus traps, workspace tool order and stored traces per role, cancel, interrupted streams and retry, masked CSV, admin refusals |

Each spec signs in once per role. The Host allows 5 logins per 15 minutes per IP, so restart the Host between specs if the limit is reached (without Redis the in-memory fallback bucket resets on restart). Do not commit the passwords or put them in `.env` files read by Vite.

Opt-in fault runs in `e2e/acceptance.spec.ts` (skipped by default):

- `E2E_OUTAGE=1`: ADMIN asks once, the spec writes `test-results/outage-ready`; stop the Python MCP server and create `test-results/outage-stopped`; the next question must get 503 `MCP_UNAVAILABLE` with the safe message and "Try again".
- `E2E_TOOL_TIMEOUT=1` with the Host started on `MCP_TIMEOUT_MS=100`: a real `get_customer_metrics` timeout on the card and in the stored trace. Run it against a warm Python server; on a cold start, tool discovery took about 1.2 s and the run failed before any tool call.

Demo mode: set `E2E_HOST_MODE=demo` and point `HOST_PROXY_TARGET` at a Host started with `DEMO_FALLBACK_MODE=true` (Python may be stopped), then run `e2e/screens.spec.ts`. That run asks no question and changes no user.

## Screens

All eight Stitch screens are built; the mapping, what each omits and the P6-18 acceptance results are in [`docs/frontend/SCREENS.md`](../docs/frontend/SCREENS.md). The ADMIN run of `e2e/screens.spec.ts` changes the VIEWER seed account's role and active flag and restores both. Screenshots for the Stitch comparison are written to `test-results/screens/`; the folder is git-ignored and Playwright clears it at the start of every run.

## Adding a dependency

Exact version, at least 14 days old, whole tree included:

```powershell
npm install --save-exact --before=<UTC date 14 days ago> <name>@<version>
```

Then add one line to [`docs/frontend/DEPENDENCIES.md`](../docs/frontend/DEPENDENCIES.md).
