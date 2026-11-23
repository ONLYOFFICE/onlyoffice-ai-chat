---
paths:
  - ".claude/settings.json"
  - ".claude/settings.local.json"
  - ".claude/scripts/**"
---

# Claude Code settings

- `.claude/settings.json` is shared through git; `.claude/settings.local.json`
  is per developer. Personal preferences — an extra allowed command, a hook
  only you want — go in the local file.
- Never put absolute paths (`/Users/<name>/…`) or commit hashes in a
  permission entry. Use paths relative to the repository root or generic
  globs.
- Hook commands address scripts through `"$CLAUDE_PROJECT_DIR"`, not a
  relative path — a hook runs in whatever directory the session is in.
- Hook scripts are Node with no dependencies beyond the repository's own,
  and must never fail the tool call they follow: on any doubt, exit 0 and
  leave the file alone.
