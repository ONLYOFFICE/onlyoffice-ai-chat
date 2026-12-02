import type { ThreadMessageLike } from "@assistant-ui/react";
import type {
  FunctionTool,
  ResponseInputContent,
  ResponseInputItem,
  Tool,
} from "openai/resources/responses/responses";
import { parseGuardedImageDataUrl } from "../../../shared/image-data-url";
import type { TMCPItem } from "../../../shared/mcp-item";
import { splitToolResultImages } from "../../../shared/mcp-result";
import {
  isDeferredTool,
  readFoundToolNames,
  SEARCH_TOOLS_TOOL,
} from "../../../shared/tool-search";

/**
 * Produce a unique fallback tool-call identifier when a tool-call part
 * arrives without one. Mirrors {@link generateFallbackToolCallId} in
 * `messages.ts` — Responses API requires non-empty `call_id`s to thread
 * arguments back to their outputs.
 */
const generateFallbackCallId = (): string => crypto.randomUUID();

/**
 * Convert a user/system content payload into Responses API content parts:
 * `input_text` / `input_image` / `input_file`. File parts are still
 * serialized as text (same shape as chat.completions [messages.ts:42-52])
 * because OpenAI's Responses input_file expects a real file_id, not raw
 * base64 — keeping the JSON-in-text encoding preserves backward
 * compatibility with how the library already ships file contents.
 */
const convertUserContent = (
  content: ThreadMessageLike["content"]
): string | ResponseInputContent[] => {
  if (typeof content === "string") return content;

  return content.map((part): ResponseInputContent => {
    if (part.type === "text") {
      return { type: "input_text", text: part.text };
    }

    if (part.type === "file") {
      let meta: { path?: string };
      try {
        meta = JSON.parse(part.mimeType);
      } catch {
        meta = { path: part.mimeType };
      }
      return {
        type: "input_text",
        text: JSON.stringify({
          file_data: part.data,
          filename: meta.path,
          file_id: meta.path,
        }),
      };
    }

    if (part.type === "image") {
      // Only forward inlined base64 data URLs — a leftover ref or an
      // http(s) URL sent as `input_image.image_url` can't be read by the
      // model, so drop it to an empty text part.
      if (!parseGuardedImageDataUrl(part.image)) {
        return { type: "input_text", text: "" };
      }
      return {
        type: "input_image",
        image_url: part.image,
        // Mirrors the chat-completions converter: explicit "high" so no
        // backend falls back to the original-size image.
        detail: "high",
      };
    }

    return { type: "input_text", text: "" };
  });
};

/**
 * Walk an assistant `ThreadMessageLike` and split it into Responses API
 * input items: assistant text messages and `function_call` items, each
 * call followed by its `function_call_output` when the result already
 * exists. Reasoning parts from history are
 * intentionally dropped — OpenAI's Responses API does not require prior
 * reasoning summaries to be replayed, and including them adds noise.
 */
