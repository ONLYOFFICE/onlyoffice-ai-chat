---
name: release
description: Cut a version of this library — version bump, CHANGELOG entry in the established house format, verification, and building a prerelease tarball for a consuming app. Load when asked to release, bump the version, write a CHANGELOG entry, or pack a build for handoff.
---

# Releasing

## CHANGELOG format

`CHANGELOG.md` is newest-first with no dates and no links:

```markdown
## 1.0.3

### Added

- What a host or user can now do, and the option or prop that does it.

### Changed

- **A change a host has to act on, stated in bold first.** Then the reason.

### Fixed

- What was broken and what it does now.
```

Sections, in this order: `### Added`, `### Changed`, `### Fixed`, plus
`### Removed` when something leaves the public surface. Don't invent new
headings. The `## 1.0.0` entry, grouped by area (`### Providers`,
`### Chat`, …), is a one-off summary of the first stable release — not a
pattern for later versions.

House style for entries:

- **Written in English, always** — regardless of the language of the
  conversation that produced the change.
- One bullet per change that explains the *why*, not just the *what*:
  "Links in a reply take the theme's link colour
  (`--chat-message-link-color`). They used `--chat-link-color`, which no
  theme declares, and so took the text colour."
- Anything a host must act on — a renamed translation key or export, a
  peer dependency that needs a newer major, removed UI — opens with a
  **bold** sentence so it stands out in the list.
- Name the API involved (`WidgetConfig.…`, an `AIEngineDeps` option, a
  translation key) in backticks, so a host can search for it.
- A tiny fenced snippet only when it clarifies a data shape:
  ```ts
  // supported_parameters: ["temperature", "tools"] → Chat | Tools
  ```
- No "bump version", no restating the diff, no commit hashes.

## Version bump

Edit `version` in `package.json` and keep **`package-lock.json` in sync**
(both its top-level `version` and `packages[""].version`).

Two shapes are valid — pick by whether the bump stands alone:

- A dedicated release commit touching only `CHANGELOG.md` and
  `package.json`: `chore: release 0.5.50`
- The bump folded into the change itself, with the version in parentheses
  at the end of the prefixed subject:
  `feat: drop the system-tools catalog cache - always enumerate live (0.5.47)`

Never write a commit whose subject is *about* the bump ("Bump version to
X") — the version is a marker on a real change, not a change itself. See
the `git-workflow` skill for the prefix set.

Don't create a git tag by hand: `create-tag.yml` tags `v<version>` itself
when the change reaches `master` (see Publishing).

## Verify before cutting

```
npm run typecheck && npm run lint && npm run test:run && npm run build
```

`prebuild` regenerates the i18n, theme, and icon types, so a dirty
working tree after `npm run build` means a generated file was stale and
is now correct — commit it.

## Prerelease tarball for a consuming app

To hand a build to another app without leaving a version bump in git
history:

```
npm run pack:pre -- --preid <label> <n>     # <current>-<label>.<n>
npm run pack:docs      -- <n>               # preid "docs"
npm run pack:docspace  -- <n>               # preid "docspace"
```

`scripts/pack-pre.mjs` builds, sets a temporary prerelease version, runs
`npm pack`, then **restores the exact pre-bump bytes** of `package.json`
and `package-lock.json` — not via `git checkout`, so unrelated
uncommitted edits to those files survive.

Delete the superseded `*.tgz` from the repo root when a new one replaces
it; they are not gitignored.

## Publishing

`files` limits the package to `dist`, `README.md`, `LICENSE`,
`CHANGELOG.md`.

Publishing is automatic, through the GitHub workflows:

1. A push to `master` that changes anything besides Markdown, `LICENSE`,
   `.gitignore` or `.github/` runs `create-tag.yml`, which tags
   `v<version>` with the version of the **first** `## x.y.z` heading in
   `CHANGELOG.md`.
2. The tag runs `release.yml`: `npm ci`, `npm run build`,
   `npm publish --provenance --access public`, and a GitHub release whose
   body is that CHANGELOG section.

Consequences:

- Merging a new version at the top of `CHANGELOG.md` into `master` **is**
  the release — run the checks above before the merge, since neither
  workflow runs tests or lint.
- A code change merged while the top version is already tagged fails the
  tag job, and nothing is published.
- `npm ci` fails the release when `package-lock.json` is out of step with
  `package.json`.

Never run `npm publish` by hand unless explicitly asked.
