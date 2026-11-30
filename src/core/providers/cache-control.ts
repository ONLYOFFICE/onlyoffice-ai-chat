import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { isClaudeRoute } from "./openrouter/routing";

/**
 * Anthropic-style prompt-caching marker for the OpenAI-compatible wire
 * format. Gateways that front Claude behind `/chat/completions` (the
 * ONLYOFFICE AI route, OpenRouter) read it off individual content blocks;
 * it is not part of OpenAI's own wire format and therefore absent from the
 * SDK's types. A backend that does not know it ignores the field.
 */
const EPHEMERAL = { type: "ephemeral" } as const;

/** Top-level marker for a Claude route: it reaches the tool results of a tool loop, a message marker does not. */
export const topLevelCacheControl = (
  model: string
): { cache_control?: typeof EPHEMERAL } =>
  isClaudeRoute(model) ? { cache_control: EPHEMERAL } : {};

/** A text content block carrying the caching marker. */
type CacheableTextPart = {
  type: "text";
  text: string;
  cache_control?: typeof EPHEMERAL;
};

/** Loose view of a converted message, before the marker is attached. */
type LooseMessage = {
  role: string;
  content: string | CacheableTextPart[] | Record<string, unknown>[];
};

/**
 * Attach the marker to a message's trailing text block, normalising a
 * plain-string `content` into a one-element block array on the way. An
 * empty string is left untouched — a blank cached block is rejected
 * upstream, and there is nothing worth caching in it anyway.
 *
 * Non-text trailing blocks (images, files) are skipped in favour of the
 * last text block; a message with no text block at all is returned as is.
 *
 * `tool` messages are never marked — see {@link withCacheControl}.
 *
 * @param message - One already-converted chat-completion message.
 * @returns A copy carrying the marker, or the original when inapplicable.
 */
const markMessage = (message: LooseMessage): LooseMessage => {
  if (typeof message.content === "string") {
    if (!message.content) return message;
    const part: CacheableTextPart = {
      type: "text",
      text: message.content,
      cache_control: EPHEMERAL,
    };
    return { ...message, content: [part] };
  }

  if (!Array.isArray(message.content)) return message;

  // Manual reverse scan: `findLastIndex` needs an ES2023 lib.
  let index = -1;
  for (let i = message.content.length - 1; i >= 0; i--) {
    if ((message.content[i] as CacheableTextPart).type === "text") {
      index = i;
      break;
    }
  }
  if (index === -1) return message;

  const content = message.content.map((part, i) =>
    i === index ? { ...part, cache_control: EPHEMERAL } : part
  );
  return { ...message, content } as LooseMessage;
};

/**
 * Place prompt-caching breakpoints on an outgoing chat-completion
 * request.
 *
 * Two breakpoints are used out of the four Anthropic allows:
 *
 *  1. the leading `system` message — the large static prefix (system
 *     prompt, instructions) shared by every turn of every thread;
 *  2. the final message of the conversation — so the whole history up to
 *     the current turn is cached and the next turn reuses it.
 *
 * A trailing `tool` message (the round right after a tool call) is left
 * exactly as the converter produced it, and the second breakpoint moves
 * back to the nearest message that can carry one. In the chat-completion
 * wire format a `tool` message carries a plain string or `text` blocks
 * only; the gateway's OpenAI-to-Anthropic conversion drops any other block
 * type, and an earlier build that emitted a `tool_result`-typed block there
 * made Claude receive an empty tool result — MCP tool output never reached
 * the model. The tool result itself is a single message and is not worth a
 * cache breakpoint; the history before it still is. The assistant turn
 * that issued the calls usually has no text either (`content: ""` next to
 * `tool_calls`), so the breakpoint keeps walking back, typically to the
 * user turn that started the round — otherwise an agent loop would resend
 * its whole history uncached on every round.
 *
 * Both are pure additions to the request body: a backend that ignores
 * `cache_control` sees an otherwise unchanged request. The native
 * Anthropic provider has its own counterpart in `anthropic/cache-control.ts`.
 *
 * A one-shot request (`sendMessageSync`) passes `lastMessage: false` and
 * gets the first breakpoint only: its system prompt is shared by every
 * call of that action, but the message itself is never sent again, and a
 * cache write Claude bills at a premium with nothing ever reading it back
 * would be pure cost.
 *
 * @param messages - Messages as produced by the OpenAI converters.
 * @param options.lastMessage - Place the second breakpoint on the final
 *   message. Default `true`; `false` for a request with no follow-up turn.
 * @returns A new array with the markers attached; the input is untouched.
 */
export const withCacheControl = (
  messages: ChatCompletionMessageParam[],
  options: { lastMessage?: boolean } = {}
): ChatCompletionMessageParam[] => {
  if (messages.length === 0) return messages;

  const loose = messages as unknown as LooseMessage[];

  // Manual reverse scan: `findLastIndex` needs an ES2023 lib. Stops at the
  // first message (from the end) that `markMessage` can actually mark.
  let last = -1;
  let marked: LooseMessage | null = null;
  if (options.lastMessage !== false) {
    for (let i = loose.length - 1; i >= 0; i--) {
      if (loose[i].role === "tool") continue;
      const candidate = markMessage(loose[i]);
      if (candidate !== loose[i]) {
        last = i;
        marked = candidate;
        break;
      }
    }
  }

  const result = loose.map((message, i) => {
    if (i === last && marked) return marked;
    if (i === 0 && message.role === "system") return markMessage(message);
    return message;
  });

  return result as unknown as ChatCompletionMessageParam[];
};
