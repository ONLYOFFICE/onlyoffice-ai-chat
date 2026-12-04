---
paths:
  - "package.json"
  - "package-lock.json"
  - "vite.config.ts"
  - "tsconfig*.json"
  - "scripts/**"
  - "src/**/*.css"
  - "CHANGELOG.md"
  - ".github/workflows/**"
---

# Packaging: what a consumer actually gets

## Dependencies

- New runtime imports go in `peerDependencies`, **not** `dependencies` — only
  `lodash.clonedeep` is a real dependency. Vite externalizes both, so a
  misplaced `npm i --save` builds fine and silently forces the package on
  every consumer.
- Provider SDKs and any optional UI dependency also need an entry in
  `peerDependenciesMeta` marking them `optional: true`.

## CSS

The widget must never emit global CSS. Everything under Tailwind's
`@layer base` is rewritten to scope under `:where(.aui-root)` by
`scripts/scope-preflight.mjs` after `vite build` — don't add selectors that
assume they own the host page, and check `dist/styles/index.css` after a
change to the base layer.

Nothing else is rewritten. Rules outside `@layer base` — in `index.css` or
a component's own `.css` (`Toast.css`, `Thread.css`, …) — ship exactly as
written, so every selector there must start from a widget-owned class
(`.aui-root`, `.aui-toast-viewport`, …), never a bare element or attribute
selector such as `[data-slot="toast"]`. A part that portals outside
`.aui-root` needs its own class to anchor on. `@keyframes` names are
page-global too — prefix them `aui-`.

## Exports

A change to the exported surface has to land in several places at once — see
the `public-api-change` skill.

## Merging to master publishes

The workflows in `.github/workflows/` run on the GitHub repository:

1. `create-tag.yml` — on a push to `master` that touches anything besides
   Markdown, `LICENSE`, `.gitignore` or `.github/` (so `.claude/settings.json`
   or a hook script counts), it tags `v<version>`,
   taking the version from the **first** `## x.y.z` heading of
   `CHANGELOG.md`.
2. `release.yml` — on that tag, `npm ci`, `npm run build`,
   `npm publish --provenance`, and a GitHub release whose body is that
   CHANGELOG section.

So a merge into `master` with a new version at the top of `CHANGELOG.md`
**publishes it to npm**, and one whose top version is already tagged fails
the tag job. Neither workflow runs tests or lint. The release flow is in the
`release` skill.

## Handing a build to a consuming app

To ship a build without a version bump in git history:
`npm run pack:pre -- --preid <label> <n>` (or `pack:docs` / `pack:docspace`).
