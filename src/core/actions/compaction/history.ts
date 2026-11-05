import type { ThreadMessageLike } from "@assistant-ui/react";

/**
 * What a compaction message carries in `metadata.custom.compaction`: which
 * stretch of the thread it stands in for and how big the request was
 * measured to be when the engine decided to compact.
 */
export type CompactionMeta = {
  /** Shape version, for a later migration of the marker. */
  version: 1;
  /**
   * Id of the last message the summary covers. Every message up to and
   * including it is left out of the request; everything after it rides
   * along as-is behind the summary.
   */
  coversUntil: string;
  /** How many messages the summary replaced. */
  coveredCount: number;
  /** The request-size estimate that triggered the compaction, in tokens. */
  estimatedTokens: number;
  /** The context window the estimate was measured against, in tokens. */
  contextWindow: number;
  /** When the compaction ran, ms since epoch. */
  compactedAt: number;
};

/** A message's `metadata.custom` once a compaction marker is on it. */
type CompactionCustom = { compaction?: CompactionMeta };

/**
 * Read the compaction marker off a message, `undefined` for an ordinary one.
 *
 * @param message - Any thread message.
 * @returns The marker when the message is a compaction summary.
 */
export function compactionMetaOf(
  message: ThreadMessageLike
): CompactionMeta | undefined {
  const custom = message.metadata?.custom as CompactionCustom | undefined;
  const meta = custom?.compaction;
  return meta &&
    typeof meta === "object" &&
    typeof meta.coversUntil === "string"
    ? meta
    : undefined;
}

/**
 * Whether a message is a compaction summary rather than something the user
 * or the model said. The UI draws it as a divider, the engine sends it in
 * place of the history it covers.
 */
export function isCompactionMessage(message: ThreadMessageLike): boolean {
  return compactionMetaOf(message) !== undefined;
}

/**
 * The part of a thread the provider should see: the newest compaction
 * summary first, then every message it does not cover. A thread without a
 * summary is returned whole.
 *
 * The summary is stored after the messages it covers — the user message of
 * the round that triggered it may sit between the covered stretch and the
 * summary — so the cut is made on {@link CompactionMeta.coversUntil}, not
 * on the summary's own position. When that id is gone (the message was
 * deleted since), the stretch before the summary is treated as covered.
 *
 * @param messages - The whole thread in storage order.
 * @returns The request history, in the order the provider should read it.
 */
export function splitAtCompaction(
  messages: ThreadMessageLike[]
): ThreadMessageLike[] {
  let summaryIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (isCompactionMessage(messages[i])) {
      summaryIdx = i;
      break;
    }
  }
  if (summaryIdx < 0) return messages;

  const summary = messages[summaryIdx];
  const meta = compactionMetaOf(summary)!;
  let coveredUntil = messages.findIndex((m) => m.id === meta.coversUntil);
  if (coveredUntil < 0 || coveredUntil > summaryIdx) {
    coveredUntil = summaryIdx - 1;
  }

  const rest: ThreadMessageLike[] = [];
  for (let i = coveredUntil + 1; i < messages.length; i++) {
    // Older summaries are covered by the newest one like any other
    // message; only the newest rides in the request.
    if (i === summaryIdx || isCompactionMessage(messages[i])) continue;
    rest.push(messages[i]);
  }
  return [summary, ...rest];
}

/**
 * Characters per token the estimator assumes. Four is the usual figure for
 * English prose; code and non-Latin text run denser, and the threshold
 * leaves room for that.
 */
const CHARS_PER_TOKEN = 4;

/** What one inline image or file is counted as, in tokens. */
const ATTACHMENT_TOKENS = 1_000;

/** Rough token count of one message, from the length of what it carries. */
function estimateMessageTokens(message: ThreadMessageLike): number {
  const content = message.content;
  if (typeof content === "string") {
    return Math.ceil(content.length / CHARS_PER_TOKEN);
  }
  if (!Array.isArray(content)) return 0;

  let chars = 0;
  let attachments = 0;
  for (const raw of content) {
    const part = raw as {
      type?: string;
      text?: string;
      args?: unknown;
      result?: unknown;
      argsText?: string;
    };
    switch (part.type) {
      case "text":
      case "reasoning":
        chars += part.text?.length ?? 0;
        break;
      case "tool-call":
        chars += part.argsText?.length ?? safeLength(part.args);
        chars += safeLength(part.result);
        break;
      case "image":
      case "file":
        attachments += 1;
        break;
      default:
        break;
    }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN) + attachments * ATTACHMENT_TOKENS;
}

