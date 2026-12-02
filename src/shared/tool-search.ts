import type { TMCPItem } from "./mcp-item";

/** Stable serverType of the built-in tool search group (`toolPrefs` key). */
export const TOOL_SEARCH_TYPE = "tool-search";

/** The one tool the group offers: find deferred tools by a query. */
export const SEARCH_TOOLS_TOOL = "search_tools";

/**
 * Tools a request must carry before any of them is deferred. Below it the
 * schemas cost less than the extra search round would.
 *
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool#when-to-use-tool-search
 */
export const TOOL_SEARCH_THRESHOLD = 10;

/** Tools one search returns when the model names no limit. */
export const TOOL_SEARCH_DEFAULT_LIMIT = 5;

/** The most tools one search may return, whatever the model asks for. */
export const TOOL_SEARCH_MAX_LIMIT = 20;

const NAME_WEIGHT = 4;
const DESCRIPTION_WEIGHT = 2;
const ARGUMENT_WEIGHT = 1;

/** Lowercase words of a text; `get_userData` reads as `get`, `user`, `data`. */
const tokenize = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1);

/** Argument names and their descriptions, all the way down a schema. */
function argumentText(schema: unknown, out: string[] = []): string[] {
  if (!schema || typeof schema !== "object") return out;
  if (Array.isArray(schema)) {
    for (const sub of schema) argumentText(sub, out);
    return out;
  }
  const node = schema as Record<string, unknown>;
  if (typeof node.description === "string") out.push(node.description);
  const properties = node.properties;
  if (properties && typeof properties === "object") {
    for (const [name, sub] of Object.entries(properties)) {
      out.push(name);
      argumentText(sub, out);
    }
  }
  argumentText(node.items, out);
  argumentText(node.anyOf, out);
  return out;
}

/** How many of `words` a query token matches: a whole word, or its start. */
const matches = (token: string, words: string[]): number =>
  words.reduce(
    (sum, word) =>
      sum + (word === token ? 1 : word.startsWith(token) ? 0.5 : 0),
    0
  );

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
 * Mark the tools a request holds back until {@link SEARCH_TOOLS_TOOL}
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
 * The definition of {@link SEARCH_TOOLS_TOOL} for a request with deferred
 * tools. Its description names the groups the deferred tools belong to:
 * the model sees no other trace of them, and a search it has no reason to
 * run never happens.
 *
 * @param tools - The tools of one request, already through {@link deferTools}.
 * @returns The tool, or `undefined` when nothing is deferred.
 */
export function getToolSearchTool(tools: TMCPItem[]): TMCPItem | undefined {
  const groups = new Map<string, number>();
  for (const tool of tools) {
    if (!isDeferredTool(tool)) continue;
    const group = tool.serverType ?? "other";
    groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  if (groups.size === 0) return undefined;
  // Sorted: the description is part of the cached prefix, and the sources
  // answer in whatever order they like.
  const listing = [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([group, count]) => `${group} (${count})`)
    .join(", ");
  return {
    name: SEARCH_TOOLS_TOOL,
    serverType: TOOL_SEARCH_TYPE,
    requireApproval: false,
    description: `Find more tools. Only part of the available tools is loaded; the rest are found here by keywords and can be called right after. Search before telling the user that something cannot be done. Tool groups not loaded yet, with the number of tools in each: ${listing}.`,
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Keywords describing the tool needed: the action, the object, or a group name.",
        },
        limit: {
          type: "integer",
          description: `How many tools to return, ${TOOL_SEARCH_DEFAULT_LIMIT} by default, ${TOOL_SEARCH_MAX_LIMIT} at most.`,
        },
      },
      required: ["query"],
    },
  };
}

/**
 * Rank the deferred tools of a request against a query. A query word
 * scores on the tool's name, its group, its description and its argument
 * names and descriptions, the name counting most.
 *
 * @param tools - The tools of one request; only the deferred ones are searched.
 * @param query - The model's keywords.
 * @param limit - How many tools to return.
 * @returns The best matches, best first; empty when nothing matched.
 */
export function searchTools(
  tools: TMCPItem[],
  query: string,
  limit: number = TOOL_SEARCH_DEFAULT_LIMIT
): TMCPItem[] {
  const tokens = [...new Set(tokenize(query))];
  if (tokens.length === 0) return [];
  const capped = Math.min(
    Math.max(1, Math.floor(limit) || TOOL_SEARCH_DEFAULT_LIMIT),
    TOOL_SEARCH_MAX_LIMIT
  );

  const scored: { tool: TMCPItem; score: number }[] = [];
  for (const tool of tools) {
    if (!isDeferredTool(tool)) continue;
    const name = tokenize(`${tool.name} ${tool.serverType ?? ""}`);
    const description = tokenize(tool.description ?? "");
    const args = tokenize(argumentText(tool.inputSchema).join(" "));
    let score = 0;
    for (const token of tokens) {
      score +=
        NAME_WEIGHT * matches(token, name) +
        DESCRIPTION_WEIGHT * Math.min(matches(token, description), 2) +
        ARGUMENT_WEIGHT * Math.min(matches(token, args), 2);
    }
    if (score > 0) scored.push({ tool, score });
  }

  return scored
    .sort((a, b) =>
      b.score !== a.score
        ? b.score - a.score
        : a.tool.name < b.tool.name
          ? -1
          : 1
    )
    .slice(0, capped)
    .map(({ tool }) => tool);
}

/**
 * Execute {@link SEARCH_TOOLS_TOOL}. The result is a JSON string listing
 * the found tools by name and description: the provider layer turns the
 * names into whatever loads a tool on its API, and a provider with no
 * such thing still hands the model a readable answer.
 *
 * @param tools - The tools of the round.
 * @param args - The model's arguments.
 * @returns The stored tool result.
 */
export function callToolSearchTool(
  tools: TMCPItem[],
  args: Record<string, unknown>
): string {
  const query = typeof args.query === "string" ? args.query : "";
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const found = searchTools(tools, query, limit);
  if (found.length === 0) {
    return JSON.stringify({
      tools: [],
      message: query
        ? "No tool matched. Try other keywords or a group name."
        : "Missing query.",
    });
  }
  return JSON.stringify({
    tools: found.map((tool) => ({
      name: tool.name,
      description: tool.description,
    })),
  });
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
