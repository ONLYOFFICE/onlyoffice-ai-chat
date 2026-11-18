import type { ThreadMessageLike } from "@assistant-ui/react";
import { isToolCallSettled } from "../../core/services/ai/stream";
import { readToolCall } from "../../core/services/ai/tool-call";
import {
  askUserCallProblem,
  isAskUserTool,
  readAskUserQuestionsFromCall,
} from "../../shared/ask-user";
import type { MessageStoreState } from "./create-message-store";
import type {
  PendingQuestion,
  ServersStoreState,
} from "./create-servers-store";

/** The parts of the message store {@link selectPendingQuestion} reads. */
type MessageView = Pick<
  MessageStoreState,
  "_currentThreadId" | "isStreamRunning" | "isRequestRunning"
> & {
  /** The open thread's newest message. */
  lastMessage: ThreadMessageLike | undefined;
};

/**
 * Read an `ask_user_question` call that waits for an answer off the open
 * thread's newest message. The engine only accepts an answer for the
 * thread's newest message, and only for the first call of it without a
 * result, so a call anywhere else no longer waits for the user.
 */
function readFromLastMessage(
  threadId: string,
  message: ThreadMessageLike | undefined
): PendingQuestion | undefined {
  if (!message || message.role !== "assistant" || !message.id) return;
  if (!Array.isArray(message.content)) return;
  const idx = message.content.findIndex(
    (part) =>
      (part as { type?: string } | null)?.type === "tool-call" &&
      !isToolCallSettled(part)
  );
  if (idx < 0) return;
  const call = readToolCall(message, idx);
  if (!call || !isAskUserTool(call.toolName)) return;
  const questions = readAskUserQuestionsFromCall(call.args, call.argsText);
  // A call that cannot be shown and is restored from storage stays
  // unanswered. The user's next message drops it from the history the
  // engine sends.
  if (askUserCallProblem(questions) || !questions) return;
  return {
    threadId,
    message,
    idx,
    messageId: message.id,
    toolCallId: call.toolCallId ?? `${message.id}:${idx}`,
    questions,
  };
}

/**
 * The `ask_user_question` call the open thread waits on, if any.
 *
 * The call the stream paused on in this session comes first. Otherwise
 * the call is read off the thread's newest message. That covers a reload,
 * a round that lost the screen to another thread while it ran, and a
 * thread whose question was asked on another device. Nothing is read
 * while a round runs: the newest message is still being written.
 *
 * @param servers - The servers store state (`pendingQuestion`).
 * @param messages - The open thread and its newest message.
 * @returns The pending call, or `undefined` when the thread waits on none.
 */
export function selectPendingQuestion(
  servers: Pick<ServersStoreState, "pendingQuestion">,
  messages: MessageView
): PendingQuestion | undefined {
  const threadId = messages._currentThreadId;
  if (!threadId) return undefined;
  const live = servers.pendingQuestion;
  if (live?.threadId === threadId) return live;
  if (messages.isStreamRunning || messages.isRequestRunning) return undefined;
  return readFromLastMessage(threadId, messages.lastMessage);
}

/** {@link MessageView} of a message store state. */
export const messageViewOf = (state: MessageStoreState): MessageView => ({
  _currentThreadId: state._currentThreadId,
  isStreamRunning: state.isStreamRunning,
  isRequestRunning: state.isRequestRunning,
  lastMessage: state.messages.at(-1),
});