/** Length of a value's JSON form, 0 when it cannot be serialised. */
function safeLength(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Rough token count of a history, by its length. Used when no provider
 * usage is available — a local server, a backend that never sends
 * `usage` — and for the messages that came after the last reported usage.
 *
 * @param messages - The messages to measure.
 * @returns The estimate in tokens.
 */
export function estimateTokens(messages: ThreadMessageLike[]): number {
  let total = 0;
  for (const m of messages) total += estimateMessageTokens(m);
  return total;
}

/** A message's creation time in ms, from `createdAt` or, for a summary, the marker. */
function timeOf(message: ThreadMessageLike): number | undefined {
  const raw = message.createdAt as Date | string | number | undefined;
  if (raw instanceof Date) return raw.getTime();
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") {
    const t = Date.parse(raw);
    if (!Number.isNaN(t)) return t;
  }
  return compactionMetaOf(message)?.compactedAt;
}

/**
 * The provider-reported size of the last round, read off the newest
 * assistant message's last `metadata.steps[]` entry: its prompt plus its
 * completion is what the next request starts from. `undefined` when the
 * newest assistant message carries no usage (a provider that reports
 * none), and when it was answered before the summary in front of it was
 * made — that figure measured the history the summary has since replaced,
 * and trusting it would compact the thread again on every round.
 *
 * @param messages - The request history.
 * @returns The index of that assistant message and its tokens, or `undefined`.
 */
export function lastReportedUsage(
  messages: ThreadMessageLike[]
): { index: number; tokens: number } | undefined {
  let index = messages.length - 1;
  while (index >= 0 && messages[index].role !== "assistant") index--;
  if (index < 0) return undefined;

  const steps = messages[index].metadata?.steps;
  const usage = steps?.[steps.length - 1]?.usage;
  if (
    !usage ||
    typeof usage.promptTokens !== "number" ||
    typeof usage.completionTokens !== "number"
  ) {
    return undefined;
  }

  const summary = messages.find(isCompactionMessage);
  if (summary) {
    const madeAt = timeOf(summary);
    const answeredAt = timeOf(messages[index]);
    if (
      madeAt === undefined ||
      answeredAt === undefined ||
      answeredAt <= madeAt
    ) {
      return undefined;
    }
  }
  return { index, tokens: usage.promptTokens + usage.completionTokens };
}

/**
 * How big the next request will be, in tokens: the last reported usage
 * plus an estimate of what came after it, or a pure estimate when no
 * provider usage is on record.
 *
 * @param messages - The request history the next round would send.
 * @returns The size in tokens.
 */
export function estimateNextRequestTokens(
  messages: ThreadMessageLike[]
): number {
  const reported = lastReportedUsage(messages);
  if (!reported) return estimateTokens(messages);
  return (
    reported.tokens +
    trailingToolResultTokens(messages[reported.index]) +
    estimateTokens(messages.slice(reported.index + 1))
  );
}

/**
 * Tokens of the tool results the reported usage cannot include: those of
 * the tool calls closing the message. The last step's usage was reported
 * when those calls were issued, and their results were written into the
 * same message afterwards — a single large `read_file` lands here. Calls
 * from earlier steps are already in the last step's prompt, but a run of
 * steps with no text between them can't be told apart, so the whole
 * closing run is counted: an overestimate compacts early, never late.
 */
