import type { ThreadMessageLike } from "@assistant-ui/react";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { collectRefIds } from "../../actions/attachment-resolution";
import { isCompactionMessage } from "../../actions/compaction/history";
import { isToolCallSettled } from "./stream";

/**
 * Key under `metadata.custom` that carries an assistant reply's earlier
 * (or, after a switch, later) versions — see {@link ReplyVersionsCustom}.
 */
export const REPLY_VERSIONS_KEY = "replyVersions";

/**
 * Most versions a reply keeps, the active one included. The versions ride
 * on every write of a regenerated reply — the periodic ones while it
 * streams too, since the replaced row is gone by then and a round that
 * dies mid-stream must not take them with it — so their number is capped
 * rather than left to grow with every Regenerate. Past it, the oldest go.
 */
export const MAX_REPLY_VERSIONS = 10;

/**
 * One version of an assistant reply, as it was before Regenerate replaced
 * it: the message minus its identity (`id` / `createdAt` / `role`) and
 * minus the version bookkeeping itself. `metadata` keeps the per-version
 * fields (`steps`, `custom`) so restoring a version restores its usage
 * and markers too.
 */
export type ReplyVersion = {
  content: ThreadMessageLike["content"];
  status?: ThreadMessageLike["status"];
  metadata?: ThreadMessageLike["metadata"];
};

/**
 * What an assistant message stores in `metadata.custom.replyVersions`.
 *
 * The message's own content is always the *active* version — the one the
 * user sees and the one sent as history on the next round — so the
 * thread's linear model stays untouched and nothing else has to know
 * about versions. `others` holds every other version in chronological
 * order with a gap at `index`, the active version's position, so the
 * picker reads `index + 1` of `others.length + 1` without duplicating
 * the active content in storage.
 */
export type ReplyVersionsCustom = {
  index: number;
  others: ReplyVersion[];
};

