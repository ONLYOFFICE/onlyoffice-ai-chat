import type { ActionArgs } from "../types";
import { ASK_USER_TOOL, isBuiltinAskUserTool } from "../../../shared/ask-user";
import type { TMCPItem } from "../../../shared/mcp-item";
import { isFallbackProfile } from "./fallback-tools";

/**
 * System-prompt section that makes the model ask through the tool rather
 * than in prose. The tool description alone loses to the chat default
 * ("if the intent is ambiguous, respond conversationally") and to models'
 * habit of listing questions in the reply, so the rule is stated where the
 * model weighs its behaviour, not only where it reads the tool schema.
 * It covers questions the model needs answered before it can act. Small
 * talk and a closing "anything else?" are not blocking questions, so they
 * stay out of the tool.
 *
 * @see appendAskUserSection
 */
export const ASK_USER_PROMPT_SECTION = `## Clarifying questions
You have the ${ASK_USER_TOOL} tool for questions you need answered before you can do what the user asked — for example what kind of document to create, its topic, audience or length, which file to work with, or whether to edit the original or work on a copy.
When the request is ambiguous in a way that changes what you would do, call ${ASK_USER_TOOL} rather than listing those questions in your reply. Put all of them into one call, each with concrete answer options.
Do not ask when the request is already clear enough to act on, when you can decide or look it up yourself, or when the user told you to decide — then just proceed.
If the user closes the questions without answering, do not guess: stop and wait for their next message.`;

/**
 * Providers whose profiles never get the built-in `ask_user_question` tool.
 * They serve small local models, which call the tool where no question is
 * needed (even on a plain "Say hi") and write the call in a format the
 * server does not turn into `tool_calls`, so the raw JSON reaches the chat
 * as the reply's text.
 */
const NO_ASK_USER_PROVIDERS: ReadonlySet<string> = new Set([
  "ollama",
  "lm-studio",
]);

/**
 * Drop the built-in `ask_user_question` tool from a round whose model is
 * not fit to use it:
 *
 * - a profile of a local-model provider (`NO_ASK_USER_PROVIDERS`) never
 *   gets it; an MCP server tool of the same name (it carries a
 *   `serverType`) stays;
 * - a model without native tool calling loses it when it is the round's
 *   only tool. On such a model every tool runs through the text tool
 *   protocol, which is not worth switching a plain chat round onto for
 *   this one tool. When other tools already need the protocol, the
 *   question tool stays with them.
 *
 * @param profile - The round's profile.
 * @param tools - Tools offered to the model this round.
 * @returns `tools` unchanged, the list without the built-in question tool,
 *   or `undefined` when no tool is left.
 */
export function withoutUnfitAskUserTool(
  profile: ActionArgs["profile"],
  tools: TMCPItem[] | undefined
): TMCPItem[] | undefined {
  if (!tools || tools.length === 0) return tools;
  if (NO_ASK_USER_PROVIDERS.has(profile.providerType)) {
    const kept = tools.filter((tool) => !isBuiltinAskUserTool(tool));
    if (kept.length === tools.length) return tools;
    return kept.length > 0 ? kept : undefined;
  }
  if (!isFallbackProfile(profile)) return tools;
  return tools.every(isBuiltinAskUserTool) ? undefined : tools;
}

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
  if (!tools?.some(isBuiltinAskUserTool)) return basePrompt;
  return `${basePrompt}\n\n${ASK_USER_PROMPT_SECTION}`;
}
