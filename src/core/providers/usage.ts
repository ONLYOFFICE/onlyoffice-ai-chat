import type { ThreadMessageLike } from "@assistant-ui/react";

/**
 * Token usage of one provider round, in assistant-ui's own spelling
 * (`ThreadStep.usage`).
 *
 * `promptTokens` is the size of the whole prompt, cached tokens included:
 * compaction reads it as the size the next request starts from, so a
 * provider whose transport reports the cached prefix separately must add it.
 */
export type StepUsage = {
  promptTokens: number;
  completionTokens: number;
};

/**
 * Record the round's token usage on the assistant message as a single
 * `metadata.steps[]` entry.
 *
 * A provider calls this once, on its terminal frame, with whatever its
 * transport reported. Each provider round becomes one step, so a reply that
 * spans several tool-call rounds ends up with one entry per round after
 * `mergeResume` concatenates them. The message is left untouched when the
 * transport reported nothing (`null`), so a backend that never sends usage
 * does not produce an empty step.
 *
 * @param message - The accumulated assistant snapshot.
 * @param usage - The round's token counts, or `null` when unknown.
 * @returns A new message with the step appended, or `message` as is.
 * @see StepUsage
 */
export const withStepUsage = (
  message: ThreadMessageLike,
  usage: StepUsage | null
): ThreadMessageLike => {
  if (!usage) return message;
  const steps = [...(message.metadata?.steps ?? []), { usage }];
  return {
    ...message,
    metadata: { ...message.metadata, steps },
  } as ThreadMessageLike;
};

/**
 * Build a {@link StepUsage} from the two counts a transport reported.
 * Returns `null` unless both are known numbers so a usage-less frame (or a
 * keepalive with `usage: null`) never records zeros as real figures.
 */
export const toStepUsage = (
  promptTokens: number | null | undefined,
  completionTokens: number | null | undefined
): StepUsage | null => {
  if (typeof promptTokens !== "number" || typeof completionTokens !== "number")
    return null;
  return { promptTokens, completionTokens };
};
