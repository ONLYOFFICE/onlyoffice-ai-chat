import type {
  ContentBlockParam,
  MessageParam,
  ServerToolUseBlockParam,
  ToolResultBlockParam,
  ToolSearchToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/index.mjs";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { parseGuardedImageDataUrl } from "../../../shared/image-data-url";
import { splitToolResultImages } from "../../../shared/mcp-result";
import {
  readToolSearchData,
  type ToolSearchData,
} from "../../../shared/tool-search";
import { readToolsAdded } from "../../../shared/tools-added";
import {
  readProgramCaller,
  readProgramData,
} from "../../../shared/programmatic-tools";
import {
  ANTHROPIC_PROGRAM_PROVIDER,
  CODE_EXECUTION_TOOL_NAME,
  CODE_EXECUTION_TOOL_TYPE,
} from "./programmatic-tools";
import { isThinkingSignature } from "./signature";
import {
  ANTHROPIC_TOOL_SEARCH_PROVIDER,
  TOOL_SEARCH_TOOL_NAME,
} from "./tool-search";

type ImageMimeType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

const MIME_TYPE_MAP: Record<string, ImageMimeType> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/gif": "image/gif",
  "image/webp": "image/webp",
};

const DEFAULT_MIME_TYPE: ImageMimeType = "image/jpeg";

/** Normalize an arbitrary mime string to one Anthropic accepts. */
const toValidMimeType = (mimeType: string): ImageMimeType =>
  MIME_TYPE_MAP[mimeType] ?? DEFAULT_MIME_TYPE;

/**
 * Convert a base64 data URL image into Anthropic's `image` content block.
 *
 * @param imageDataUrl - `data:image/<kind>;base64,<payload>` URL.
 * @returns An Anthropic content block suitable for a user message.
 */
const convertImageToBlock = (imageDataUrl: string): ContentBlockParam => {
  const parsed = parseGuardedImageDataUrl(imageDataUrl);
  // Non-data value (empty 0-byte attachment, leftover ref, or an http(s)
  // URL) — degrade to inert text so the converter never feeds the SDK an
  // empty `data` field or a value the model cannot read.
  if (!parsed) return { type: "text", text: "" };
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: toValidMimeType(parsed.mimeType),
      data: parsed.base64,
    },
  };
};

type ContentPart = Exclude<ThreadMessageLike["content"], string>[number];

/**
 * Map a text part (or an unknown part, degraded into empty text) onto
 * Anthropic's content block format.
 */
const convertTextPart = (part: ContentPart): ContentBlockParam =>
  part.type === "text"
    ? { type: "text", text: part.text }
    : { type: "text", text: "" };

/**
 * Serialize a file part into Anthropic's `document` block with plain-text
 * media type. Unknown payloads fall back to empty text.
 */
const convertFilePart = (part: ContentPart): ContentBlockParam => {
  if (part.type !== "file") return { type: "text", text: "" };
  return {
    type: "document",
    source: {
      type: "text",
      media_type: "text/plain",
      data: part.data,
    },
    context: JSON.parse(part.mimeType).path,
  };
};

/**
 * Map an image part to Anthropic's image block. Non-image input
 * degrades into empty text so the converter never throws.
 */
const convertImagePart = (part: ContentPart): ContentBlockParam => {
  if (part.type !== "image") return { type: "text", text: "" };
  return convertImageToBlock(part.image);
};

/** Dispatcher for user-role content parts. */
const convertUserContentPart = (part: ContentPart): ContentBlockParam => {
  if (part.type === "text") return { type: "text", text: part.text };
  if (part.type === "file") return convertFilePart(part);
  if (part.type === "image") return convertImagePart(part);
  return { type: "text", text: "" };
};

/** Translate one user-role message into Anthropic's wire format. */
const convertUserMessage = (message: ThreadMessageLike): MessageParam[] => {
  const content: MessageParam["content"] =
    typeof message.content === "string"
      ? message.content
      : message.content.map(convertUserContentPart);
  return [{ role: "user", content }];
};

/**
 * Anthropic has no mid-conversation `system` role — we demote the
 * message to a user turn (the system prompt itself is set separately via
 * `messages.create(..., { system })`).
 */
const convertSystemMessage = (message: ThreadMessageLike): MessageParam[] => {
  const content: MessageParam["content"] =
    typeof message.content === "string"
      ? message.content
      : message.content.map(convertTextPart);
  return [{ role: "user", content }];
};

