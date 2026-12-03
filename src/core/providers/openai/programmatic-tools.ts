/** Provider type stamped on the programs the Responses API ran. */
export const OPENAI_PROGRAM_PROVIDER = "openai";

/**
 * Whether an OpenAI model takes the Responses API
 * `programmatic_tool_calling` tool: gpt-5.6 and newer, and the gpt-6
 * family. The guide names no minimum; the changelog introduces the tool
 * with GPT-5.6, and that is the line drawn here.
 *
 * @param model - The model id of the profile.
 * @returns Whether the model can run programs that call tools.
 * @see https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling
 */
export function openAISupportsProgrammaticTools(model: string): boolean {
  if (/gpt-6(?:[.-]|$)/i.test(model)) return true;
  const match = /gpt-5\.(\d+)/i.exec(model);
  return match !== null && Number(match[1]) >= 6;
}
