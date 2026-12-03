---
paths:
  - "src/translations/**"
  - "src/ui/styles/theme-light.css"
  - "src/assets/**"
  - "scripts/generate-*.mjs"
  - "**/generated-types.ts"
  - "package.json"
---

# Checked-in generated artifacts

Some committed files are derived from another file. Regenerate each one **in
the same change** that edits its source, and never hand-edit it — every
`generated-types.ts` carries an `AUTO-GENERATED` header.

| Source you edited | Command | Committed output | What catches a stale copy |
| --- | --- | --- | --- |
| `src/translations/en.json` | `npm run generate:i18n` | `src/ui/providers/LocalesProvider/generated-types.ts` (`TranslationKey`) | `src/tests/translations-parity.test.ts` |
| custom properties in `src/ui/styles/theme-light.css` | `npm run generate:theme` | `src/ui/providers/ThemeProvider/generated-types.ts` (`ThemeTokens`) | nothing |
| a `.png`/`.svg` in `src/assets/` or its `light/`, `dark/`, `formats/` (provider logos in `providers/` need no codegen) | `npm run generate:icons` | `src/ui/providers/ImagesProvider/generated-types.ts` (`IconName`) | nothing |
| `version` or a dependency in `package.json` | `npm install` | `package-lock.json` (top-level `version` and `packages[""]`) | `npm ci` in the release workflow, after the merge |

`prebuild` runs every generator, so a working tree that turns dirty
after `npm run build` means a generated file was stale. Commit the result
rather than reverting it.

The theme union is read from `theme-light.css` alone: a token defined only in
another theme file never reaches `ThemeTokens`. The other theme files
still need a value for every colour token — see the `add-icon-or-theme-token`
skill.
