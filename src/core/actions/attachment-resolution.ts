import type { ThreadMessageLike } from "@assistant-ui/react";
import { parseImageDataUrl } from "../../shared/image-data-url";
import {
  isMcpImageBlock,
  parseMcpEnvelope,
  type McpToolResultEnvelope,
} from "../../shared/mcp-result";
import type { Attachment, AttachmentsStorage } from "../storage";

/**
 * Marker payload embedded in `mimeType` (file) or `image` (image)
 * fields of a persisted ref-block. The resolver detects the `ref`
 * key and replaces the block with the hydrated inline form before
 * the provider sees it.
 */
interface RefMeta {
  ref: string;
  title: string;
  kind: "file" | "image";
  path?: string;
  type?: number;
}

/**
 * Build a persisted file-attachment block from a draft attachment.
 * Use this from the UI instead of inlining `data: content`.
 */
export function buildFileRefBlock(att: {
  id: string;
  title: string;
  path?: string;
  type?: number;
}) {
  const meta: RefMeta = {
    ref: att.id,
    title: att.title,
    kind: "file",
    path: att.path,
    type: att.type,
  };
  return {
    type: "file" as const,
    mimeType: JSON.stringify(meta),
    data: "",
  };
}

/**
 * Build a persisted image-attachment block from a draft attachment.
 * Use this from the UI instead of inlining `image: base64`.
 */
export function buildImageRefBlock(att: { id: string; title: string }) {
  const meta: RefMeta = {
    ref: att.id,
    title: att.title,
    kind: "image",
  };
  return {
    type: "image" as const,
    image: JSON.stringify(meta),
    name: att.title,
  };
}

/**
 * Try to parse a JSON-encoded {@link RefMeta} marker. Returns `null`
 * if the input doesn't look like a ref — including legacy inline
 * blocks, which fall through unchanged.
 */
function parseRef(value: unknown): RefMeta | null {
  if (typeof value !== "string" || value.length === 0) return null;
  // Refs are always serialized objects starting with `{` and carrying a
  // `"ref"` key. Base64 data URLs and legacy mimeType JSON never satisfy
  // the start-with-`{` check together with the `"ref"` substring, so
  // this avoids false positives without paying for `JSON.parse` first.
  if (value[0] !== "{" || !value.includes('"ref"')) return null;
  try {
    const parsed = JSON.parse(value) as Partial<RefMeta>;
    if (
      typeof parsed?.ref === "string" &&
      typeof parsed?.title === "string" &&
      (parsed.kind === "file" || parsed.kind === "image")
    ) {
      return parsed as RefMeta;
    }
  } catch {
    /* not JSON — legacy inline block */
  }
  return null;
}

/**
 * Walk a list of `ThreadMessageLike`s, replace every ref-block with
 * its hydrated inline form (`{data: content, mimeType: JSON({path,type})}`
 * for files; `{image: base64, name: title}` for images). Legacy inline
 * blocks pass through untouched. A file stored without `content`, or an
 * image stored with a `path` but without image bytes, becomes a text block
 * carrying its path, for the model to read via a tool.
 *
 * Tool-result images are hydrated only in the current turn (after the
 * last user message); earlier ones become a short
 * `[image from an earlier tool result, not resent]` text block.
 *
 * Missing refs (deleted / orphaned attachments) collapse to a text
 * block with a `[attachment unavailable: <title>]` notice so the
 * provider doesn't choke on an empty payload.
 *
 * Issues a single batched `readManyByIds` regardless of message count.
 * The returned records may arrive in any order, contain gaps, or be
 * absent entirely — the resolver indexes them by `id` and treats every
 * unmatched ref as missing.
 */
export async function resolveAttachmentRefs(
  messages: ThreadMessageLike[],
  storage: AttachmentsStorage
): Promise<ThreadMessageLike[]> {
  const sendable = sendableToolImageRefs(messages);
  const ids = collectRefs(messages, (ref) => sendable.has(ref));

  const map = new Map<string, Attachment>();
  if (ids.length > 0) {
    const records = await storage.readManyByIds(ids);
    if (Array.isArray(records)) {
      for (const rec of records) {
        if (rec && typeof rec.id === "string") map.set(rec.id, rec);
      }
    }
  }

  return messages.map((msg) => hydrateMessage(msg, map, sendable));
}

/**
 * Refs of the tool-result images worth re-sending: those of the current
 * turn — the messages after the last user message. The model saw each image in the round that produced
 * it; re-sending screenshots with every later turn would grow the context
 * by their full size each time. The boundary is the turn rather than the
 * round so an agent loop still sees the pictures it took for the current
 * request, and so the history prefix — and the provider's prompt cache —
 * changes once per user message instead of once per round.
 */
