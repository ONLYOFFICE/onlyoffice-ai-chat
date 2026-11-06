import type { ToolCallMessagePartComponent } from "@assistant-ui/react";

/**
 * Renderer for an `ask_user_question` tool call in the thread: nothing. The
 * questions are asked and answered in {@link AskUserQuestionPanel}, shown in
 * place of the composer, so the thread carries no copy of them. Registered
 * by name so the call does not fall through to the generic tool renderer.
 *
 * @see ASK_USER_TOOL
 */
const AskUserQuestionCall: ToolCallMessagePartComponent = () => null;

export { AskUserQuestionCall };
export { AskUserQuestionPanel, useIsAskingUser } from "./AskUserQuestionPanel";
