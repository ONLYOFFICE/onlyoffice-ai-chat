import type { ThreadMessageLike } from "@assistant-ui/react";
import { transformHistoryToText } from "../chat/fallback-tools";
import { providerFor } from "../provider";
import type { ActionArgs } from "../types";
import {
  buildCompactionMessage,
  estimateNextRequestTokens,
  estimateTokens,
  pickCompactable,
  shouldCompact,
} from "./history";
import { summaryRequest, systemPrompt } from "./prompt";

export {
  COMPACTION_PREAMBLE,
  buildCompactionMessage,
  compactionMetaOf,
  compactionSummaryOf,
  estimateNextRequestTokens,
  estimateTokens,
  isCompactionMessage,
  lastReportedUsage,
  pickCompactable,
  shouldCompact,
  splitAtCompaction,
} from "./history";
export type { CompactionMeta } from "./history";

/**
 * The knobs of one compaction decision. The engine fills them from
 * `AIEngineDeps.compaction` and the profile; a headless caller passes
 * them directly.
 */
export type CompactionParams = {
  /** The model's context window, in tokens. */
  contextWindow: number;
  /** Compact once the request fills this share of the window (0..1). */
  threshold: number;
  /** The newest messages kept verbatim behind the summary. */
  keepRecent: number;
  /**
   * The messages the round adds after the history — its new user message,
   * with its attachments inline. They are counted in the request size but
   * never folded into the summary.
   */
  pending?: ThreadMessageLike[];
  /**
   * The context window of the model that writes the summary, when that is
   * not the chat model (`CompactionOptions.profileId`). The stretch sent to
   * it is cut down to fit; defaults to `contextWindow`.
   */
  summaryContextWindow?: number;
};

/** Share of the threshold the kept stretch may take, so the fold is worth it. */
const TAIL_SHARE = 0.5;

/** Share of the summary model's window the stretch sent to it may fill. */
const SUMMARY_INPUT_SHARE = 0.7;

/** Characters per token, as the estimator in `./history` assumes. */
const CHARS_PER_TOKEN = 4;

/** Appended where a message was cut to fit the summary request. */
const TRUNCATION_MARK = "\n…[truncated]";

/**
 * Cut the longest messages of a text-only projection down to one common
 * length so the whole fits `budgetChars`. Short messages stay whole; the
 * long ones (tool results, pasted documents) keep their beginning.
 */
function fitToBudget(
  messages: ThreadMessageLike[],
  budgetChars: number
): ThreadMessageLike[] {
  const lengths = messages.map((m) =>
    typeof m.content === "string" ? m.content.length : 0
  );
  const total = lengths.reduce((a, b) => a + b, 0);
  if (total <= budgetChars) return messages;

  // Find the common cap: the largest length every message can be cut to
  // with the sum still under budget.
  const sorted = [...lengths].sort((a, b) => a - b);
  let remaining = budgetChars;
  let cap = 0;
  for (let i = 0; i < sorted.length; i++) {
    const share = Math.floor(remaining / (sorted.length - i));
    if (sorted[i] > share) {
      cap = share;
      break;
    }
    remaining -= sorted[i];
    cap = sorted[i];
  }
  const keep = Math.max(0, cap - TRUNCATION_MARK.length);
  return messages.map((m, i) =>
    lengths[i] > cap && typeof m.content === "string"
      ? { ...m, content: m.content.slice(0, keep) + TRUNCATION_MARK }
      : m
  );
}

/**
 * What {@link compactHistory} returns when it compacted: the summary
 * message (without `id` / `createdAt` — the caller persists it, if
 * anywhere) and the history to send in place of the one passed in.
 */
export type CompactionResult = {
  /** The summary, carrying the compaction marker in `metadata.custom`. */
  summary: ThreadMessageLike;
  /** `summary` followed by the messages kept verbatim. */
  messages: ThreadMessageLike[];
  /** The request-size estimate the decision was made on, in tokens. */
  estimatedTokens: number;
};

/**
 * A text-only projection of the stretch being summarised: assistant
 * tool-call rounds become text the way the fallback tool protocol writes
 * them, user attachments become a short placeholder. The summary request
 * is a one-shot call that reads the history once, so there is no point in
 * sending images again — and some providers reject an image in a message
 * that is not the last one.
 */
function projectForSummary(messages: ThreadMessageLike[]): ThreadMessageLike[] {
  return transformHistoryToText(messages).map((m) => {
    if (typeof m.content === "string" || !Array.isArray(m.content)) return m;
    const pieces: string[] = [];
    for (const raw of m.content) {
      const part = raw as { type?: string; text?: string };
      if (part.type === "text" && typeof part.text === "string") {
        pieces.push(part.text);
      } else if (part.type === "image") {
        pieces.push("[image attachment]");
      } else if (part.type === "file") {
        pieces.push("[file attachment]");
      }
    }
    const text = pieces.join("\n").trim();
    return { ...m, content: text || "(empty)" };
  });
}

/**
 * Compact a request history when it is about to fill the model's context
 * window: measure it, pick the stretch to fold, ask the profile's model for
 * a recap in one sync call, and return the summary plus the history to send
 * instead. Storage-free, so a headless caller that keeps its own history
 * (the document agent) can run it between rounds as well.
 *
 * `args.messages` is the history the next round would send — already cut
 * at any earlier summary (see `splitAtCompaction`) and without the round's
 * new user message, which is never folded into a summary; pass that one as
 * `params.pending` so it is still counted.
 *
 * The summary is a background recap, so it is requested without reasoning
 * and with the compaction instructions only: the chat round's reasoning
 * level and prompt override (`args.isReasoning`, `args.reasoningLevel`,
 * `args.prompt`) do not apply to it.
 *
 * @param args - The action arguments; `messages` is the history to measure.
 * @param params - The window and the thresholds.
 * @returns The compaction, or `null` when the history is small enough or
 *   has nothing to fold.
 */
export async function compactHistory(
  args: ActionArgs,
  params: CompactionParams
): Promise<CompactionResult | null> {
  const estimatedTokens =
    estimateNextRequestTokens(args.messages) +
    estimateTokens(params.pending ?? []);
  if (!shouldCompact(estimatedTokens, params.contextWindow, params.threshold)) {
    return null;
  }
  const { head, tail } = pickCompactable(
    args.messages,
    params.keepRecent,
    params.contextWindow * params.threshold * TAIL_SHARE
  );
  if (head.length === 0) return null;

  const summaryWindow = Math.min(
    params.summaryContextWindow ?? params.contextWindow,
    params.contextWindow
  );
  const provider = await providerFor(args);
  const text = await provider.sendMessageSync({
    messages: [
      ...fitToBudget(
        projectForSummary(head),
        summaryWindow * SUMMARY_INPUT_SHARE * CHARS_PER_TOKEN
      ),
      { role: "user", content: [{ type: "text", text: summaryRequest }] },
    ],
    model: args.profile.modelId,
    systemPrompt,
    useResponsesApi: args.profile.useResponsesApi === true,
    signal: args.signal,
  });
  const summaryText = text.trim();
  if (!summaryText) return null;

  const last = head[head.length - 1];
  const summary = buildCompactionMessage(summaryText, {
    coversUntil: last.id ?? "",
    coveredCount: head.length,
    estimatedTokens,
    contextWindow: params.contextWindow,
  });
  return { summary, messages: [summary, ...tail], estimatedTokens };
}
