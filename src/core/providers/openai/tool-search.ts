/** Provider type stamped on the searches the Responses API ran. */
export const OPENAI_TOOL_SEARCH_PROVIDER = "openai";

/**
 * Whether an OpenAI model takes the Responses API `tool_search` tool:
 * gpt-5.4 and newer, and the gpt-6 family.
 *
 * @param model - The model id of the profile.
 * @returns Whether deferred tools can be sent to the model.
 * @see https://developers.openai.com/api/docs/guides/tools-tool-search
 */
export function openAISupportsToolSearch(model: string): boolean {
  if (/gpt-6(?:[.-]|$)/i.test(model)) return true;
  const match = /gpt-5\.(\d+)/i.exec(model);
  return match !== null && Number(match[1]) >= 4;
}
