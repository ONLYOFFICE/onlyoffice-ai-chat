import { parseClaudeModel } from "./reasoning";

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