function trailingToolResultTokens(message: ThreadMessageLike): number {
  const content = message.content;
  if (!Array.isArray(content)) return 0;
  let chars = 0;
  for (let i = content.length - 1; i >= 0; i--) {
    const part = content[i] as { type?: string; result?: unknown };
    if (part.type !== "tool-call") break;
    chars += safeLength(part.result);
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/**
 * Whether a request of `estimatedTokens` should be compacted before it is
 * sent against a window of `contextWindow` tokens: true once it fills
 * `threshold` of the window.
 */
export function shouldCompact(
  estimatedTokens: number,
  contextWindow: number,
  threshold: number
): boolean {
  if (!(contextWindow > 0) || !(threshold > 0)) return false;
  return estimatedTokens >= contextWindow * threshold;
}

/**
 * Split a request history into the stretch to summarise and the stretch
 * to keep verbatim. At least `keepRecent` messages are kept, extended back
 * to the nearest user message where there is one, so the kept stretch
 * starts on a user turn — a tool-call round and its results stay together
 * with the question that started them. A history too short to leave anything worth summarising
 * answers an empty `head`.
 *
 * An existing summary at the front of the history is part of `head`, so a
 * second compaction folds the first summary into the new one.
 *
 * @param messages - The request history.
 * @param keepRecent - The minimum number of newest messages to keep.
 * @returns `head` to summarise and `tail` to keep, in order.
 */
export function pickCompactable(
  messages: ThreadMessageLike[],
  keepRecent: number
): { head: ThreadMessageLike[]; tail: ThreadMessageLike[] } {
  const keep = Math.max(0, Math.floor(keepRecent));
  const raw = Math.max(0, messages.length - keep);
  // A cut at the very end keeps nothing, which is a valid answer: the
  // summary is then followed directly by the round's new user message.
  let cut = raw;
  while (cut > 0 && cut < messages.length && messages[cut].role !== "user") {
    cut--;
  }
  // No user turn to start the kept stretch on — an agent loop is one user
  // message followed by assistant rounds carrying their own tool results —
  // so the cut stays on the message boundary itself; every boundary is a
  // safe one, the results live inside the assistant message.
  if (cut === 0) cut = raw;
  // Nothing before the cut, or only a summary: there is nothing new to
  // fold in, so compacting again would only cost a request.
  const head = messages.slice(0, cut);
  if (head.length === 0 || head.every(isCompactionMessage)) {
    return { head: [], tail: messages };
  }
  return { head, tail: messages.slice(cut) };
}

/**
 * The text a compaction summary opens with, so the model reads what
 * follows as a recap of turns it no longer sees rather than as something
 * the user just said.
 */
export const COMPACTION_PREAMBLE =
  "Summary of the earlier part of this conversation (those messages were compacted and are no longer shown):";

/**
 * Build the message that stands in for the summarised stretch: a user-role
 * text message carrying the summary and the compaction marker. User role
 * because the provider reads it as context handed over by the user's side,
 * and because the next message in the request is the user's — every
 * provider accepts two user turns in a row, several reject an assistant
 * turn at the front of the history.
 *
 * @param summary - The summary text the model produced.
 * @param meta - The marker, minus the fields this helper fills in.
 * @returns The message, without `id` / `createdAt` (storage assigns them).
 */
export function buildCompactionMessage(
  summary: string,
  meta: Omit<CompactionMeta, "version" | "compactedAt"> & {
    compactedAt?: number;
  }
): ThreadMessageLike {
  const compaction: CompactionMeta = {
    version: 1,
    compactedAt: meta.compactedAt ?? Date.now(),
    coversUntil: meta.coversUntil,
    coveredCount: meta.coveredCount,
    estimatedTokens: meta.estimatedTokens,
    contextWindow: meta.contextWindow,
  };
  return {
    role: "user",
    content: [{ type: "text", text: `${COMPACTION_PREAMBLE}\n\n${summary}` }],
    metadata: { custom: { compaction } },
  };
}

/**
 * The summary text of a compaction message, without the preamble —
 * what the UI shows when the divider is expanded.
 *
 * @param message - A compaction message.
 * @returns The summary, or an empty string for a message without text.
 */
export function compactionSummaryOf(message: ThreadMessageLike): string {
  const content = message.content;
  let text = "";
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    for (const part of content) {
      const p = part as { type?: string; text?: string };
      if (p.type === "text" && typeof p.text === "string") text += p.text;
    }
  }
  return text.startsWith(COMPACTION_PREAMBLE)
    ? text.slice(COMPACTION_PREAMBLE.length).trim()
    : text.trim();
}