function sendableToolImageRefs(messages: ThreadMessageLike[]): Set<string> {
  let turnStart = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "user") {
      turnStart = i + 1;
      break;
    }
  }
  const refs = new Set<string>();
  for (const msg of messages.slice(turnStart)) {
    const content = msg.content;
    if (typeof content === "string" || !Array.isArray(content)) continue;
    for (const part of content) {
      for (const ref of extractToolResultImageRefs(part)) refs.add(ref);
    }
  }
  return refs;
}

/** Every ref the messages hold, tool-result images only where `keepToolRef` allows. */
function collectRefs(
  messages: ThreadMessageLike[],
  keepToolRef: (ref: string) => boolean
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (ref: string) => {
    if (seen.has(ref)) return;
    seen.add(ref);
    ids.push(ref);
  };
  for (const msg of messages) {
    const content = msg.content;
    if (typeof content === "string" || !Array.isArray(content)) continue;
    for (const part of content) {
      const meta = extractRefFromPart(part);
      if (meta) add(meta.ref);
      for (const ref of extractToolResultImageRefs(part)) {
        if (keepToolRef(ref)) add(ref);
      }
    }
  }
  return ids;
}

/**
 * Extract ref ids from a single message's content blocks, in order
 * and de-duplicated. Used by `AIEngine.sendWithStream` to bind the
 * draft attachments to their owning message right after persistence.
 */
export function extractRefIdsFromMessage(msg: ThreadMessageLike): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const content = msg.content;
  if (typeof content === "string" || !Array.isArray(content)) return out;
  for (const part of content) {
    const meta = extractRefFromPart(part);
    if (meta && !seen.has(meta.ref)) {
      seen.add(meta.ref);
      out.push(meta.ref);
    }
  }
  return out;
}

export function collectRefIds(messages: ThreadMessageLike[]): string[] {
  return collectRefs(messages, () => true);
}

/**
 * The user's message as the title request sees it: its text, followed by
 * one `[attached file: <name>]` line per attachment, with nothing read from
 * storage. A title needs only what the message is about; hydrating it
 * shipped a whole document (or image) to the title model, which made the
 * request of a conversation started with a file so slow that it lost the
 * race with the reply and the thread stayed "New chat" until the next read
 * of the thread list.
 *
 * Both the persisted ref blocks and the legacy inline blocks are named;
 * any other part (a tool call, a data block) is left out.
 */
export function toTitleMessage(msg: ThreadMessageLike): ThreadMessageLike {
  const content = msg.content;
  if (typeof content === "string" || !Array.isArray(content)) return msg;

  const texts: string[] = [];
  const names: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const p = part as {
      type?: string;
      text?: unknown;
      name?: unknown;
      mimeType?: unknown;
    };
    if (p.type === "text") {
      if (typeof p.text === "string" && p.text.trim()) texts.push(p.text);
      continue;
    }
    if (p.type !== "file" && p.type !== "image") continue;
    const meta = extractRefFromPart(part);
    names.push(
      `[attached ${p.type}: ${meta?.title ?? inlineAttachmentName(p) ?? p.type}]`
    );
  }

  const text = [...texts, ...names].join("\n");
  return {
    ...msg,
    content: [{ type: "text", text }],
  };
}

/** Name of a legacy inline block: an image's `name`, a file's path. */
function inlineAttachmentName(part: {
  type?: string;
  name?: unknown;
  mimeType?: unknown;
}): string | null {
  if (typeof part.name === "string" && part.name.trim()) return part.name;
  if (part.type !== "file" || typeof part.mimeType !== "string") return null;
  try {
    const parsed = JSON.parse(part.mimeType) as { path?: unknown };
    if (typeof parsed?.path === "string" && parsed.path.trim()) {
      return parsed.path.split(/[\\/]/).pop() || parsed.path;
    }
  } catch {
    /* a plain MIME type names nothing */
  }
  return null;
}

/**
 * Persisted MCP tool result carrying image refs — see
 * `persistGeneratedImage`. Returns the parsed envelope and the refs it
 * holds, or `null` when the part is not a tool-call with such a result.
 */
function parseToolResultImageRefs(
  part: unknown
): { envelope: McpToolResultEnvelope; refs: string[] } | null {
  if (!part || typeof part !== "object") return null;
  const p = part as { type?: string; result?: unknown };
  if (p.type !== "tool-call" || typeof p.result !== "string") return null;
  // Persisted image blocks carry `"ref"`; a result without it has nothing
  // to hydrate, so skip the JSON.parse.
  if (!p.result.includes('"ref"')) return null;
  const envelope = parseMcpEnvelope(p.result);
  if (!envelope) return null;
  const refs: string[] = [];
  for (const block of envelope.content ?? []) {
    if (isMcpImageBlock(block) && typeof block.ref === "string") {
      refs.push(block.ref);
    }
  }
  return refs.length ? { envelope, refs } : null;
}

