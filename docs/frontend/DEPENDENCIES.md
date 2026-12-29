# Frontend dependencies (`client/`)

## Rules

1. **Exact versions only.** `client/.npmrc` sets `save-exact=true`; `package.json` has no `^` or `~`.
2. **At least 14 days old, including transitive packages.** Install with npm's `--before` flag so the whole tree is resolved as it was 14 days ago:
   ```powershell
   npm install --save-exact --before=2026-12-06T12:00:00Z <name>@<version>   # use today minus 14 days
   ```
3. **The lockfile is committed** and CI installs with `npm ci`.
4. **Add a package only in the branch that uses it**, and add its line below in the same commit.
5. **Audit honestly:** run `npm audit` (all packages) and `npm audit --omit=dev` (what ships to browsers); write the real result below. CI fails on a high or critical advisory in runtime packages.

## Runtime (shipped to the browser)

| Package | Version | Published | Why |
|---|---|---|---|
| `react` | 19.3.1 | 2026-10-14 | UI library |
| `react-dom` | 19.3.1 | 2026-10-14 | React renderer for the browser |
| `react-router` | 8.5.3 | 2026-11-24 | Routing with lazy-loaded route modules and route error boundaries |
| `@tanstack/react-query` | 5.108.6 | 2026-12-06 | Server-state cache (capabilities, sessions); cleared on logout |
| `zod` | 4.6.7 | 2026-10-12 | Runtime validation of env config, API responses and SSE frames |
| `recharts` | 3.11.3 | 2026-11-29 | **(Phase 6, P6-09)** Chart primitives (approved stack); SVG only, no CDN |
| `react-is` | 19.3.1 | 2026-10-14 | **(Phase 6, P6-09)** Peer dependency of Recharts, same version as React |
| `@fontsource-variable/inter` | 5.3.1 | 2026-12-06 | **(Phase 6, P6-09)** Self-hosted Inter (woff2 bundled by Vite; replaces the Google Fonts link of the Stitch files) |
| `@fontsource-variable/jetbrains-mono` | 5.3.1 | 2026-12-06 | **(Phase 6, P6-09)** Self-hosted JetBrains Mono for metrics, ids and code |

## Development only

| Package | Version | Published | Why |
|---|---|---|---|
| `vite` | 8.4.1 | 2026-12-02 | Dev server with the `/api` proxy, production build, preview server |
| `@vitejs/plugin-react` | 6.3.1 | 2026-12-02 | JSX transform and fast refresh for Vite |
| `typescript` | 6.0.3 | 2026-04-16 | Type checking (6.0, not 7: `typescript-eslint` supports `<6.1.0`) |
| `@types/node` | 24.19.4 | 2026-11-25 | Node types for config files; matches the Node 24 CI runtime |
| `@types/react` | 19.3.3 | 2026-11-25 | React types |
| `@types/react-dom` | 19.3.0 | 2026-09-09 | React DOM types |
| `tailwindcss` | 4.3.5 | 2026-11-06 | Utility CSS on top of the design tokens |
| `@tailwindcss/vite` | 4.3.5 | 2026-11-06 | Tailwind integration for Vite |
| `eslint` | 10.16.0 | 2026-11-27 | Linting |
| `@eslint/js` | 10.0.1 | 2026-02-06 | ESLint recommended rules |
| `typescript-eslint` | 8.74.0 | 2026-11-23 | Type-aware lint rules for TypeScript |
| `eslint-plugin-react-hooks` | 7.1.1 | 2026-04-17 | Rules of Hooks and dependency checks |
| `eslint-plugin-jsx-a11y-x` | 0.2.1 | 2026-12-02 | Accessibility lint rules (eslint-community fork of `eslint-plugin-jsx-a11y`, which does not support ESLint 10) |
| `eslint-plugin-security` | 4.2.1 | 2026-10-30 | Security lint rules (unsafe regex, eval-like calls) |
| `eslint-config-prettier` | 10.1.9 | 2026-11-27 | Turns off lint rules that conflict with Prettier |
| `globals` | 17.15.0 | 2026-12-01 | Browser and Node global names for ESLint |
| `prettier` | 3.10.2 | 2026-12-03 | Formatting |
| `vitest` | 5.1.2 | 2026-11-25 | Unit and component tests |
| `jsdom` | 31.0.1 | 2026-11-13 | Browser-like DOM for Vitest |
| `@testing-library/react` | 16.3.3 | 2026-08-27 | Component tests through the accessible DOM |
| `@testing-library/dom` | 10.4.2 | 2026-09-13 | Queries used by Testing Library (peer of the React package) |
| `@testing-library/jest-dom` | 8.0.0 | 2026-11-19 | DOM matchers (`toBeInTheDocument`, `toHaveAccessibleName`) |
| `@testing-library/user-event` | 14.6.14 | 2026-12-02 | Realistic keyboard and pointer input in tests |
| `@playwright/test` | 1.65.2 | 2026-12-01 | End-to-end tests in a real browser |
| `@axe-core/playwright` | 4.14.1 | 2026-11-24 | Automated accessibility checks in end-to-end tests |
| `msw` | 3.0.10 | 2026-12-08 | **(Phase 6, P6-10)** Test-only API mocking in Vitest (`msw/node`; unhandled requests fail the test). Never imported by `src/` outside tests; not in the bundle |

## Checks

Phase 6, P6-10, 2026-12-25: `msw` 3.0.10 installed with `npm install --save-exact --save-dev --before=2026-12-11T00:00:00Z` (41 lockfile entries added; 3.0.13 was newer than the cutoff). `npm audit` and `npm audit --omit=dev`: `found 0 vulnerabilities`.

Phase 6 (`feat/phase6-ui`), P6-09, 2026-12-25: installed with `npm install --save-exact --before=2026-12-11T00:00:00Z` (14 days before the install date), so the whole added tree resolves as of the cutoff (`added 40 packages`). `npm audit` and `npm audit --omit=dev`: `found 0 vulnerabilities`.


Results from the F1 branch (`feat/fe-foundation`), 2026-12-20:

- Age: all 299 entries in `package-lock.json` were published on or before 2026-12-06T12:00:00Z (checked against the registry `time` field; newest: `tldts@7.6.6`, 2026-12-06T10:41Z).
- `npm audit` (all 264 installed packages): `found 0 vulnerabilities`.
- `npm audit --omit=dev`: `found 0 vulnerabilities`. The runtime tree has 12 lockfile entries: the 5 packages above plus `@tanstack/query-core`, `scheduler`, `cookie-es`, `@remix-run/route-pattern` (React Router), and `@types/react`, `@types/react-dom`, `csstype` (type-only peers of React Router; nothing reaches the bundle).
- npm marked no installed package as deprecated (ESLint 9.39.5 was, which is why ESLint 10 is used; DECISIONS D2).