/**
 * Build the `content` of a `tool_result` block. A plain string result is
 * passed through. An MCP result carrying inline images (a screenshot
 * tool, a chart renderer) becomes a block list — the text envelope with
 * `[image attached]` placeholders followed by one `image` block per
 * picture, so the model actually sees what the tool returned.
 */
const convertToolResultContent = (
  result: unknown
): ToolResultBlockParam["content"] => {
  const text = typeof result === "string" ? result : JSON.stringify(result);
  const { text: body, images } = splitToolResultImages(text);
  if (images.length === 0) return body;
  return [
    { type: "text", text: body },
    ...images.map((img) => convertImageToBlock(img.dataUrl)),
  ] as ToolResultBlockParam["content"];
};

/**
 * The result of a call that made tools available, with a reference to
 * each of them after it: the API loads a referenced tool into the
 * model's context as its own tool search would, so the model can call
 * the tool without searching for it first. Only a tool the request
 * defers is referenced: the API refuses a reference to a tool missing
 * from `tools`, and a loaded one needs none.
 */
const withToolReferences = (
  content: ToolResultBlockParam["content"],
  part: unknown,
  deferred: ReadonlySet<string> | undefined
): ToolResultBlockParam["content"] => {
  if (!deferred?.size) return content;
  const names = readToolsAdded(part).filter((name) => deferred.has(name));
  if (names.length === 0) return content;
  // The API refuses a text block of whitespace alone, which a plain
  // string result may be.
  const blocks =
    typeof content === "string"
      ? content.trim()
        ? [{ type: "text" as const, text: content }]
        : []
      : (content ?? []);
  return [
    ...blocks,
    ...names.map((name) => ({
      type: "tool_reference" as const,
      tool_name: name,
    })),
  ];
};

/**
 * Whether any `tool_result` of the converted messages carries a
 * `tool_reference` block put there by {@link withToolReferences}.
 *
 * @param messages - Messages as produced by {@link convertMessages}.
 * @returns `true` when a request built from them announces a tool.
 */
export const carriesToolReferences = (messages: MessageParam[]): boolean =>
  messages.some(
    (message) =>
      Array.isArray(message.content) &&
      message.content.some(
        (block) =>
          block.type === "tool_result" &&
          Array.isArray(block.content) &&
          block.content.some((inner) => inner.type === "tool_reference")
      )
  );

/**
 * The blocks a stored tool search goes back as: the `server_tool_use`
 * the model issued and the API's result, in the assistant turn they came
 * in. Only a tool the request still defers is referenced — the API
 * refuses a reference to a tool missing from `tools`, and one disabled or
 * disconnected since the search would otherwise break every later round
 * of the thread.
 */
const convertToolSearch = (
  part: { toolCallId?: string; args?: unknown },
  search: ToolSearchData,
  deferred: ReadonlySet<string>
): ContentBlockParam[] => {
  const raw = search.raw as ToolSearchToolResultBlockParam["content"];
  const content =
    raw.type === "tool_search_tool_search_result"
      ? {
          ...raw,
          tool_references: raw.tool_references.filter((ref) =>
            deferred.has(ref.tool_name)
          ),
        }
      : raw;
  const id = part.toolCallId ?? "";
  return [
    {
      type: "server_tool_use",
      id,
      name: (search.tool ??
        TOOL_SEARCH_TOOL_NAME) as ServerToolUseBlockParam["name"],
      input: part.args || {},
    } as ServerToolUseBlockParam,
    { type: "tool_search_tool_result", tool_use_id: id, content },
  ];
};

/** Options of {@link convertMessages}. */
export type ConvertMessagesOptions = {
  /**
   * Names of the tools the request defers (`defer_loading`). With any,
   * the request carries the tool search tool, and a search the API ran
   * is sent back as it came; without, stored searches are left out.
   */
  deferredTools?: ReadonlySet<string>;
  /**
   * Whether the result of a call that made tools available names them in
   * `tool_reference` blocks (default on). `false` sends such a result as
   * it was stored: the request the provider falls back to when the API
   * refuses the blocks.
   */
  toolReferences?: boolean;
  /**
   * Whether the request lets the model call tools in parallel
   * (`SendMessageArgs.parallelToolCalls`). Only then may consecutive tool
   * calls of a stored message be one round; see `convertAssistantMessage`.
   */
  parallelToolCalls?: boolean;
  /**
   * Whether the request carries the code execution tool. Only then are
   * stored programs sent back as `server_tool_use` blocks; without it
   * they are left out and their calls go back as the model's own.
   */
  programs?: boolean;
  /**
   * Whether the last message is a turn the API paused (`stop_reason:
   * "pause_turn"`). Its unfinished program then goes back as it came,
   * with no call answered: that is what the API continues the turn from.
   */
  paused?: boolean;
};

