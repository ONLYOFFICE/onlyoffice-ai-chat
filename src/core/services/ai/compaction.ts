import type { ThreadMessageLike } from "@assistant-ui/react";
import logger from "../../../shared/logger";
import { compactHistory, compactionMetaOf } from "../../actions/compaction";
import type { ActionArgs } from "../../actions/types";
import { getContextWindow } from "../../providers";
import type { StorageAdapter } from "../../storage";
import type { ChatEvent, CompactionOptions } from "./types";

/** The compaction defaults — see {@link CompactionOptions}. */
export const DEFAULT_COMPACTION: Required<
  Omit<CompactionOptions, "profileId">
> = {
  enabled: true,
  threshold: 0.8,
  keepRecent: 4,
  defaultContextWindow: 128_000,
};

/** The options with every default applied. */
export type ResolvedCompactionOptions = typeof DEFAULT_COMPACTION &
  Pick<CompactionOptions, "profileId">;

/**
 * Resolve the engine's `compaction` dep (static or lazy) into a complete
 * option set. Out-of-range values fall back to the default rather than
 * disabling compaction silently: a threshold of `0` or `2` is a mistake,
 * not a request.
 *
 * @param value - `AIEngineDeps.compaction` as the host passed it.
 * @returns The options with defaults applied.
 */
export function resolveCompactionOptions(
  value: CompactionOptions | (() => CompactionOptions) | undefined
): ResolvedCompactionOptions {
  const raw = typeof value === "function" ? value() : (value ?? {});
  const threshold =
    typeof raw.threshold === "number" && raw.threshold > 0 && raw.threshold <= 1
      ? raw.threshold
      : DEFAULT_COMPACTION.threshold;
  const keepRecent =
    typeof raw.keepRecent === "number" && raw.keepRecent >= 0
      ? Math.floor(raw.keepRecent)
      : DEFAULT_COMPACTION.keepRecent;
  const defaultContextWindow =
    typeof raw.defaultContextWindow === "number" && raw.defaultContextWindow > 0
      ? raw.defaultContextWindow
      : DEFAULT_COMPACTION.defaultContextWindow;
  return {
    enabled: raw.enabled !== false,
    threshold,
    keepRecent,
    defaultContextWindow,
    ...(raw.profileId ? { profileId: raw.profileId } : {}),
  };
}

/**
 * The context window a request for `profile` is measured against: the
 * profile's own figure, else the id-based table (through `basedOn` for an
 * external profile), else the configured default.
 */
export function resolveContextWindow(
  profile: ActionArgs["profile"],
  options: Pick<ResolvedCompactionOptions, "defaultContextWindow">
): number {
  if (typeof profile.contextWindow === "number" && profile.contextWindow > 0) {
    return profile.contextWindow;
  }
  const type =
    profile.providerType === "external" && profile.basedOn
      ? profile.basedOn
      : profile.providerType;
  return (
    getContextWindow(type, profile.modelId) ?? options.defaultContextWindow
  );
}

/** What {@link compactThread} needs from the round. */
export type CompactThreadContext = {
  storage: StorageAdapter;
  threadId: string;
  /** The round's action arguments, minus the history. */
  actionArgs: Omit<ActionArgs, "messages">;
  /** The request history the round would send, already cut at an earlier summary. */
  messages: ThreadMessageLike[];
  /**
   * The round's new user message (attachments inline where they could be
   * read): counted in the request size, never folded. See
   * `CompactionParams.pending`.
   */
  pending?: ThreadMessageLike[];
  /**
   * The transport for a profile — the engine's `pickFetch`. A summary
   * profile other than the thread's (`options.profileId`) may need another
   * transport than the one in `actionArgs.fetch`: an external profile its
   * `externalFetch`, a `useProxy` one the proxy.
   */
  pickFetch?: (profile: ActionArgs["profile"]) => ActionArgs["fetch"];
  options: ResolvedCompactionOptions;
};

/**
 * Run the compaction decision for one round and persist the outcome: when
 * the history is past the threshold, the summary is written to the thread
 * and returned together with the `context-compacted` event and the history
 * to send instead. Otherwise the history comes back untouched and there is
 * no event.
 *
 * Never throws: a summary request that fails (an unreachable provider, a
 * refused prompt, a storage write that errors) is logged and the round
 * goes ahead on the full history, which is what would have happened
 * without compaction.
 *
 * @param ctx - The round.
 * @returns The history to send, plus the event when a summary was made.
 */
export async function compactThread(
  ctx: CompactThreadContext
): Promise<{ messages: ThreadMessageLike[]; event?: ChatEvent }> {
  const { options } = ctx;
  if (!options.enabled || ctx.messages.length === 0) {
    return { messages: ctx.messages };
  }

  try {
    // The window belongs to the model that receives the chat request — the
    // thread's profile — even when another profile writes the summary.
    const contextWindow = resolveContextWindow(ctx.actionArgs.profile, options);
    let profile = ctx.actionArgs.profile;
    let fetch = ctx.actionArgs.fetch;
    let summaryContextWindow: number | undefined;
    if (options.profileId) {
      const other = await ctx.storage.profiles.readById(options.profileId);
      if (other) {
        profile = other;
        // The summary model has its own transport and its own window.
        if (ctx.pickFetch) fetch = ctx.pickFetch(other);
        summaryContextWindow = resolveContextWindow(other, options);
      } else {
        logger.warn(
          `[compaction] summary profile ${options.profileId} not found, using the thread's profile`
        );
      }
    }
    const result = await compactHistory(
      {
        ...ctx.actionArgs,
        profile,
        fetch,
        messages: ctx.messages,
        // The chat round's prompt override (host instructions, tool notes,
        // the skills index) is about answering, not about recapping.
        prompt: undefined,
        tools: undefined,
      },
      {
        contextWindow,
        threshold: options.threshold,
        keepRecent: options.keepRecent,
        pending: ctx.pending,
        summaryContextWindow,
      }
    );
    if (!result) return { messages: ctx.messages };

    const stored = await ctx.storage.messages.create(
      ctx.threadId,
      result.summary
    );
    const messageId = stored.id ?? "";
    const covered = compactionMetaOf(result.summary)?.coveredCount ?? 0;
    logger.info(
      `[compaction] thread ${ctx.threadId}: ${covered} messages folded at ~${result.estimatedTokens} of ${contextWindow} tokens`
    );
    return {
      messages: [stored, ...result.messages.slice(1)],
      event: {
        type: "context-compacted",
        threadId: ctx.threadId,
        message: stored,
        messageId,
      },
    };
  } catch (e) {
    logger.error(`[compaction] failed for thread ${ctx.threadId}`, e);
    return { messages: ctx.messages };
  }
}