const splitAssistantMessage = (
  message: ThreadMessageLike,
  deferred: ReadonlyMap<string, TMCPItem>
): ResponseInputItem[] => {
  const items: ResponseInputItem[] = [];

  if (typeof message.content === "string") {
    if (message.content.length > 0) {
      items.push({
        role: "assistant",
        content: message.content,
      });
    }
    return items;
  }

  // stream order: a call appended later never changes the items already sent
  let assistantText = "";
  const flushText = () => {
    if (assistantText.length > 0) {
      items.push({ role: "assistant", content: assistantText });
    }
    assistantText = "";
  };

  for (const part of message.content) {
    if (part.type === "text") {
      assistantText += part.text;
      continue;
    }

    if (part.type === "reasoning") {
      // Drop — see function-level comment.
      continue;
    }

    if (part.type !== "tool-call") continue;

    flushText();
    const callId = part.toolCallId ?? generateFallbackCallId();

    // While the request defers tools, `search_tools` is the client-run
    // `tool_search` tool, and its call and result have item types of
    // their own: the output is what loads the found definitions.
    if (part.toolName === SEARCH_TOOLS_TOOL && deferred.size > 0) {
      items.push({
        type: "tool_search_call",
        call_id: callId,
        execution: "client",
        status: "completed",
        arguments: part.args ?? parseArguments(part.argsText),
      });
      if (part.result !== undefined && part.result !== null) {
        items.push({
          type: "tool_search_output",
          call_id: callId,
          execution: "client",
          status: "completed",
          // Only what the request still defers: a tool disabled or
          // disconnected since the search must not come back as callable.
          tools: readFoundToolNames(part.result).flatMap((name) => {
            const tool = deferred.get(name);
            return tool ? [toFunctionTool(tool)] : [];
          }),
        });
      }
      continue;
    }

    items.push({
      type: "function_call",
      call_id: callId,
      name: part.toolName,
      arguments: part.argsText ?? "",
      // the API files a loaded top-level function under its own name
      ...(deferred.has(part.toolName) ? { namespace: part.toolName } : {}),
    });

    if (part.result !== undefined && part.result !== null) {
      const raw =
        typeof part.result === "string"
          ? part.result
          : JSON.stringify(part.result);
      const { text: output, images } = splitToolResultImages(raw);
      items.push({
        type: "function_call_output",
        call_id: callId,
        output,
      });
      // output is a string in this SDK: images follow as a user item
      if (images.length > 0) {
        items.push({
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Image(s) returned by the tool "${part.toolName}":`,
            },
            ...images.map(
              (img): ResponseInputContent => ({
                type: "input_image",
                image_url: img.dataUrl,
                detail: "high",
              })
            ),
          ],
        });
      }
    }
  }
  flushText();

  return items;
};

/**
 * Convert the thread's message array into the Responses API `input[]`
 * shape. The system prompt is **not** included here — Responses passes
 * it via the top-level `instructions` field, kept separate so it can be
 * swapped between turns without rewriting history.
 *
 * @param messages - The thread as a flat array of `ThreadMessageLike`.
 * @param downgradeSystem - When `true`, mid-conversation `system`
 *   messages are converted to `user` (matches the chat-completions
 *   behavior; preserved here for symmetry but unlikely to be needed
 *   against api.openai.com).
 * @param tools - The tools of the request. With deferred ones among
 *   them, `search_tools` calls are replayed as `tool_search_call` /
 *   `tool_search_output` items.
 */
export const convertMessagesToResponses = (
  messages: ThreadMessageLike[],
  downgradeSystem = false,
  tools: TMCPItem[] = []
): ResponseInputItem[] => {
  const result: ResponseInputItem[] = [];
  const deferred = new Map(
    tools.filter(isDeferredTool).map((tool) => [tool.name, tool])
  );

  for (const message of messages) {
    if (message.role === "user" || message.role === "system") {
      const role =
        message.role === "system" && downgradeSystem ? "user" : message.role;
      result.push({
        role,
        content: convertUserContent(message.content),
      } as ResponseInputItem);
      continue;
    }

    result.push(...splitAssistantMessage(message, deferred));
  }

  return result;
};

/** The arguments of a stored call that carries them as text only. */
const parseArguments = (argsText: string | undefined): unknown => {
  try {
    return JSON.parse(argsText || "{}");
  } catch {
    return {};
  }
};

const toFunctionTool = (tool: TMCPItem): FunctionTool => ({
  type: "function",
  name: tool.name,
  description: tool.description,
  parameters: { ...tool.inputSchema },
  // Responses tools default to strict, which most MCP schemas can't meet
  strict: tool.strict === true,
  ...(tool.deferLoading ? { defer_loading: true } : {}),
});

/**
 * Convert MCP tool descriptors into Responses API tools. Unlike Chat
 * Completions, Responses tools are flat — no `function:` wrapping.
 *
 * With deferred tools in the list (see `shared/tool-search`), they are
 * left out of the request altogether and `search_tools` goes out as the
 * client-run `tool_search` tool: the model asks for tools through it, the
 * engine runs the search, and the found definitions travel back in a
 * `tool_search_output` item (see {@link convertMessagesToResponses}).
 *
 * @param tools - The tools of the request.
 * @returns The `tools` of a `responses.create` call.
 * @see https://developers.openai.com/api/docs/guides/tools-tool-search
 */
export const convertToolsToResponses = (tools: TMCPItem[]): Tool[] => {
  if (!tools.some(isDeferredTool)) return tools.map(toFunctionTool);
  const converted: Tool[] = [];
  for (const tool of tools) {
    if (isDeferredTool(tool)) continue;
    if (tool.name === SEARCH_TOOLS_TOOL) {
      converted.push({
        type: "tool_search",
        execution: "client",
        description: tool.description,
        parameters: { ...tool.inputSchema },
      });
      continue;
    }
    converted.push(toFunctionTool(tool));
  }
  return converted;
};
