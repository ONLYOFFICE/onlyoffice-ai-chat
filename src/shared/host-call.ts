/**
 * A call the host runs for a message it intercepted (see
 * `WidgetConfig.interceptSend`): the chat shows it as a tool card, yet no
 * model asked for it and no tool list offers it.
 *
 * The call is stored like any other one: an assistant message with a
 * `tool-call` part named {@link HOST_CALL_TOOL_NAME}, and the card's title
 * in `metadata.custom.hostCall`. A request to a provider never carries the
 * part: the engine sends it as plain text (see `toRequestHistory`).
 */

/** The `toolName` of the part a host call is stored as. */
export const HOST_CALL_TOOL_NAME = "host_call";

/** Key under `metadata.custom` of the message that holds a host call. */
export const HOST_CALL_KEY = "hostCall";

/** What `metadata.custom.hostCall` carries. */
export interface HostCallMeta {
  /** The name on the call's card. */
  title: string;
}

/** The slice of a message the reader needs, stored or rendered. */
interface WithCustom {
  readonly metadata?: { readonly custom?: Record<string, unknown> };
}

/** The host-call record of a message, or `undefined` when it holds none. */
export function readHostCall(
  message: WithCustom | null | undefined
): HostCallMeta | undefined {
  const raw = message?.metadata?.custom?.[HOST_CALL_KEY];
  if (!raw || typeof raw !== "object") return undefined;
  const title = (raw as { title?: unknown }).title;
  return typeof title === "string" ? { title } : undefined;
}

/**
 * Key under `metadata.custom` of a reply written by a bare round with no
 * host call in it (the `{ reply }` answer of `interceptSend`).
 */
export const BARE_ROUND_KEY = "bareRound";

/**
 * Whether an assistant message was written by a bare round: it holds a
 * host call, or carries the {@link BARE_ROUND_KEY} mark. The usage such a
 * message reports is that of a short request beside the conversation, so
 * it says nothing about the size of the thread.
 */
export function isBareReply(message: WithCustom | null | undefined): boolean {
  if (readHostCall(message)) return true;
  return message?.metadata?.custom?.[BARE_ROUND_KEY] === true;
}

/**
 * Whether a content part is named as the `tool-call` of a host call. The
 * name alone does not make it one: a tool of the host's or of a server may
 * happen to carry it, so a reader checks the message with
 * {@link readHostCall} as well.
 */
export function isHostCallPart(part: unknown): boolean {
  if (!part || typeof part !== "object") return false;
  const { type, toolName } = part as { type?: unknown; toolName?: unknown };
  return type === "tool-call" && toolName === HOST_CALL_TOOL_NAME;
}

/** What a host call that was cut off before its result is shown with. */
export const HOST_CALL_INTERRUPTED_RESULT = JSON.stringify({ cancelled: true });

/**
 * Close the host calls of a message read from storage that have no result.
 * The host's function for such a call is gone (the page was reloaded while
 * it ran, or its round was left behind), so nothing will ever answer it:
 * left as it is, its card would read as still running. A message without
 * such a call is returned as it is.
 */
export function closeInterruptedHostCalls<
  T extends { readonly content?: unknown } & WithCustom,
>(message: T): T {
  const content = message.content;
  if (!Array.isArray(content) || !readHostCall(message)) return message;
  const isOpen = (part: unknown): boolean => {
    if (!isHostCallPart(part)) return false;
    const result = (part as { result?: unknown }).result;
    return result === undefined || result === null || result === "";
  };
  if (!content.some(isOpen)) return message;
  return {
    ...message,
    content: content.map((part) =>
      isOpen(part)
        ? { ...(part as object), result: HOST_CALL_INTERRUPTED_RESULT }
        : part
    ),
  };
}
