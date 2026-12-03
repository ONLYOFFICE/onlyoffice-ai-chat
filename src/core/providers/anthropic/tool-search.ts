import { parseClaudeModel } from "./reasoning";

/** Provider type stamped on the searches the Messages API ran. */
export const ANTHROPIC_TOOL_SEARCH_PROVIDER = "anthropic";

/**
 * The tool search the API runs itself. The BM25 variant takes the model's
 * query in plain words; the regex one asks it for a pattern.
 *
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
 */
export const TOOL_SEARCH_TOOL_TYPE = "tool_search_tool_bm25_20251119";

/** The fixed name of {@link TOOL_SEARCH_TOOL_TYPE}. */
export const TOOL_SEARCH_TOOL_NAME = "tool_search_tool_bm25";

/**
 * Whether a `server_tool_use` block is a tool search, whichever variant
 * ran it: a thread may hold searches of a variant sent earlier.
 *
 * @param name - The block's `name`.
 * @returns `true` for either tool search tool.
 */
export const isToolSearchToolName = (name: string): boolean =>
  name.startsWith("tool_search_tool");

/**
 * Whether a Claude model loads a tool on demand (`defer_loading` and
 * `tool_reference` blocks): the 4.5 generation and everything after it.
 * An id that is not a Claude one (a gateway's own alias) reads as
 * unsupported, since the request would be refused outright.
 *
 * @param model - The model id of the profile.
 * @returns Whether deferred tools can be sent to the model.
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool#model-compatibility
 */
export function anthropicSupportsToolSearch(model: string): boolean {
  const parsed = parseClaudeModel(model);
  if (!parsed) return false;
  if (parsed.family === "fable" || parsed.family === "mythos") return true;
  return parsed.version >= 4.5;
}
