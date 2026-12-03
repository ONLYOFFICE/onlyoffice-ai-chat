import type { ThreadMessageLike } from "@assistant-ui/react";
import { isDebugEditor } from "../../shared/debug-editor";
import logger from "../../shared/logger";

/**
 * Token usage of one provider round, in assistant-ui's own spelling
 * (`ThreadStep.usage`).
 *
 * `inputTokens` is the size of the whole prompt, cached tokens included:
 * compaction reads it as the size the next request starts from, so a
 * provider whose transport reports the cached prefix separately must add it.
 * Replies stored before assistant-ui 0.15 carry the same two counts as
 * `promptTokens` / `completionTokens`; see {@link readStepUsage}.
 */
export type StepUsage = {
  inputTokens: number;
  outputTokens: number;
};

/**
 * Read a stored `metadata.steps[].usage` entry, in the current spelling or
 * the `promptTokens` / `completionTokens` one older replies were saved with.
 *
 * @param usage - The entry as stored.
 * @returns The counts, or `undefined` unless both are numbers.
 */
export const readStepUsage = (usage: unknown): StepUsage | undefined => {
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  const inputTokens = u.inputTokens ?? u.promptTokens;
  const outputTokens = u.outputTokens ?? u.completionTokens;
  if (typeof inputTokens !== "number" || typeof outputTokens !== "number") {
    return undefined;
  }
  return { inputTokens, outputTokens };
};

/**
 * What a provider round reported beyond the two counts of {@link StepUsage},
 * stored next to them on the same `metadata.steps[]` entry.
 *
 * Every field is optional: a provider fills only what its transport
 * actually sent. The three token counts are *parts of* the figures in
 * {@link StepUsage}, never additions to them — `cacheReadTokens` and
 * `cacheWriteTokens` are already inside `inputTokens`, `reasoningTokens`
 * inside `outputTokens`.
 */
export type StepStats = {
  /** Prompt tokens served from the provider's cache. */
  cacheReadTokens?: number;
  /** Prompt tokens written to the provider's cache by this round. */
  cacheWriteTokens?: number;
  /** Output tokens the model spent on reasoning. */
  reasoningTokens?: number;
  /**
   * What the round cost, as the provider itself reported it. Never an
   * estimate: absent for every provider that sends no price.
   */
  cost?: number;
  /**
   * The unit of {@link StepStats.cost}: US dollars, or the provider's own
   * credits (OpenRouter).
   */
  costUnit?: "usd" | "credits";
  /** The model that answered, which a router may pick itself. */
  model?: string;
  /** Wall-clock time of the round, from the request to its last chunk. */
  durationMs?: number;
  /** Wall-clock time from the request to the first streamed chunk. */
  firstTokenMs?: number;
  /**
   * The usage object as the transport sent it. Kept only while the usage
   * debug mode is on (see {@link setUsageDebug}).
   */
  raw?: unknown;
};

/**
 * Module-global switch of the usage debug mode. Off by default: the
 * figures of {@link StepStats} are recorded either way, the switch decides
 * whether they are shown (under a reply, in the debug export, in the log)
 * and whether the transport's raw usage object is kept with them.
 *
 * A module global, as the logger's threshold is: the providers and the
 * export serializers are framework-free and have no React context to read.
 */
let usageDebug = false;

/**
 * Turn the usage debug mode on or off globally.
 *
 * @param value - `true` to show each round's statistics and keep its raw usage.
 * @see StepStats
 */
export const setUsageDebug = (value: boolean): void => {
  usageDebug = value;
};

/**
 * Current state of the usage debug mode: the host set it with
 * {@link setUsageDebug}, or the editor is running in debug mode.
 *
 * @returns Whether the mode is on.
 */
export const getUsageDebug = (): boolean => usageDebug || isDebugEditor();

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
 * @param stats - What else the round reported; dropped without `usage`,
 *   because compaction reads the usage of a message's last step.
 * @returns A new message with the step appended, or `message` as is.
 * @see StepUsage
 */
export const withStepUsage = (
  message: ThreadMessageLike,
  usage: StepUsage | null,
  stats?: StepStats | null
): ThreadMessageLike => {
  if (!usage) return message;
  const step =
    stats && Object.keys(stats).length > 0 ? { usage, stats } : { usage };
  const steps = [...(message.metadata?.steps ?? []), step];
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
  return { inputTokens: promptTokens, outputTokens: completionTokens };
};

const NUMBER_FIELDS = [
  "cacheReadTokens",
  "cacheWriteTokens",
  "reasoningTokens",
  "cost",
  "durationMs",
  "firstTokenMs",
] as const;

