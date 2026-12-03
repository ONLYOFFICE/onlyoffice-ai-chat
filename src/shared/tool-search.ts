import type { TMCPItem } from "./mcp-item";

/**
 * Tool name of the stored part that stands for a search the provider ran
 * for deferred tools. The part is a `tool-call` so it travels through
 * storage and the UI like any other call, but nothing ever runs it here:
 * the provider's own tool search finds the tools and loads them.
 */
export const SEARCH_TOOLS_TOOL = "search_tools";

/** What a provider needs back to replay a search it ran. */
export type ToolSearchData = {
  /** Provider type whose API ran the search; no other can replay it. */
  provider: string;
  /** The provider's id of the search item, where it has one of its own. */
  id?: string;
  /** The provider's id of the search's output item. */
  outputId?: string;
  /** The provider's name of the search tool that ran. */
  tool?: string;
  /** The provider's own result block, sent back as it came. */
  raw?: unknown;
  /**
   * The provider's reasoning items that led to the search, sent back in
   * front of it as they came: a program later in the reply may be tied
   * to them.
   */
  reasoning?: unknown[];
};

const readArtifact = (part: unknown): Record<string, unknown> | undefined => {
  const artifact = (part as { artifact?: unknown } | null)?.artifact;
  return artifact && typeof artifact === "object"
    ? (artifact as Record<string, unknown>)
    : undefined;
};

/**
 * The provider data of a search part.
 *
 * @param part - A content part of an assistant message.
 * @returns The data, or `undefined` for any other part. A source's own
 *   tool that happens to be named {@link SEARCH_TOOLS_TOOL} carries none
 *   and stays an ordinary call.
 */
export function readToolSearchData(part: unknown): ToolSearchData | undefined {
  const call = part as { type?: unknown; toolName?: unknown } | null;
  if (call?.type !== "tool-call" || call.toolName !== SEARCH_TOOLS_TOOL) {
    return undefined;
  }
  const data = readArtifact(part)?.toolSearch as ToolSearchData | undefined;
  return data && typeof data === "object" && typeof data.provider === "string"
    ? data
    : undefined;
}

/**
 * Put search data on a part's `artifact`, next to whatever it holds.
 *
 * @param artifact - The part's current `artifact`.
 * @param data - The fields to set; the ones already stored stay.
 * @returns The new `artifact`.
 */
export function withToolSearchData(
  artifact: unknown,
  data: ToolSearchData
): Record<string, unknown> {
  const current = (
    artifact && typeof artifact === "object" ? artifact : {}
  ) as { toolSearch?: ToolSearchData };
  return { ...current, toolSearch: { ...current.toolSearch, ...data } };
}

/**
 * What the model looked for, as one line: the query or pattern it wrote
 * (Anthropic), or the paths it asked to load (OpenAI).
 *
 * @param args - The arguments of a search part.
 * @returns The text, or `undefined` while the arguments hold none.
 */
export function readToolSearchQuery(args: unknown): string | undefined {
  const input = (args ?? {}) as Record<string, unknown>;
  for (const key of ["query", "pattern"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const paths = Array.isArray(input.paths)
    ? input.paths.filter((path): path is string => typeof path === "string")
    : [];
  return paths.length > 0 ? paths.join(", ") : undefined;
}

/**
 * The result a search part is stored with: the names of the tools found,
 * which is what the row shows and what {@link readFoundToolNames} reads.
 *
 * @param names - The tools the provider loaded.
 * @returns The JSON text of the result.
 */
export const toToolSearchResult = (names: string[]): string =>
  JSON.stringify({ tools: names.map((name) => ({ name })) });

/**
 * Tools a request must carry before any of them is deferred. Below it the
 * schemas cost less than the extra search round would.
 *
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool#when-to-use-tool-search
 */
export const TOOL_SEARCH_THRESHOLD = 10;

/**
 * Whether the tool is held back from the model until a search finds it.
 *
 * @param tool - A tool of the request.
 * @returns `true` for a tool marked by {@link deferTools}.
 */
export const isDeferredTool = (tool: TMCPItem): boolean =>
  tool.deferLoading === true;

/**
 * Whether a tool may be deferred at all. A source that set
 * {@link TMCPItem.deferLoading} itself has the last word. Otherwise only
 * the tools of MCP servers are, told apart by what the sources stamp on
 * a tool: an MCP one carries its server's `serverType` and never states
 * `requireApproval`, a host one always states it, and the built-in
 * groups are passed in `keep`. A tool with no `serverType` at all (the
 * built-in `ask_user_question`, a tool from a client older than the
 * field) belongs to no server and stays loaded.
 */
const isDeferrable = (tool: TMCPItem, keep: ReadonlySet<string>): boolean => {
  if (tool.deferLoading !== undefined) return tool.deferLoading;
  if (tool.serverType === undefined || keep.has(tool.serverType)) return false;
  return tool.requireApproval === undefined;
};

/**
 * Mark the tools a request holds back until the provider's tool search
 * finds them. Nothing is deferred below {@link TOOL_SEARCH_THRESHOLD}
 * tools, or when no tool qualifies. Non-mutating: the tool list is shared
 * and cached.
 *
 * @param tools - The tools of one request.
 * @param keep - Server types whose tools always stay loaded (the
 *   built-in groups).
 * @returns The same list, in the same order, with `deferLoading` settled
 *   on every tool: `true` on the deferred ones, absent on the rest.
 */
export function deferTools(
  tools: TMCPItem[],
  keep: ReadonlySet<string> = new Set()
): TMCPItem[] {
  const defer =
    tools.length >= TOOL_SEARCH_THRESHOLD &&
    tools.some((tool) => isDeferrable(tool, keep));
  return tools.map((tool) => {
    const deferred = defer && isDeferrable(tool, keep);
    if (deferred === (tool.deferLoading === true)) {
      return tool.deferLoading === false ? withoutDeferLoading(tool) : tool;
    }
    return deferred
      ? { ...tool, deferLoading: true }
      : withoutDeferLoading(tool);
  });
}

function withoutDeferLoading(tool: TMCPItem): TMCPItem {
  const { deferLoading, ...rest } = tool;
  void deferLoading;
  return rest;
}

/**
 * The tool names a stored {@link SEARCH_TOOLS_TOOL} result found.
 *
 * @param result - The result as stored on the tool call.
 * @returns The names in the stored order; empty for anything unreadable.
 */
export function readFoundToolNames(result: unknown): string[] {
  let parsed: unknown = result;
  if (typeof result === "string") {
    try {
      parsed = JSON.parse(result);
    } catch {
      return [];
    }
  }
  const list = (parsed as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => (entry as { name?: unknown } | null)?.name)
    .filter((name): name is string => typeof name === "string");
}
