import type { ThreadMessageLike } from "@assistant-ui/react";
import type { SendMessageResult } from "../../../shared/send-message-args";
import { collectRefIds } from "../../actions/attachment-resolution";

/**
 * Key under `metadata.custom` that carries an assistant reply's earlier
 * (or, after a switch, later) versions — see {@link ReplyVersionsCustom}.
 */
export const REPLY_VERSIONS_KEY = "replyVersions";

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
 * Whether a reply is worth keeping as a version when Regenerate replaces
 * it. An errored reply is what Retry exists to throw away, an empty one
 * (stopped before the first token) has nothing to show, and one paused on
 * an unresolved tool call would come back with a call that never
 * resolves — none of them earns an arrow.
 *
 * @param message - The reply about to be replaced.
 */
export function isArchivableReply(message: ThreadMessageLike): boolean {
  const status = message.status as
    | { type?: string; reason?: string }
    | undefined;
  if (status?.type === "incomplete" && status.reason === "error") return false;
  const content = message.content;
  if (typeof content === "string") return content.trim().length > 0;
  if (!Array.isArray(content) || content.length === 0) return false;
  let hasContent = false;
  for (const part of content) {
    if (part.type === "tool-call") {
      if (part.result === undefined) return false;
      hasContent = true;
    } else if (part.type === "text" || part.type === "reasoning") {
      if (part.text.trim().length > 0) hasContent = true;
    } else {
      hasContent = true;
    }
  }
  return hasContent;
}

/**
 * The bookkeeping a regenerated reply starts with: every version of the
 * reply it replaces — the replaced one included when
 * {@link isArchivableReply} allows — with the new reply appended as the
 * newest and active version.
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
  const others = view ? [...view.versions] : [toVersion(replaced)];
  const activeIndex = view ? view.index : 0;
  if (!isArchivableReply(replaced)) others.splice(activeIndex, 1);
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
  const next: ThreadMessageLike = {
    ...(message.id !== undefined ? { id: message.id } : {}),
    ...(message.createdAt !== undefined
      ? { createdAt: message.createdAt }
      : {}),
    role: message.role,
    content: chosen.content,
    ...(chosen.status ? { status: chosen.status } : {}),
    ...(chosen.metadata ? { metadata: chosen.metadata } : {}),
  };
  return withReplyVersions(next, { index: target, others });
}

/**
 * Attachment ids the reply's versions point at: file / image refs, MCP
 * image blocks inside tool results, and the `{ data: { ref } }` envelope a
 * generated image is persisted as. Regenerate re-homes these onto the new
 * reply before deleting the old one, whose delete would otherwise cascade
 * them away and leave the kept versions with broken images.
 *
 * @param message - The reply about to be replaced.
 */
export function collectReplyVersionRefIds(
  message: ThreadMessageLike
): string[] {
  const view = getReplyVersions(message);
  const versions = view ? view.versions : [toVersion(message)];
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