function extractToolResultImageRefs(part: unknown): string[] {
  return parseToolResultImageRefs(part)?.refs ?? [];
}

/** Stands in for a tool-result image that is not re-sent. */
const EARLIER_IMAGE_TEXT = "[image from an earlier tool result, not resent]";

/**
 * Hydrate the image refs inside a tool-call part's MCP result back to
 * the wire form (`{ type: "image", data: <raw base64>, mimeType }`) so
 * the provider converters can attach the picture to the tool result.
 * A missing attachment collapses to a `[image unavailable]` text block.
 * Parts without image refs are returned unchanged.
 */
function hydrateToolResultImages(
  part: unknown,
  map: Map<string, Attachment>,
  sendable: Set<string>
): unknown {
  const parsed = parseToolResultImageRefs(part);
  if (!parsed) return part;
  const content = (parsed.envelope.content ?? []).map((block) => {
    if (!isMcpImageBlock(block) || typeof block.ref !== "string") return block;
    if (!sendable.has(block.ref)) {
      return { type: "text", text: EARLIER_IMAGE_TEXT };
    }
    const rec = map.get(block.ref);
    const dataUrl = rec?.base64 ? parseImageDataUrl(rec.base64) : null;
    if (!rec?.base64) {
      return { type: "text", text: "[image unavailable]" };
    }
    return {
      type: "image",
      data: dataUrl ? dataUrl.base64 : rec.base64,
      mimeType: dataUrl?.mimeType ?? block.mimeType ?? "image/png",
    };
  });
  return {
    ...(part as object),
    result: JSON.stringify({ ...parsed.envelope, content }),
  };
}

function extractRefFromPart(part: unknown): RefMeta | null {
  if (!part || typeof part !== "object") return null;
  const p = part as { type?: string; mimeType?: unknown; image?: unknown };
  if (p.type === "file") return parseRef(p.mimeType);
  if (p.type === "image") return parseRef(p.image);
  return null;
}

function hydrateMessage(
  msg: ThreadMessageLike,
  map: Map<string, Attachment>,
  sendable: Set<string>
): ThreadMessageLike {
  const content = msg.content;
  if (typeof content === "string" || !Array.isArray(content)) return msg;

  const next = content.map((part) => {
    const meta = extractRefFromPart(part);
    if (!meta) return hydrateToolResultImages(part, map, sendable);
    const rec = map.get(meta.ref);
    if (!rec) return makeUnavailableBlock(meta.title);
    return meta.kind === "file"
      ? hydrateFileBlock(rec, meta)
      : hydrateImageBlock(rec, meta);
  });

  return { ...msg, content: next as ThreadMessageLike["content"] };
}

function hydrateFileBlock(rec: Attachment, meta: RefMeta) {
  const path = rec.path ?? meta.path ?? rec.title;
  // Path-only attachment: the content is never read on attach, so the
  // model gets the path and reads the file through an integrator tool.
  if (!rec.content) return makePathOnlyBlock(rec.title ?? meta.title, path);
  return {
    type: "file" as const,
    mimeType: JSON.stringify({
      path,
      type: rec.type ?? meta.type ?? 0,
    }),
    data: rec.content,
  };
}

function makePathOnlyBlock(
  title: string,
  path: string,
  kind: "file" | "image" = "file"
) {
  return {
    type: "text" as const,
    text:
      `[attached ${kind}: ${title}]\n` +
      `Path: ${path}\n` +
      "The file content is not included. Use an available tool to read it from this path when it is needed to answer.",
  };
}

function hydrateImageBlock(rec: Attachment, meta: RefMeta) {
  const path = rec.path ?? meta.path;
  // An image with a path and usable bytes goes to the model as a picture.
  // The path-only block of 0.6.43 assumed a host tool would read the image
  // from the path, but no host registers one that returns pixels: the
  // model called a text tool on it and got an error (Bug 84454). A record
  // carrying a real `data:image/*` URL — DocSpace inlines the file, a
  // desktop host returns `readImage(path)` — is sent as the image. Nothing
  // on the record tells a chip thumbnail from the full file, so the bytes
  // are preferred either way: a vision model reading a preview beats a text
  // tool failing on a JPG. The path block remains for an image without
  // bytes (no `readImage`, or a presigned URL that could not be inlined).
  if (path && !isUsableImageData(rec.base64)) {
    return makePathOnlyBlock(rec.title ?? meta.title, path, "image");
  }
  return {
    type: "image" as const,
    image: rec.base64 ?? "",
    name: rec.title ?? meta.title,
  };
}

/** A non-empty `data:image/*;base64,…` URL a vision model can consume. */
function isUsableImageData(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parsed = parseImageDataUrl(value);
  return parsed !== null && /^image\//i.test(parsed.mimeType);
}

function makeUnavailableBlock(title: string) {
  return {
    type: "text" as const,
    text: `[attachment unavailable: ${title}]`,
  };
}