/** The versions of a reply in display order, with the active one's position. */
export type ReplyVersionsView = {
  /** Every version, oldest first, the active one included. */
  versions: ReplyVersion[];
  /** Position of the active version in {@link ReplyVersionsView.versions}. */
  index: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The slice of a message the readers here need — rendered or stored. */
type WithCustom = {
  readonly metadata?: { readonly custom?: Record<string, unknown> };
};

/**
 * Read the version bookkeeping off a message. Tolerates a malformed value
 * (a host that rewrote `metadata.custom`) by treating it as "no versions"
 * and clamping an out-of-range index, so a bad record never hides the
 * reply itself.
 */
function readCustom(message: WithCustom): ReplyVersionsCustom | null {
  const raw = message.metadata?.custom?.[REPLY_VERSIONS_KEY];
  if (!isRecord(raw) || !Array.isArray(raw.others)) return null;
  const others = (raw.others as unknown[]).filter(
    (v): v is ReplyVersion => isRecord(v) && "content" in v
  );
  if (others.length === 0) return null;
  const index =
    typeof raw.index === "number" && Number.isInteger(raw.index)
      ? Math.min(Math.max(raw.index, 0), others.length)
      : others.length;
  return { index, others };
}

/** The message's own content as a version, its bookkeeping stripped. */
function toVersion(message: ThreadMessageLike): ReplyVersion {
  const metadata = message.metadata;
  let versionMetadata: ThreadMessageLike["metadata"] = metadata;
  if (metadata?.custom && REPLY_VERSIONS_KEY in metadata.custom) {
    const { [REPLY_VERSIONS_KEY]: dropped, ...custom } = metadata.custom;
    const { custom: replaced, ...rest } = metadata;
    void dropped;
    void replaced;
    versionMetadata =
      Object.keys(custom).length > 0 ? { ...rest, custom } : rest;
  }
  return {
    content: message.content,
    ...(message.status ? { status: message.status } : {}),
    ...(versionMetadata && Object.keys(versionMetadata).length > 0
      ? { metadata: versionMetadata }
      : {}),
  };
}

/**
 * Where the shown version sits among a reply's versions, without building
 * the list — cheap enough to run on every render of every reply.
 *
 * @param message - An assistant message, stored or as assistant-ui renders it.
 * @returns Zero-based `index` and `total`, or `null` for a single version.
 */
export function getReplyVersionPosition(
  message: WithCustom
): { index: number; total: number } | null {
  const custom = readCustom(message);
  return custom
    ? { index: custom.index, total: custom.others.length + 1 }
    : null;
}

/**
 * Every version of an assistant reply in display order, or `null` when the
 * reply has only the one it shows.
 *
 * @param message - An assistant message, as stored or as rendered.
 * @returns The ordered versions and the active one's position.
 */
export function getReplyVersions(
  message: ThreadMessageLike
): ReplyVersionsView | null {
  const custom = readCustom(message);
  if (!custom) return null;
  const versions = [...custom.others];
  versions.splice(custom.index, 0, toVersion(message));
  return { versions, index: custom.index };
}

/**
 * The reply Regenerate replaces in the turn of the user message at
 * `userIdx`: the turn's only message, compaction summaries aside. A turn
 * stored as several rows (tool hops as separate messages, as older threads
 * keep them) yields nothing — a version built from one of its rows would
 * show a tool call without the answer it led to — and is re-rolled without
 * versions. The engine and the UI both call this, so they agree on which
 * row stays until the new reply exists.
 *
 * @param messages - The thread, oldest first, as stored or as shown.
 * @param userIdx - Position of the user message being re-rolled.
 * @returns The replaced reply, or `undefined` when there is none to version.
 */
export function findReplacedReply(
  messages: readonly ThreadMessageLike[],
  userIdx: number
): ThreadMessageLike | undefined {
  let reply: ThreadMessageLike | undefined;
  for (let i = userIdx + 1; i < messages.length; i++) {
    const m = messages[i];
    if (isCompactionMessage(m)) continue;
    if (m.role === "user") break;
    if (reply || m.role !== "assistant") return undefined;
    reply = m;
  }
  return reply;
}

/**
 * Whether a reply is worth keeping as a version when Regenerate replaces
 * it. An errored reply is what Retry exists to throw away, an empty one
 * (stopped before the first token) has nothing to show, and one paused on
 * an unresolved tool call would come back with a call that never
 * resolves — none of them earns an arrow.
 *
 * @param message - The reply about to be replaced, or one of its versions.
 */
export function isArchivableReply(
  message: Pick<ThreadMessageLike, "content" | "status">
): boolean {
  const status = message.status as
    | { type?: string; reason?: string }
    | undefined;
  if (status?.type === "incomplete" && status.reason === "error") return false;
  const content = message.content;
  if (
    Array.isArray(content) &&
    content.some((part) => part.type === "tool-call" && !isToolCallSettled(part))
  ) {
    return false;
  }
  return hasReplyContent(message);
}

/**
 * Whether a reply shows anything at all: non-blank text or reasoning, or
 * any other part (a tool call, settled or not, a file, an image). The
 * opening snapshot some providers store before the first token — an empty
 * content list, or empty text — has none.
 *
 * @param message - The reply, as stored or as streamed.
 */
export function hasReplyContent(
  message: Pick<ThreadMessageLike, "content">
): boolean {
  const content = message.content;
  if (typeof content === "string") return content.trim().length > 0;
  if (!Array.isArray(content)) return false;
  return content.some((part) =>
    part.type === "text" || part.type === "reasoning"
      ? part.text.trim().length > 0
      : true
  );
}

/**
 * The bookkeeping a regenerated reply starts with: every version of the
 * reply it replaces that {@link isArchivableReply} allows, with the new
 * reply appended as the newest and active version. Every version is
 * checked, not only the one shown: an errored regeneration the user
 * stepped away from sits among the others by then, and would otherwise
 * outlive the Retry meant to throw it away.
 *
 * At most {@link MAX_REPLY_VERSIONS} versions are kept, the new one
 * included; the oldest go first, and their attachments with the old row.
 *
 * @param replaced - The reply Regenerate is about to replace, if any.
 * @returns The value for `metadata.custom.replyVersions`, or `undefined`
 *   when nothing is worth keeping and the new reply stands alone.
 */
export function versionsForRegenerate(
  replaced: ThreadMessageLike | undefined
): ReplyVersionsCustom | undefined {
  if (!replaced) return undefined;
  const view = getReplyVersions(replaced);
  const all = view ? view.versions : [toVersion(replaced)];
  const others = all
    .filter(isArchivableReply)
    .slice(-(MAX_REPLY_VERSIONS - 1));
  if (others.length === 0) return undefined;
  return { index: others.length, others };
}

/**
 * Stamp version bookkeeping onto a message, keeping the rest of its
 * `metadata.custom`. Used on every snapshot of a regenerated reply so the
 * periodic and terminal writes all carry it.
 *
 * @param message - The message to stamp.
 * @param versions - The bookkeeping from {@link versionsForRegenerate}.
 */
export function withReplyVersions(
  message: ThreadMessageLike,
  versions: ReplyVersionsCustom
): ThreadMessageLike {
  return {
    ...message,
    metadata: {
      ...message.metadata,
      custom: { ...message.metadata?.custom, [REPLY_VERSIONS_KEY]: versions },
    },
  };
}

/**
 * The message without its version bookkeeping. `processStream` sends
 * `message-delta` events through this: each delta carries the whole
 * message, and the earlier versions riding along would multiply a
 * transport's traffic by the number of chunks while the picker, hidden
 * during a round, has no use for them. Storage writes and the terminal
 * event keep the bookkeeping.
 *
 * @param message - Any message.
 * @returns The message minus `metadata.custom.replyVersions`, or the same
 *   object when it carries none.
 */
export function withoutReplyVersions(
  message: ThreadMessageLike
): ThreadMessageLike {
  const custom = message.metadata?.custom;
  if (!custom || !(REPLY_VERSIONS_KEY in custom)) return message;
  const { [REPLY_VERSIONS_KEY]: dropped, ...rest } = custom;
  void dropped;
  return { ...message, metadata: { ...message.metadata, custom: rest } };
}

/**
 * Put back the bookkeeping {@link withoutReplyVersions} took off a delta,
 * from the copy of the same message already on screen. Without it, a round
 * stopped mid-stream would be stamped "Stopped" on a delta and lose its
 * picker until a reload.
 *
 * @param shown - The message currently shown for this reply, if any.
 * @param next - The incoming snapshot of the same reply.
 * @returns `next` with `shown`'s bookkeeping, or `next` itself when the ids
 *   differ, `shown` has none, or `next` already carries its own.
 */
export function carryReplyVersions(
  shown: ThreadMessageLike | null | undefined,
  next: ThreadMessageLike
): ThreadMessageLike {
  if (!shown || shown.id === undefined || shown.id !== next.id) return next;
  const versions = shown.metadata?.custom?.[REPLY_VERSIONS_KEY];
  if (versions === undefined) return next;
  if (next.metadata?.custom && REPLY_VERSIONS_KEY in next.metadata.custom) {
    return next;
  }
  return {
    ...next,
    metadata: {
      ...next.metadata,
      custom: { ...next.metadata?.custom, [REPLY_VERSIONS_KEY]: versions },
    },
  };
}

/**
 * Stamp the version bookkeeping onto every message a provider stream
 * yields, the terminal one included, so each write `processStream` makes —
 * periodic, terminal, or the error shell of a failed round — carries the
 * versions. Later tool-call hops of the round keep them through
 * `mergeResume`, which builds on the stored message.
 *
 * @param stream - The provider stream of a regenerated round.
 * @param versions - The bookkeeping from {@link versionsForRegenerate}.
 */
export async function* stampReplyVersions(
  stream: AsyncGenerator<SendMessageResult>,
  versions: ReplyVersionsCustom
): AsyncGenerator<SendMessageResult> {
  for await (const result of stream) {
    yield "isEnd" in result
      ? {
          ...result,
          responseMessage: withReplyVersions(result.responseMessage, versions),
        }
      : withReplyVersions(result, versions);
  }
}

/**
 * Make another version of a reply the active one: its content, status and
 * metadata move onto the message (so the next round sends it as history),
 * and the version that was showing joins the others at its place. The
 * message keeps its `id`, `role` and `createdAt`.
 *
 * The chosen version comes without its token usage (`metadata.steps`).
 * Compaction trusts the newest reply's usage as the size of the prompt so
 * far when the message postdates the last summary, judged by its
 * `createdAt`; that is the newest version's date, while an older version's
 * usage was measured on the history of its own time, possibly before a
 * compaction. Without it, the size is estimated instead.
 *
 * @param message - An assistant message carrying versions.
 * @param target - Position of the version to show, as in
 *   {@link getReplyVersions}.
 * @returns The updated message, or the same object when `target` is the
 *   active version, out of range, or the message has no versions.
 */
export function selectReplyVersion(
  message: ThreadMessageLike,
  target: number
): ThreadMessageLike {
  const view = getReplyVersions(message);
  if (!view || target === view.index) return message;
  if (target < 0 || target >= view.versions.length) return message;
  const chosen = view.versions[target];
  const others = view.versions.filter((_, i) => i !== target);
  let metadata = chosen.metadata;
  if (metadata && "steps" in metadata) {
    const { steps, ...rest } = metadata;
    void steps;
    metadata = Object.keys(rest).length > 0 ? rest : undefined;
  }
  const next: ThreadMessageLike = {
    ...(message.id !== undefined ? { id: message.id } : {}),
    ...(message.createdAt !== undefined
      ? { createdAt: message.createdAt }
      : {}),
    role: message.role,
    content: chosen.content,
    ...(chosen.status ? { status: chosen.status } : {}),
    ...(metadata ? { metadata } : {}),
  };
  return withReplyVersions(next, { index: target, others });
}

/**
 * Attachment ids the given versions point at: file / image refs, MCP image
 * blocks inside tool results, and the `{ data: { ref } }` envelope a
 * generated image is persisted as. Regenerate re-homes these onto the new
 * reply before deleting the old one, whose delete would otherwise cascade
 * them away and leave the kept versions with broken images. Pass only the
 * versions kept ({@link versionsForRegenerate}): a dropped version's files
 * should go with the old row, not linger on the new one with nothing
 * pointing at them.
 *
 * @param versions - The versions the new reply keeps.
 */
export function collectReplyVersionRefIds(
  versions: readonly ReplyVersion[]
): string[] {
  const asMessages = versions.map(
    (v) => ({ role: "assistant", content: v.content }) as ThreadMessageLike
  );
  const ids = new Set(collectRefIds(asMessages));
  for (const v of versions) {
    if (!Array.isArray(v.content)) continue;
    for (const part of v.content) {
      if (part.type !== "tool-call" || typeof part.result !== "string")
        continue;
      if (!part.result.includes('"ref"')) continue;
      try {
        const parsed = JSON.parse(part.result) as { data?: { ref?: unknown } };
        if (typeof parsed?.data?.ref === "string") ids.add(parsed.data.ref);
      } catch {
        // Not JSON — a plain-text tool result; nothing to re-home.
      }
    }
  }
  return [...ids];
}