/**
 * Ids of the programs of one message this request can send back: run by
 * this API, with the code execution tool still in the request, and either
 * finished (the API's result block is stored) or still running. A program
 * the engine closed without a result is left out: its block would go back
 * with nothing to pair it with.
 *
 * A program runs only in the message the request resumes, the last one,
 * with at least one of its calls answered or the turn paused by the API.
 * Anywhere earlier a program without a result is one the thread moved on
 * from (a tab closed while its tool ran): sent back as running it would
 * have no result block and no container, and the API would refuse every
 * later request of the thread.
 */
const replayablePrograms = (
  content: readonly ContentPart[],
  options: ConvertMessagesOptions,
  live: boolean
): ReadonlySet<string> => {
  const enabled = options.programs;
  const ids = new Set<string>();
  if (!enabled) return ids;
  const answered = new Set<string>();
  for (const part of content) {
    if (part.type !== "tool-call") continue;
    const caller = readProgramCaller(part);
    if (caller && part.result !== undefined && part.result !== null) {
      answered.add(caller);
    }
  }
  for (const part of content) {
    const program = readProgramData(part);
    if (program?.provider !== ANTHROPIC_PROGRAM_PROVIDER) continue;
    if (part.type !== "tool-call" || !part.toolCallId) continue;
    const running =
      live &&
      part.result === undefined &&
      (options.paused === true || answered.has(part.toolCallId));
    if (program.raw !== undefined || running) {
      ids.add(part.toolCallId);
    }
  }
  return ids;
};

/**
 * The `tool_result` content of a call a program made: text only. The API
 * rejects an image or any other block there, so a picture the tool
 * returned stays behind as its `[image attached]` placeholder.
 */
const convertProgramToolResult = (result: unknown): string => {
  const text = typeof result === "string" ? result : JSON.stringify(result);
  return splitToolResultImages(text).text;
};

/**
 * Translate an assistant turn, potentially splitting it into multiple
 * wire messages when tool-use blocks have attached results — Anthropic
 * expects `tool_result` blocks to arrive as a subsequent user message.
 */
