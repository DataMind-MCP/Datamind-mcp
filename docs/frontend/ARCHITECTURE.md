# Frontend architecture (`client/`)

The React dashboard is a single-page app built by Vite into static files. It talks to one backend, the Node.js Host, over HTTPS JSON and a streamed (`text/event-stream`) answer per question. It never talks to the MCP server, the LLM or a database. Choices and their reasons are in [DECISIONS.md](DECISIONS.md); packages in [DEPENDENCIES.md](DEPENDENCIES.md); headers in [SECURITY_HEADERS.md](SECURITY_HEADERS.md).

```
Browser (one origin)
  ├── /            static files from client/dist (index.html, /assets/*, theme-init.js)
  └── /api/v1/...  proxied to the Host (Vite dev/preview server locally, Nginx in production)
                     ├── JSON envelope responses  (auth, capabilities, sessions)
                     └── SSE over fetch            (POST /analytics/query)
```

## 1. Folder layout

| Path | Contents |
|---|---|
| `src/main.tsx` | Entry point: Zod config, env check, React root with error hooks |
| `src/app/` | `App` (providers), `router.tsx` (route table), `AppShell` (layout), `queryClient.ts`, `ConfigErrorScreen` |
| `src/pages/` | One file per route; each is its own lazy-loaded chunk |
| `src/components/` | Shared UI: error boundaries and fallback, theme selector, loading state |
| `src/config/` | `env.ts` (pure schema, also used by `vite.config.ts`), `runtime.ts` (reads `import.meta.env`) |
| `src/lib/` | Framework-free helpers: `theme.ts`, `logger.ts`, `zodConfig.ts` |
| `src/styles/` | `tokens.css` (design tokens), `index.css` (Tailwind and base styles) |
| `src/test/` | Vitest setup |
| `config/` | Node-side build config: `security-headers.ts` |
| `e2e/` | Playwright tests against the production build |
| `public/` | Files served as-is: `theme-init.js`, `favicon.svg` |

Later branches add `src/api/` (HTTP client, Zod schemas of every Host response, SSE reader) and feature folders (auth, ask, history). Pages stay thin; logic lives in hooks and plain modules that can be tested without React.

## 2. Startup

1. `lib/zodConfig.ts` switches Zod to jitless mode. Without it, Zod's `new Function` probe is reported as a CSP violation.
2. `getEnv()` validates the public config. If it is invalid, `ConfigErrorScreen` lists the problems (key names only) and the app does not start. `vite build` runs the same check, so a bad config normally never ships.
3. `createRoot` gets `onCaughtError`, `onUncaughtError` and `onRecoverableError`, which go to the development-only logger. React would otherwise write them to the console in production.
4. `App` creates one `QueryClient` and one browser router, inside `AppErrorBoundary`.
5. `public/theme-init.js` has already set `<html data-theme>` from `<head>`, so the first paint uses the right theme.

## 3. Routing and layout

- Route table in `src/app/router.tsx`: `/` (Ask), `/history`, `*` (not found). Pages load through React Router's `lazy`, so each page is a separate chunk.
- `AppShell` is the root layout: skip link, header with the main navigation (`aria-current` on the active link), theme selector, `<main id="main">`.
- A pathless route with `RouteErrorPage` wraps all pages, so a page error or a failed chunk load renders inside the shell and the navigation keeps working. The root route has the same boundary for errors in the shell itself, and `AppErrorBoundary` covers everything above the router.
- After a client-side navigation, focus moves to `<main>`; each page sets its own `<title>` (React 19 moves it into `<head>`).

## 4. Styling

Design tokens are CSS custom properties in `src/styles/tokens.css`, with a light and a dark set. `index.css` maps them into Tailwind with `@theme inline` and removes Tailwind's default palette, so `bg-surface`, `text-fg`, `text-fg-muted`, `border-line`, `bg-primary`, `text-danger` and the other token names are the only colours available. Spacing (4 px grid), type scale, radius and fonts (system fonts only) are set in `@theme`. A unit test checks WCAG contrast for every text, status, border and focus pair in both themes.

## 5. Configuration

| Variable | Where it is read | Default | Notes |
|---|---|---|---|
| `VITE_API_BASE_URL` | browser bundle (public) | `/api/v1` | same-origin path, or an https URL (http only on localhost) |
| `HOST_PROXY_TARGET` | `vite.config.ts` only | `http://localhost:4000` | where the dev and preview servers forward `/api` |

Any other `VITE_*` key, or one whose name looks like a secret, fails `vite build` and the startup check. `client/.env.example` documents both variables.

## 6. Security model

| Requirement | Status in F1 | Where |
|---|---|---|
| Strict CSP and security headers | Done: production policy without inline code or eval, `frame-ancestors 'none'`, Trusted Types | `config/security-headers.ts`, checked by unit and e2e tests |
| No `dangerouslySetInnerHTML` or raw HTML sinks | Done: lint error | `eslint.config.js` |
| No console output in production | Done: logger removed from the build; React and React Router errors routed to it; e2e checks a clean console | `src/lib/logger.ts`, `src/main.tsx`, `src/app/App.tsx` |
| Tokens in memory only | Guarded: lint bans web storage and `document.cookie`; the theme preference is the only stored value | `eslint.config.js`, `src/lib/theme.ts` |
| Public config only in `VITE_*` | Done: unknown or secret-looking keys fail the build | `src/config/env.ts` |
| Single-flight refresh, one retry, logout, cache cleared on logout | Planned (auth branch) | DECISIONS D8, D9 |
| Zod validation of every response and SSE frame, contract-drift test | Planned (API client and stream branches) | DECISIONS D10 |
| Same-origin return-to allow-list | Planned (auth branch) | |
| CSV-injection-safe export | Planned (results branch) | |
| Rate limits, concurrent-query limit, double-submit guard, stream abort | Planned (ask/stream branch) | DECISIONS D9, `docs/api/sse-protocol.md` section 5 |

Hiding a control in the UI is never the access check: the Host enforces roles, and the UI handles 401 and 403 wherever they can occur.

## 7. Testing

| Layer | Tool | What it covers now |
|---|---|---|
| Unit and component | Vitest, jsdom, Testing Library | env schema, theme logic, token contrast, security headers (with a docs drift check), routing, focus, error boundaries, theme selector |
| End to end | Playwright (Chromium) + axe-core | production build under the production CSP: clean console, skip link, not-found page, WCAG 2.2 AA scan in both themes, theme kept across reload |

`client-ci` in `.github/workflows/ci.yml` runs format check, lint, typecheck, unit tests, build and a runtime-dependency audit on Node 24. End-to-end tests run locally for now (`npm run e2e:install` once, then `npm run e2e`).

## 8. Known limits

- The main chunk is 429 kB (132 kB gzip): React, React DOM, React Router, TanStack Query and Zod. Pages are split out; vendor splitting can wait until there is something to measure against.
- Page content is a placeholder until the feature branches land.
