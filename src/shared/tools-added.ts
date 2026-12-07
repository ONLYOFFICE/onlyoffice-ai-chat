/**
 * Most tools one call may announce. A server that lists more than this
 * after a call has replaced its catalog rather than extended it, and
 * loading it whole would cost what deferring was meant to save: those
 * tools are left to the provider's tool search.
 */
export const TOOLS_ADDED_LIMIT = 20;

/**
 * The tools that are listed now and were not before.
 *
 * @param before - Tool names read before a call ran.
 * @param after - Tool names read once it returned.
 * @returns The new names in the order of `after`; empty when there are
 *   none or more than {@link TOOLS_ADDED_LIMIT}.
 */
export function diffToolNames(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>
): string[] {
  const known = new Set(before);
  const added = [...new Set(after)].filter((name) => !known.has(name));
  return added.length > TOOLS_ADDED_LIMIT ? [] : added;
}

/**
 * The tools a call made available: the ones its server started to list
 * while it ran (an MCP server that sent `notifications/tools/list_changed`).
 * A provider that can load a deferred tool by reference sends them back
 * with the call's result, so the model has them without a search.
 *
 * @param part - A content part of an assistant message.
 * @returns The names stored on the part; empty for any other part.
 */
export function readToolsAdded(part: unknown): string[] {
  const artifact = (part as { artifact?: unknown } | null)?.artifact;
  const names = (artifact as { toolsAdded?: unknown } | null)?.toolsAdded;
  if (!Array.isArray(names)) return [];
  return names
    .filter((name): name is string => typeof name === "string")
    .slice(0, TOOLS_ADDED_LIMIT);
}

/**
 * Put the tools a call made available on its part's `artifact`, next to
 * whatever it holds.
 *
 * @param artifact - The part's current `artifact`.
 * @param names - The tools the call added.
 * @returns The new `artifact`.
 */
export function withToolsAdded(
  artifact: unknown,
  names: ReadonlyArray<string>
): Record<string, unknown> {
  const current = (
    artifact && typeof artifact === "object" ? artifact : {}
  ) as Record<string, unknown>;
  return { ...current, toolsAdded: [...names] };
}
