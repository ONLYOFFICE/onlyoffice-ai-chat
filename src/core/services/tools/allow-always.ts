/**
 * Group key of the tools the host application contributes to a round
 * (`actionArgs.tools` — "client" / "host" tools such as a weather lookup
 * wired up by the embedding page). They reach the engine without a
 * {@link TMCPItem.serverType}, unlike MCP-server tools whose adapter stamps
 * one, yet the settings routes address them by this fixed name
 * (`serverType: "host"`), so every token derivation has to agree on it.
 */
export const HOST_SERVER_TYPE = "host";

/**
 * The key one tool is pinned under in the persisted "always-allow" list.
 *
 * The list holds `${serverType}_${toolName}` tokens (server names cannot
 * contain `_`, see `validateServerName`), so a permission granted to a
 * tool of one server never reaches a same-named tool of another (DocSpace
 * bug 83161). Every path that touches the list — the settings routes, the
 * approval dialog's "Always allow" and the live round's auto-allow check —
 * must derive the token the same way, or a decision saved by one is
 * invisible to the others (DocSpace bug 84009).
 *
 * A tool with no known group is a host tool and takes
 * {@link HOST_SERVER_TYPE}: the dialog and the live round see such a tool
 * without a `serverType`, while `set-allow-always` / `is-allow-always` are
 * called with `"host"` — composing the bare name on one side and
 * `host_<tool>` on the other left a pin saved by the settings route unseen
 * by the round (DocSpace bug 84292) and a pin saved by the dialog unseen by
 * the settings route (DocSpace bug 84293).
 *
 * A name that already carries its group prefix (host-tool groups qualify
 * names by default, `group.id_tool`) is the token as it stands.
 */
export function allowAlwaysToken(
  serverType: string | undefined,
  toolName: string
): string {
  const type = serverType || HOST_SERVER_TYPE;
  if (toolName.startsWith(`${type}_`)) return toolName;
  return `${type}_${toolName}`;
}

/**
 * Whether `list` pins the tool. Besides the canonical token this accepts
 * the bare tool name for a host tool: lists written before host tools got
 * their `host_` prefix hold the bare name, and a user's earlier "Always
 * allow" must keep working after the upgrade.
 */
export function isAllowAlwaysListed(
  list: readonly string[],
  serverType: string | undefined,
  toolName: string
): boolean {
  if (list.includes(allowAlwaysToken(serverType, toolName))) return true;
  return (serverType || HOST_SERVER_TYPE) === HOST_SERVER_TYPE
    ? list.includes(toolName)
    : false;
}

/**
 * `list` without every entry that pins the tool — the canonical token and,
 * for a host tool, the legacy bare name (see {@link isAllowAlwaysListed}).
 */
export function withoutAllowAlways(
  list: readonly string[],
  serverType: string | undefined,
  toolName: string
): string[] {
  const token = allowAlwaysToken(serverType, toolName);
  const legacy =
    (serverType || HOST_SERVER_TYPE) === HOST_SERVER_TYPE ? toolName : null;
  return list.filter((t) => t !== token && t !== legacy);
}
