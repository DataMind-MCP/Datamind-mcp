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

`e2e/auth.spec.ts` is skipped unless `E2E_LIVE_HOST=1`. With the Host running (and its MCP server), set the seed passwords in `E2E_ADMIN_PASSWORD`, `E2E_ANALYST_PASSWORD`, `E2E_VIEWER_PASSWORD`, point the preview proxy at the Host with `HOST_PROXY_TARGET` (for example `http://localhost:4010`), then run `npx playwright test e2e/auth.spec.ts`. It signs in once per role (the Host allows 5 logins per 15 minutes per IP). Do not commit the passwords or put them in `.env` files read by Vite.

## Screens

All eight Stitch screens are built (Stage 4); the mapping and what each omits are in [`docs/frontend/SCREENS.md`](../docs/frontend/SCREENS.md). `e2e/screens.spec.ts` walks every screen against the real Host for ADMIN, DATA_ANALYST and VIEWER (one sign-in each; restart the Host between runs if the login rate limit is reached, since the in-memory fallback bucket resets). Set `E2E_HOST_MODE=demo` and point `HOST_PROXY_TARGET` at a Host started with `DEMO_FALLBACK_MODE=true` to check demo mode; that run asks no question and changes no user. The ADMIN run changes the VIEWER seed account's role and active flag and restores both. Screenshots for the Stitch comparison are written to `test-results/screens/`.

## Adding a dependency

Exact version, at least 14 days old, whole tree included:

```powershell
npm install --save-exact --before=<UTC date 14 days ago> <name>@<version>
```

Then add one line to [`docs/frontend/DEPENDENCIES.md`](../docs/frontend/DEPENDENCIES.md).