/**
 * Read a stored `metadata.steps[].stats` entry. A reply saved before the
 * statistics existed has none, and a host may have rewritten the metadata,
 * so every field is checked rather than trusted.
 *
 * @param stats - The entry as stored.
 * @returns The statistics, or `undefined` when there is nothing usable.
 * @see StepStats
 */
export const readStepStats = (stats: unknown): StepStats | undefined => {
  if (!stats || typeof stats !== "object") return undefined;
  const s = stats as Record<string, unknown>;
  const out: StepStats = {};
  for (const key of NUMBER_FIELDS) {
    const value = finite(s[key]);
    if (value !== undefined) out[key] = value;
  }
  if (s.costUnit === "usd" || s.costUnit === "credits") {
    out.costUnit = s.costUnit;
  }
  if (typeof s.model === "string" && s.model) out.model = s.model;
  if (s.raw !== undefined) out.raw = s.raw;
  return Object.keys(out).length > 0 ? out : undefined;
};

/**
 * Stamp the round's wall-clock timing on the step the provider recorded
 * for it — the message's last one.
 *
 * A round that reported no usage has no step, and none is made for the
 * timing alone: compaction reads the usage of a message's last step, and a
 * step without one would hide the figure of the round before it. A last
 * step that already carries a duration belongs to an earlier round and is
 * left alone for the same reason.
 *
 * @param message - The round's terminal snapshot, as the provider built it.
 * @param timing - The measured times; `firstTokenMs` is absent when the
 *   round streamed nothing before it ended.
 * @returns A new message with the timing on its last step, or `message` as is.
 */
export const withStepTiming = (
  message: ThreadMessageLike,
  timing: { durationMs: number; firstTokenMs?: number }
): ThreadMessageLike => {
  const steps = message.metadata?.steps;
  if (!steps || steps.length === 0) return message;
  const last = steps[steps.length - 1] as { usage?: unknown; stats?: unknown };
  if (!readStepUsage(last.usage)) return message;
  const stats = readStepStats(last.stats);
  if (stats?.durationMs !== undefined) return message;
  const stamped = {
    ...last,
    stats: {
      ...stats,
      durationMs: timing.durationMs,
      ...(timing.firstTokenMs !== undefined
        ? { firstTokenMs: timing.firstTokenMs }
        : {}),
    },
  };
  return {
    ...message,
    metadata: { ...message.metadata, steps: [...steps.slice(0, -1), stamped] },
  } as ThreadMessageLike;
};

/** A finite number, or `undefined` for anything else (`null`, a string, `NaN`). */
const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** A plain object to read fields off, or an empty one. */
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/**
 * Finish a {@link StepStats}: drop the fields the transport did not send,
 * add the model, and keep the raw usage object while the debug mode is on.
 * `null` when nothing is left, so a plain two-count usage adds no `stats`.
 */
const finishStats = (
  fields: StepStats,
  raw: unknown,
  model: unknown
): StepStats | null => {
  const out: StepStats = {};
  for (const key of NUMBER_FIELDS) {
    const value = finite(fields[key]);
    if (value !== undefined) out[key] = value;
  }
  if (out.cost !== undefined && fields.costUnit) out.costUnit = fields.costUnit;
  if (typeof model === "string" && model) out.model = model;
  if (getUsageDebug() && raw && typeof raw === "object") out.raw = raw;
  return Object.keys(out).length > 0 ? out : null;
};

/** xAI prices a request in ticks: 10^10 of them to the dollar. */
const USD_TICKS = 1e10;

/**
 * The price a usage object carries, in whichever spelling its backend
 * uses: OpenRouter's `cost` (credits), xAI's `cost_in_usd_ticks` on chat
 * completions and `cost_in_nano_usd` on its Responses API.
 */
const costOf = (
  u: Record<string, unknown>
): Pick<StepStats, "cost" | "costUnit"> => {
  const ticks = finite(u.cost_in_usd_ticks);
  if (ticks !== undefined) return { cost: ticks / USD_TICKS, costUnit: "usd" };
  const nano = finite(u.cost_in_nano_usd);
  if (nano !== undefined) return { cost: nano / 1e9, costUnit: "usd" };
  const credits = finite(u.cost);
  if (credits !== undefined) return { cost: credits, costUnit: "credits" };
  return {};
};

