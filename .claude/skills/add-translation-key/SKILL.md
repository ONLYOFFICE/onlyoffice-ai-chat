---
name: add-translation-key
description: Add, rename, or remove a UI translation key. Every locale file must stay in lockstep and the TranslationKey type is generated from en.json — only a test you have to run checks either. Load whenever a user-visible string changes.
---

# Translation keys

## The invariant

Every locale file in `src/translations/` must hold **exactly the same keys**.
`src/tests/translations-parity.test.ts` checks it — and only when someone
runs `npm run test:run`; no hook or CI job does (see
`.claude/rules/source-checks.md` for what it catches).

`en.json` is the source of truth: `TranslationKey` and `Translations` in
`src/ui/providers/LocalesProvider/generated-types.ts` are generated from
it. `fallbackLng: "en"` means a key missing from a translation silently
renders the English text — so drift is invisible at runtime and only
shows up as an untranslated UI.

## Adding a key

1. Add it to `src/translations/en.json`.
2. Add it to **every other locale file**. Translate where you can; if
   you can't, use the English string as a placeholder rather than
   omitting the key — an omission is what causes drift.
3. Regenerate the type:
   ```
   npm run generate:i18n
   ```
   This rewrites `generated-types.ts` from `en.json`. Never hand-edit
   that file — it carries an `AUTO-GENERATED` header and `prebuild`
   regenerates it on every build.
4. Use it in the UI:
   ```ts
   const { t } = useI18n();   // ui/providers/LocalesProvider
   …
   {t("YourKey")}
   ```

## Renaming or removing

Do it across every locale file in the same change, regenerate, then
`npm run typecheck` — the generated union turns every stale `t("OldKey")`
call site into a compile error.

## Checking parity

Before committing any translation change:

```
npx vitest run src/tests/translations-parity.test.ts
```

It fails on a missing or extra key in any locale, a key declared twice in
one file (which `JSON.parse` would silently collapse — the usual result of
two branches adding the same key), an empty value, and a `TranslationKey`
union that was not regenerated after `en.json` changed.

## Notes

- **JSON values are never nested** — the file is one flat object of
  string values, so there is no `keySeparator` traversal to worry about.
- Most keys are PascalCase (`AIModels`, `MCPServers`, `WebSearch`). The
  one exception is the error family keyed by a code: a dotted prefix with
  a snake_case tail — `ChatInterrupted.auth`,
  `ChatInterrupted.rate_limit`, `ChatInterrupted.model_not_found`, … These
  are flat string keys that merely *contain* a dot — follow that pattern
  for a new family of messages keyed by a code, PascalCase for everything
  else.
- Hosts can override any subset of strings at runtime and register whole
  new locales; that surface is documented in
  `docs/ui/providers/locales.md` and is separate from adding a key here.
