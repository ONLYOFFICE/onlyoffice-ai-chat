---
paths:
  - "src/**"
  - "eslint.config.mjs"
  - ".prettierrc.json"
  - ".prettierignore"
---

# What actually checks the source

Nothing runs on commit or push, and CI never runs tests or lint (the release
workflow only builds and publishes — see `packaging.md`). Every check below
runs only when someone runs it, so run them before calling a change done:

```
npm run typecheck && npm run lint && npm run test:run
```

## Tests that guard more than behaviour

`src/tests/translations-parity.test.ts` is the only mechanical check on the
translation files. It fails when:

- a locale file has a key `en.json` lacks, or lacks one it has;
- a locale file declares the same key twice — `JSON.parse` keeps the last one
  silently, so two branches that each add a key merge cleanly without it;
- a value is not a non-empty string;
- `TranslationKey` in the generated types no longer matches `en.json`, i.e.
  `npm run generate:i18n` was not run.

The duplicate check scans line by line, so keep the locale files flat with
one key per line.

`src/tests/icon-assets-parity.test.ts` is the only check on the raster icon
sets. The default `iconFormat: "svg"` hides a missing PNG, so it surfaces only
when a host switches to `"png"`. It fails when:

- a root `src/assets/*.svg` has no PNG in `light/` or `dark/`;
- a PNG lacks one of its density variants (`@1.25x` … `@2x`);
- `light/` and `dark/` (or `providers/light/` and `providers/dark/`) do not
  hold the same file names.

## Lint: warnings do not fail

`no-console` and `@typescript-eslint/no-explicit-any` — the `CLAUDE.md` rules
on `logger` and `any` — are configured as **warnings**, and `npm run lint` has
no `--max-warnings`, so it exits 0 with them. The baseline is clean: any
warning in the output is one the change introduced. Read the output, not the
exit code.

## Prettier: the tree is not clean

`npm run format:check` currently fails on many files under `src/`, so
it is not a gate. Don't run `npm run format` as part of an unrelated change — it
buries the real diff. The PostToolUse hook in `.claude/settings.json`
formats a file Claude edits only when its committed version is already
Prettier-clean, for the same reason.
