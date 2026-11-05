import {
  ASK_USER_PROMPT_SECTION,
  isAskUserTool,
} from "../../../shared/ask-user";
import type { TMCPItem } from "../../../shared/mcp-item";

/**
 * Append the clarifying-questions rule to a system prompt when the round
 * offers the `ask_user_question` tool. Keyed on the tool's presence, so a
 * caller that does not send the tool (a headless consumer, a widget with
 * `disableAskUserTool`) gets the prompt unchanged and is never told to call
 * a tool it does not have.
 *
 * Applied after the host override, like the server notes: a `replace`
 * prompt drops our default text, but the rule still travels with the tool.
 *
 * @param basePrompt - The prompt built so far (default + host override).
 * @param tools - Tools offered to the model this round.
 * @returns `basePrompt` unchanged when the tool is not offered.
 * @see ASK_USER_PROMPT_SECTION
 */
export function appendAskUserSection(
  basePrompt: string,
  tools: TMCPItem[] | undefined
): string {
  if (!tools?.some((tool) => isAskUserTool(tool.name))) return basePrompt;
  return `${basePrompt}\n\n${ASK_USER_PROMPT_SECTION}`;
}
