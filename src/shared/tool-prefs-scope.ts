/**
 * Which disable list a tool-prefs read or write addresses.
 *
 * - `"user"` — the caller's own list, the default: the composer's web-search
 *   toggle and every host that keeps one list per user. Omitting the scope
 *   means this.
 * - `"tenant"` — the list an administrator sets for everyone from the
 *   portal settings. A host that supports it stores it apart from the
 *   per-user lists and folds it into every user's effective list on read;
 *   a host that does not simply ignores the scope and keeps the per-user
 *   behaviour.
 *
 * Only the disabled map has scopes; the always-allow list is personal by
 * definition.
 */
export type ToolPrefsScope = "user" | "tenant";

/** Every {@link ToolPrefsScope}. */
export const TOOL_PREFS_SCOPES: readonly ToolPrefsScope[] = ["user", "tenant"];

/** Type guard for {@link ToolPrefsScope}. */
export function isToolPrefsScope(value: unknown): value is ToolPrefsScope {
  return (
    typeof value === "string" &&
    (TOOL_PREFS_SCOPES as readonly string[]).includes(value)
  );
}