const convertAssistantMessage = (
  message: ThreadMessageLike,
  options: ConvertMessagesOptions,
  isLast: boolean
): MessageParam[] => {
  const result: MessageParam[] = [];

  if (typeof message.content === "string") {
    return [{ role: "assistant", content: message.content || [] }];
  }

  let content: ContentBlockParam[] = [];
  let toolResults: ToolResultBlockParam[] = [];
  let hasToolUse = false;

  // Close the wire turn in progress: the assistant blocks, then the user
  // message that answers its tool calls. With parallel calls allowed,
  // consecutive tool calls stay in one assistant message with their results
  // in one user message — the shape the model produced when it called tools
  // in parallel, and the one Anthropic expects a parallel round to come back
  // in. Without them the model makes one call per round, and the engine
  // resumes every round into the same stored message with nothing between
  // two calls, so each call closes its own turn: grouping them would replay
  // sequential rounds as one parallel round, show a call before the result
  // it was built from, and rewrite the prefix the previous round cached.
  const flush = () => {
    if (content.length) result.push({ role: "assistant", content });
    if (toolResults.length) result.push({ role: "user", content: toolResults });
    content = [];
    toolResults = [];
    hasToolUse = false;
  };

  const programs = replayablePrograms(message.content, options, isLast);
  // The result block of the program whose calls are being replayed. It
  // opens the round after the last of them, where the API put it.
  let programResult: ContentBlockParam | undefined;
  const closeProgram = () => {
    if (!programResult) return;
    if (hasToolUse) flush();
    content.push(programResult);
    programResult = undefined;
  };

  for (const part of message.content) {
    if (part.type !== "tool-call") closeProgram();
    // Anything streamed after a tool result belongs to the next round.
    if (part.type !== "tool-call" && hasToolUse) flush();

    if (part.type === "reasoning") {
      // Only Anthropic's own thinking can go back as a `thinking` block:
      // the API verifies the signature, and reasoning streamed by another
      // provider (DeepSeek's `reasoning_content`, an OpenRouter route) has
      // none — its `parentId` is the synthetic id the OpenAI stream stamps
      // on finalized reasoning. Replaying that gets the whole request
      // rejected with `invalid "signature" in "thinking" block` when the
      // user switches a thread over to Claude (Bug 83335). Such parts are
      // dropped; the visible text and tool calls still carry the turn.
      if (isThinkingSignature(part.parentId)) {
        content.push({
          type: "thinking",
          thinking: part.text,
          signature: part.parentId,
        });
      }
      continue;
    }

    if (part.type === "text") {
      // Anthropic rejects a text block with no visible text. A stopped turn
      // can carry one: the OpenAI-compatible stream closes a reasoning
      // block with an empty text part, and a cancelled round persists that
      // shell. Dropping it keeps the turn replayable — the assistant
      // message is skipped entirely when nothing else is left (Bug 83732).
      if (part.text.trim() === "") continue;
      content.push({ type: "text", text: part.text });
      continue;
    }

    if (part.type === "tool-call") {
      const search = readToolSearchData(part);
      if (search) {
        closeProgram();
        // Sent back only to the API that ran it, finished, and while the
        // request still carries the search tool. Otherwise it is left
        // out: the calls of the tools it found speak for themselves.
        if (
          search.provider !== ANTHROPIC_TOOL_SEARCH_PROVIDER ||
          search.raw === undefined ||
          !options.deferredTools?.size
        ) {
          continue;
        }
        // The API ran the search inside the model's turn: its blocks
        // open the round after the calls already answered.
        if (hasToolUse) flush();
        content.push(...convertToolSearch(part, search, options.deferredTools));
        continue;
      }

      const program = readProgramData(part);
      if (program) {
        closeProgram();
        // A program this request cannot replay is left out; its calls
        // below then go back as calls the model made itself.
        if (!part.toolCallId || !programs.has(part.toolCallId)) continue;
        if (hasToolUse) flush();
        content.push({
          type: "server_tool_use",
          id: part.toolCallId,
          name: CODE_EXECUTION_TOOL_NAME,
          input: part.args || {},
        });
        if (program.raw !== undefined) {
          programResult = {
            type: "code_execution_tool_result",
            tool_use_id: part.toolCallId,
            content: program.raw,
          } as ContentBlockParam;
        }
        continue;
      }

      const programCaller = readProgramCaller(part);
      const caller =
        programCaller !== undefined && programs.has(programCaller)
          ? programCaller
          : undefined;
      if (!caller) closeProgram();

      if (hasToolUse && !options.parallelToolCalls) flush();
      if (part.result) {
        toolResults.push({
          type: "tool_result",
          // A program reads its calls' results as text only.
          content: caller
            ? convertProgramToolResult(part.result)
            : withToolReferences(
                convertToolResultContent(part.result),
                part,
                options.toolReferences === false
                  ? undefined
                  : options.deferredTools
              ),
          tool_use_id: part.toolCallId ?? "",
        });
      }

      content.push({
        type: "tool_use",
        id: part.toolCallId ?? "",
        name: part.toolName,
        input: part.args || {},
        // The API resumes a program by the caller its calls carry back.
        ...(caller
          ? { caller: { type: CODE_EXECUTION_TOOL_TYPE, tool_id: caller } }
          : {}),
      });
      hasToolUse = true;
    }
  }

  closeProgram();
  flush();

  return result;
};

/**
 * Convert the full thread into Anthropic's `MessageParam` array.
 *
 * Note: a single assistant `ThreadMessageLike` can expand into 1–3 wire
 * messages when it interleaves tool_use + tool_result + subsequent text.
 *
 * @param messages - The thread history + the latest turn.
 * @param options - See {@link ConvertMessagesOptions}.
 * @returns A flat array ready for `client.messages.create`.
 */
export const convertMessages = (
  messages: ThreadMessageLike[],
  options: ConvertMessagesOptions = {}
): MessageParam[] =>
  messages.flatMap((message, index) => {
    if (message.role === "user") return convertUserMessage(message);
    if (message.role === "system") return convertSystemMessage(message);
    return convertAssistantMessage(
      message,
      options,
      index === messages.length - 1
    );
  });
