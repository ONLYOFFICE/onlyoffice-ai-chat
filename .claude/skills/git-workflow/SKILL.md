---
name: git-workflow
description: This repository's git etiquette — commit subject style, branch naming, how version markers and external bug numbers appear in subjects, and the self-hosted Gitea merge-request flow. Load before writing a commit message or creating a branch.
---

# Git workflow

Remote is **self-hosted Gitea**, not GitHub:
`https://git.onlyoffice.com/ONLYOFFICE/onlyoffice-ai-chat.git`. The `gh`
CLI does not apply here. `master` is the published branch, but work does
not land on it directly — see Branches.

## Commit subjects

Use a **conventional prefix**, lowercase after the colon, then a plain
imperative summary. No trailing period.

```
feat: let sendCustom target a chosen profile instead of only the default
fix: don't let a failed thread rename abort the reply
chore: release 0.5.50
```

The prefixes in use, most common first:

| Prefix | For |
| --- | --- |
| `fix:` | bug fix — this is the bugfix prefix; never `bug:` or `[bug]` |
| `feat:` | new capability or public surface |
| `chore:` | releases, dependency and tooling upkeep |
| `docs:` | documentation only |
| `refactor:` | restructuring with no behaviour change |
| `test:` | tests only |
| `revert:` | reverting an earlier commit |
| `style:` | formatting-only, no behaviour change |

`perf:` and `build:` are valid but rare.

Scopes are optional, named after the UI area or subsystem: `composer` by
far the most, then `messages`, `engine`, `chat`, `core`, a provider
(`openai`, `anthropic`), `tools`. Use one when the change sits in a single
such area; the bare prefix otherwise.

**A caveat when you read `git log`:** some subjects carry no prefix — bare
capitalized imperatives ("Send plain-string content for text-only OpenAI
messages") and bare `Fix Bug NNNNN`. That is drift, not a second
convention — add the prefix to new work, and leave the old subjects alone.

Keep the subject short enough to read in a one-line log, and never end it
with a period.

## Version markers and bug numbers

- When a commit also bumps the version, the version goes in parentheses
  at the end of the subject, after the prefixed summary:
  `feat: drop the system-tools catalog cache - always enumerate live (0.5.47)`.
  Never write a subject *about* the bump ("Bump version to X") — the
  version is a marker on a real change. (The older examples of this form
  in the log predate the prefix, per the caveat above.)
- Fixes tracked in the external bug tracker cite the number the same way:
  `fix: serialize non-string tool results before resuming the chat (Bug 82862)`.
  Use the `(Bug NNNNN)` form when you have a number; omit it otherwise.

## Bodies

Most non-trivial commits carry a body. Use it for *why*, the same
standard as this codebase's inline comments — the constraint that forced
the change, the failure it prevents. Don't restate the diff.

Never add a `Co-Authored-By` trailer.

## Branches

Topic branches:

```
feature/model-sort           feature/web-search-reset-button
bugfix/ai-plugin             bugfix/bug-85623
fix/agent-tools-and-cache    (less common than bugfix/)
```

Prefer `feature/<kebab-topic>` and `bugfix/<kebab-topic>`.

Work does not target `master` directly. It goes into the open **release
branch** — `hotfix/v<version>` (e.g. `hotfix/v10.0.5`) — and a large
feature may first collect smaller branches in an integration branch
(`feature/new-ai-concept`, `feature/advanced-tools`). Branch off whichever
of those the work belongs to; check `git branch -r` for the current
release branch, and ask when it is not obvious.

## Merging

Work lands through Gitea pull requests. The generated merge commit looks
like:

```
Merge pull request 'bugfix/ai-plugin' (#48) from bugfix/ai-plugin into hotfix/v10.0.5
```

`#N` is the PR number. Long-running branches are periodically caught up
with `Merge branch '<release branch>' into <branch>` rather than rebased,
so the history is intentionally non-linear — don't rewrite it.

## Before committing

There is no pre-commit hook, and CI only tags and publishes releases (see
the `release` skill) — no tests or lint run automatically:

```
npm run typecheck && npm run lint && npm run test:run
```

Commit or push only when asked.
