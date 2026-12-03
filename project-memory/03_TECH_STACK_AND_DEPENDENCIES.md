# 03 — Tech stack & dependencies

Back to [00](00_MASTER_CONTEXT.md). Source: `package.json`, `npm ls`, `npm outdated`, `npm audit` (run 2026-12-03).

## Runtime / languages

- TypeScript 5.9.3 (strict, `noUncheckedIndexedAccess`) — `tsconfig.json`. ~7.6k LOC in `src/`.
- Node ≥ 24.22.1 (`.nvmrc`), Forge runtime `nodejs24.x` (`manifest.yml`).
- Package manager: npm with `package-lock.json` (CI uses `npm ci`).

## Production dependencies

| Package           | Installed | Latest                  | Used for                                                                    |
| ----------------- | --------- | ----------------------- | --------------------------------------------------------------------------- |
| `@forge/api`      | 8.4.0     | 8.5.1                   | `requestJira`, `assumeTrustedRoute` in `src/resolvers/index.ts`             |
| `@forge/bridge`   | 5.5.0     | 7.4.0 (5.17.0 in range) | Custom UI `invoke`, `view.getContext` — lazily via `src/frontend/bridge.ts` |
| `@forge/kvs`      | 2.1.1     | 2.1.3                   | All persistence (`src/storage/*`, rate limits)                              |
| `@forge/resolver` | 2.0.2     | —                       | `new Resolver()`                                                            |
| `zod`             | 4.x       | —                       | Input validation in resolvers & Rovo actions                                |

## Dev / build

React 18.3.1 + react-dom (bundled into Custom UI), Vite 8.3.5 + `@vitejs/plugin-react`,
vitest 5.0.5 (+ vite-node for `demo`/`bench`), eslint 9 flat config +
typescript-eslint 8, prettier 3. No CSS framework. Fonts are bundled locally
(`@fontsource-variable/inter`, `@fontsource/instrument-serif`) and imported from
`styles.css`; never load fonts or images from a CDN (the Forge CSP blocks them).
3D objects are pre-rendered WebP files (`scripts/render-3d/`); three.js is not an
app dependency.

Not present: database/ORM, auth library, UI kit / Atlaskit, Forge CLI
(`@forge/cli` is not a dependency — install globally to deploy), Playwright
(only available in the cloud dev container, used ad-hoc for screenshots).

## Vulnerabilities (`npm audit`, 2026-12-03)

| Package           | Severity                                 | Path                                            | Runtime?                    |
| ----------------- | ---------------------------------------- | ----------------------------------------------- | --------------------------- |
| cross-spawn 7.0.6 | **critical** (Windows command injection) | eslint → cross-spawn                            | dev only                    |
| minimatch / glob  | moderate                                 | `@forge/api` → `@forge/manifest` → glob; eslint | build-time manifest parsing |

**CI impact [INFERENCE, high]:** `ci.yml` runs `npm audit --audit-level=high`
without `--omit=dev`; the critical cross-spawn advisory would fail the next CI
run on `main`. `npm audit fix` is reported available.

## Scripts (`package.json`)

`build`, `typecheck`, `lint`, `format(:check)`, `test`, `demo`
(`scripts/demo-scenarios.ts`), `bench` (`benchmarks/evaluate.ts`),
`validate:registers` / `build:registers` (feature/task registers in
`docs/registers/*.json`), `preview` (build + `vite preview :4173`).
