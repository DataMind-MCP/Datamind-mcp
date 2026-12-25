# Frontend architecture (`client/`)

The React dashboard is a single-page app built by Vite into static files. It talks to one backend, the Node.js Host, on the **same origin** (`/api/v1`), with JSON envelope responses and one streamed (`text/event-stream`) answer per question. It never talks to the Python service (`/mcp`, `/internal/v1`), an LLM or a database. Choices and their reasons are in [DECISIONS.md](DECISIONS.md); packages in [DEPENDENCIES.md](DEPENDENCIES.md); headers in [SECURITY_HEADERS.md](SECURITY_HEADERS.md).

Phase 6 Stage 3 status: P6-08 (foundation) and P6-09 (fonts, shell and routes for the eight screens, shared visual components) are implemented; P6-10 and P6-11 extend the sections below.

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
| `src/app/` | `App` (providers), `router.tsx` (route tree), `AppShell` (responsive layout), `navigation.ts` (the seven sidebar entries and their roles), `screens.ts` (screen-to-task mapping), `queryClient.ts`, `ConfigErrorScreen` |
| `src/components/data/` | `MetricCard` (mono KPI, no invented delta), status badges (session, churn risk, churn source), `ToolCallPill` |
| `src/components/charts/` | `chartTheme.ts` (token colours for SVG, axis and grid props), `ChartFrame` (states, summary, table toggle), `ChartTooltipContent`, `ChartLegend` |
| `src/pages/` | One file per route; each is its own lazy-loaded chunk |
| `src/components/ui/` | Primitives: `Button`, `TextField`, `SelectField`, `Dialog`, `Badge`, `Card`, `Skeleton`, `Tooltip`, table primitives, `Icon` (inline SVG) |
| `src/components/states/` | Loading, empty, error (with reference id), forbidden, model-unavailable and demo views |
| `src/components/toast/` | `ToastProvider` and `useToast` (one notification region) |
| `src/components/` | Error boundaries and fallback, page loading |
| `src/config/` | `env.ts` (pure schema, also used by `vite.config.ts`), `runtime.ts` (reads `import.meta.env`) |
| `src/lib/` | Framework-free helpers: `cn.ts` (class join, lookup tables), `format.ts` (numbers, money, percent, probability, dates, UTC timestamps, durations), `logger.ts`, `zodConfig.ts` |
| `src/styles/` | `tokens.css` (dark-only design tokens), `index.css` (Tailwind theme, type scale, base styles) |
| `src/test/` | Vitest setup |
| `config/` | Node-side build config: `security-headers.ts` |
| `e2e/` | Playwright tests against the production build |
| `public/` | Files served as-is: `favicon.svg` |

## 2. Startup

1. `lib/zodConfig.ts` switches Zod to jitless mode. Without it, Zod's `new Function` probe is reported as a CSP violation.
2. `getEnv()` validates the public config. If it is invalid, `ConfigErrorScreen` lists the problems (key names only) and the app does not start. `vite build` runs the same check, so a bad config normally never ships.
3. `createRoot` gets `onCaughtError`, `onUncaughtError` and `onRecoverableError`, which go to the development-only logger.
4. `App` creates one `QueryClient`, one `ToastProvider` and one browser router, inside `AppErrorBoundary`.

## 3. Routing and layout

- Route tree in `src/app/router.tsx`: `/login` outside the shell; inside `AppShell` the seven screens `/` (Overview), `/workspace`, `/customers`, `/churn`, `/traces` (and `/traces/:sessionId`), `/history`, `/settings`, and a not-found page. Until Stage 4, each screen route shows which task builds it and which Host endpoints it will use; it shows no figures. A pathless route with `RouteErrorPage` wraps all pages, so a page error or a failed chunk load renders inside the shell; `AppErrorBoundary` covers everything above the router.
- `AppShell` (DESIGN.md layout): skip link first; from 1024 px a persistent navy sidebar beside the content; below 1024 px the sidebar is a modal drawer opened from the header (focus moves in, Tab stays inside, Escape or a link closes it, focus returns to the menu button). After a client-side navigation, focus moves to `<main>`; each page sets its own `<title>`.

## 4. Styling

Dark only. Design tokens are CSS custom properties in `src/styles/tokens.css` (the DESIGN.md prose palette: canvas `#0B0D12`, navigation `#111520`, cards `#161B26`, hairlines `#232A3B`, text `#F3F4F6`/`#94A3B8`, accent `#3B82F6`, AI violet `#8B5CF6`, data palette blue, violet, emerald, amber, rose). `index.css` maps them into Tailwind with `@theme inline` and removes Tailwind's default palette, so only token colours exist. The DESIGN.md type scale (`text-headline-lg` ... `text-mono-label`), radii and breakpoints are set in `@theme`. Inter and JetBrains Mono are self-hosted through `@fontsource-variable/*` (woff2 files bundled into `/assets`, `font-src 'self'`); icons are inline SVG (`Icon`), not the Material Symbols font. Charts use the same colours through `chartTheme.ts` (SVG attributes cannot read CSS variables; a test keeps both equal). Numbers render with tabular figures; formatting is fixed to en-US and labelled UTC (`lib/format.ts`), and a missing value is an em dash, never 0. Where a DESIGN.md colour fails WCAG 2.2 AA in a role, a nearby shade is used for that role (solid buttons `#2563EB`, blue and violet text `#60A5FA`/`#A78BFA`, control borders `#64748B`); `tokens.test.ts` checks every text, control, focus and chart pair.

## 5. Configuration

| Variable | Where it is read | Default | Notes |
|---|---|---|---|
| `VITE_API_BASE_URL` | browser bundle (public) | `/api/v1` | same-origin path only; an absolute URL fails the build |
| `HOST_PROXY_TARGET` | `vite.config.ts` only | `http://localhost:4000` | where the dev and preview servers forward `/api` |

Any other `VITE_*` key, or one whose name looks like a secret, fails `vite build` and the startup check.

## 6. Security model

| Requirement | Status | Where |
|---|---|---|
| Strict CSP and security headers | Done: production policy without inline code or eval, `connect-src 'self'` only, `frame-ancestors 'none'`, Trusted Types | `config/security-headers.ts`, unit and e2e tests |
| No `dangerouslySetInnerHTML` or raw HTML sinks | Done: lint error | `eslint.config.js` |
| No console output in production | Done | `src/lib/logger.ts`, `src/main.tsx`, `src/app/App.tsx` |
| Nothing stored in the browser | Guarded: lint bans `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` everywhere | `eslint.config.js` |
| Network only through the API module | Guarded: lint bans `fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket` outside `src/api/http.ts` and `src/api/sse.ts` | `eslint.config.js` |
| Public config only in `VITE_*`, same origin only | Done | `src/config/env.ts` |

Hiding a control in the UI is never the access check: the Host enforces roles, and the UI handles 401 and 403 wherever they can occur.

## 7. Testing

| Layer | Tool | What it covers |
|---|---|---|
| Unit and component | Vitest, jsdom, Testing Library | env schema, token contrast, security headers (with a docs drift check), routing, focus, drawer, error boundaries, primitives, state views, toasts |
| End to end | Playwright (Chromium) + axe-core | production build under the production CSP: headers, dark only, no third-party request, self-hosted fonts, WCAG 2.2 AA scan |

`react-client-ci` in `.github/workflows/ci.yml` runs format check, lint, typecheck, unit tests, build and a runtime-dependency audit on Node 24. End-to-end tests run locally (`npm run e2e:install` once, then `npm run e2e`).
