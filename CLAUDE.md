# CLAUDE.md

## Project

**@onlyoffice/ai-chat** — headless AI chat widget library with built-in AI providers, MCP tool support, and pluggable adapters.

## Layout conventions

- `src/core/` — pure business logic: no React, no browser-only APIs.
- `src/core/services/` — engine classes (orchestration layer), named `*Engine`.
- `src/shared/` — type-only primitives: no dependencies on `core/`, `ui/`, or any framework.

## Architecture

- **Adapter pattern**: `StorageAdapter`, `SettingsAdapter`, `PlatformAdapter` are injected via React context — never import an implementation directly.
- **Services layer (engines)**: zero UI dependencies.
- **Capabilities bitmask**: `CapabilitiesUI` filters profiles per `ActionType`.
- **Zustand stores**: global holders are set synchronously during render, *not* in `useEffect`.

## Packaging contract

- New runtime imports go in `peerDependencies`, **not** `dependencies` — never `npm i --save` a runtime package. Details, the CSS scoping rule, and why a merge into `master` publishes to npm: `.claude/rules/packaging.md`.
- The widget must never emit global CSS.

## Rules and checks

`.claude/rules/` holds path-scoped rules that load when matching files are touched: `packaging.md`, `generated-artifacts.md` (which committed files must be regenerated, and how), `source-checks.md` (what the tests and lint actually enforce), `claude-settings.md`.

Nothing runs on commit, and CI runs no tests. Before calling a change done:

```
npm run typecheck && npm run lint && npm run test:run
```

## Code Style

- Use `src/shared/logger.ts` instead of `console.*`.
- No `any` — use `unknown` with type assertions (`as unknown as T`) when needed.
- For intentionally consumed values, use `void expr` rather than an unused variable.