/**
 * Statistics of a Chat Completions `usage` object, as OpenAI and every
 * backend that speaks its format report it.
 *
 * The cached count is read from three places: nested under
 * `prompt_tokens_details` (OpenAI, OpenRouter, xAI, Groq, Zhipu, Mistral's
 * compatible route), flat on `usage` (some Together models), and as
 * DeepSeek's `prompt_cache_hit_tokens`. A reader of one shape alone gets a
 * silent zero from the others.
 *
 * @param usage - The `usage` object of the stream's usage chunk.
 * @param model - The `model` the chunk names.
 * @returns The statistics, or `null` when the object carries none.
 */
export const statsFromChatCompletions = (
  usage: unknown,
  model?: unknown
): StepStats | null => {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  const prompt = record(u.prompt_tokens_details);
  const completion = record(u.completion_tokens_details);
  return finishStats(
    {
      cacheReadTokens:
        finite(prompt.cached_tokens) ??
        finite(u.cached_tokens) ??
        finite(u.prompt_cache_hit_tokens),
      cacheWriteTokens: finite(prompt.cache_write_tokens),
      reasoningTokens: finite(completion.reasoning_tokens),
      ...costOf(u),
    },
    usage,
    model
  );
};

/**
 * Statistics of a Responses API `usage` object.
 *
 * @param usage - `response.usage` of the `response.completed` event.
 * @param model - The `model` the response names.
 * @returns The statistics, or `null` when the object carries none.
 */
export const statsFromResponses = (
  usage: unknown,
  model?: unknown
): StepStats | null => {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  const input = record(u.input_tokens_details);
  const output = record(u.output_tokens_details);
  return finishStats(
    {
      cacheReadTokens: finite(input.cached_tokens),
      cacheWriteTokens: finite(input.cache_write_tokens),
      reasoningTokens: finite(output.reasoning_tokens),
      ...costOf(u),
    },
    usage,
    model
  );
};

/**
 * Statistics of an Anthropic usage frame.
 *
 * @param usage - The counters of `message_start`, with the ones
 *   `message_delta` reported laid over them.
 * @param model - The `model` of `message_start`.
 * @returns The statistics, or `null` when the frame carries none.
 */
export const statsFromAnthropic = (
  usage: unknown,
  model?: unknown
): StepStats | null => {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  return finishStats(
    {
      cacheReadTokens: finite(u.cache_read_input_tokens),
      cacheWriteTokens: finite(u.cache_creation_input_tokens),
      reasoningTokens: finite(record(u.output_tokens_details).thinking_tokens),
    },
    usage,
    model
  );
};

/**
 * Statistics of a Gemini `usageMetadata` object.
 *
 * @param usage - The last `usageMetadata` the stream sent.
 * @param model - The chunk's `modelVersion`.
 * @returns The statistics, or `null` when the object carries none.
 */
export const statsFromGemini = (
  usage: unknown,
  model?: unknown
): StepStats | null => {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  return finishStats(
    {
      cacheReadTokens: finite(u.cachedContentTokenCount),
      reasoningTokens: finite(u.thoughtsTokenCount),
    },
    usage,
    model
  );
};

/**
 * Statistics of a Mistral usage object. The SDK's type declares the two
 * counts only and passes the rest of the wire object through as extra
 * properties, so the cached count is looked up under the wire name and
 * under the camel-cased one a later SDK may give it.
 *
 * @param usage - `usage` of the finishing chunk, as the SDK returned it.
 * @param model - The `model` the chunk names.
 * @returns The statistics, or `null` when the object carries none.
 */
export const statsFromMistral = (
  usage: unknown,
  model?: unknown
): StepStats | null => {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  return finishStats(
    {
      cacheReadTokens:
        finite(record(u.promptTokensDetails).cachedTokens) ??
        finite(record(u.prompt_tokens_details).cached_tokens),
    },
    usage,
    model
  );
};

/** One provider round as a reply stores it: its usage and what else it reported. */
export type StepRecord = {
  usage: StepUsage;
  stats?: StepStats;
};

/**
 * The provider rounds of an assistant message that carry usage, oldest
 * first. A step without usage (assistant-ui allows one) is left out.
 *
 * @param message - The assistant message.
 * @returns One record per round; empty when the provider reported nothing.
 */
export const readStepRecords = (message: ThreadMessageLike): StepRecord[] => {
  const steps: readonly unknown[] = message.metadata?.steps ?? [];
  const records: StepRecord[] = [];
  for (const step of steps) {
    const { usage, stats } = record(step);
    const read = readStepUsage(usage);
    if (!read) continue;
    const readStats = readStepStats(stats);
    records.push(
      readStats ? { usage: read, stats: readStats } : { usage: read }
    );
  }
  return records;
};

const SUMMED_FIELDS = ["reasoningTokens", "cost", "durationMs"] as const;

