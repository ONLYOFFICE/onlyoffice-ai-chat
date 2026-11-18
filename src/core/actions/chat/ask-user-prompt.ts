import { ASK_USER_TOOL, isAskUserTool } from "../../../shared/ask-user";
import type { TMCPItem } from "../../../shared/mcp-item";

/**
 * System-prompt section that makes the model ask through the tool rather
 * than in prose. The tool description alone loses to the chat default
 * ("if the intent is ambiguous, respond conversationally") and to models'
 * habit of listing questions in the reply, so the rule is stated where the
 * model weighs its behaviour, not only where it reads the tool schema.
 *
 * @see appendAskUserSection
 */
export const ASK_USER_PROMPT_SECTION = `## Clarifying questions
You have the ${ASK_USER_TOOL} tool, and it is the only way to ask the user something.
Whenever you need information or a decision from the user before you can do what they asked — for example what kind of document to create, its topic, audience or length, which file to work with, or whether to edit the original or work on a copy — call ${ASK_USER_TOOL} instead of writing the questions in your reply. This applies even when the request is ambiguous; ambiguity is exactly when to use it.
Put all the questions you need into one call, each with concrete answer options. Never list questions for the user in plain text and never end your reply with a question you could ask through the tool.
Do not ask when the request is already clear enough to act on, or when the user told you to decide yourself — then just proceed.`;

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