const PROMPT_FIELDS = ["cacheReadTokens", "cacheWriteTokens"] as const;

/**
 * Fold the rounds of a reply into one record for its headline.
 *
 * The prompt side — the input tokens and how much of them came from or
 * went to the cache — is the LAST round's: every round sends the whole
 * conversation again, so the last prompt is the size of the context, and
 * adding the rounds up would count the same history once per round. What
 * each round produced on its own is added up: output and reasoning tokens,
 * the cost and the time. A field that was not reported stays absent rather
 * than turning into a zero. The model is the last round's, the time to the
 * first token the first round's.
 *
 * @param records - The rounds, from {@link readStepRecords}.
 * @returns The record, or `undefined` for a reply with no rounds on record.
 */
export const summarizeStepRecords = (
  records: StepRecord[]
): StepRecord | undefined => {
  const last = records[records.length - 1];
  if (!last) return undefined;
  const usage: StepUsage = {
    inputTokens: last.usage.inputTokens,
    outputTokens: 0,
  };
  const stats: StepStats = {};
  for (const round of records) {
    usage.outputTokens += round.usage.outputTokens;
    const s = round.stats;
    if (!s) continue;
    for (const key of SUMMED_FIELDS) {
      const value = s[key];
      if (value !== undefined) stats[key] = (stats[key] ?? 0) + value;
    }
    if (s.costUnit) stats.costUnit = s.costUnit;
    if (s.model) stats.model = s.model;
  }
  for (const key of PROMPT_FIELDS) {
    const value = last.stats?.[key];
    if (value !== undefined) stats[key] = value;
  }
  const first = records[0].stats?.firstTokenMs;
  if (first !== undefined) stats.firstTokenMs = first;
  return Object.keys(stats).length > 0 ? { usage, stats } : { usage };
};

/**
 * A reported price as text: dollars with a sign, credits with the word.
 * Small amounts keep six decimals — a cached round costs fractions of a cent.
 *
 * @param cost - The amount.
 * @param unit - Its unit; dollars when absent.
 * @returns E.g. `$0.012345` or `0.012345 credits`.
 */
export const formatStepCost = (
  cost: number,
  unit: StepStats["costUnit"] = "usd"
): string => {
  const amount = cost.toFixed(cost !== 0 && Math.abs(cost) < 1 ? 6 : 2);
  return unit === "credits" ? `${amount} credits` : `$${amount}`;
};

/**
 * A duration as text: milliseconds under a second, seconds above.
 *
 * @param ms - The duration in milliseconds.
 * @returns E.g. `840 ms` or `4.2 s`.
 */
export const formatStepDuration = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

/**
 * One round (or the totals of a reply) as a single line of English text,
 * for the log and the debug export.
 *
 * @param round - The record to describe.
 * @returns E.g. `in 12480 (cache read 11200, write 0) · out 843 (reasoning 512) · $0.012300 · 4.2 s (first token 800 ms) · model`.
 */
export const formatStepRecord = (round: StepRecord): string => {
  const { usage, stats = {} } = round;
  const cache = [
    stats.cacheReadTokens !== undefined
      ? `cache read ${stats.cacheReadTokens}`
      : "",
    stats.cacheWriteTokens !== undefined
      ? `write ${stats.cacheWriteTokens}`
      : "",
  ].filter(Boolean);
  const parts = [
    `in ${usage.inputTokens}${cache.length ? ` (${cache.join(", ")})` : ""}`,
    `out ${usage.outputTokens}${
      stats.reasoningTokens !== undefined
        ? ` (reasoning ${stats.reasoningTokens})`
        : ""
    }`,
  ];
  if (stats.cost !== undefined) {
    parts.push(formatStepCost(stats.cost, stats.costUnit));
  }
  if (stats.durationMs !== undefined) {
    parts.push(
      `${formatStepDuration(stats.durationMs)}${
        stats.firstTokenMs !== undefined
          ? ` (first token ${formatStepDuration(stats.firstTokenMs)})`
          : ""
      }`
    );
  }
  if (stats.model) parts.push(stats.model);
  return parts.join(" · ");
};

/**
 * Write the newest round of a snapshot to the log, raw usage included.
 * Called by the engine once per round while the debug mode is on.
 *
 * @param message - The round's terminal snapshot.
 */
export const logStepStats = (message: ThreadMessageLike): void => {
  const records = readStepRecords(message);
  const last = records[records.length - 1];
  if (!last) return;
  const raw = last.stats?.raw;
  if (raw === undefined) logger.debug(`[usage] ${formatStepRecord(last)}`);
  else logger.debug(`[usage] ${formatStepRecord(last)}`, raw);
};
