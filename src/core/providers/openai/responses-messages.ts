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
import { OPENAI_PROGRAM_PROVIDER } from "./programmatic-tools";
import {
  allowsProgrammaticCalls,
  readCallReasoning,
  readProgramCaller,
  readProgramData,
} from "../../../shared/programmatic-tools";
import {
  isDeferredTool,
  readFoundToolNames,
  readToolSearchData,
} from "../../../shared/tool-search";
import { OPENAI_TOOL_SEARCH_PROVIDER } from "./tool-search";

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

/** What {@link splitAssistantMessage} knows about the request. */
type SplitContext = {
  /** The tools the request defers, by name. */
  deferred: ReadonlyMap<string, TMCPItem>;
  /**
   * Names the `tool_search_output` items sent so far have loaded. Shared
   * by the messages of one request and filled as they are converted.
   */
  loaded: Set<string>;
  /** Whether the request carries the hosted programs tool. */
  programsEnabled: boolean;
  /** Whether this is the message the request resumes. */
  isLast: boolean;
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
  { deferred, loaded, programsEnabled, isLast }: SplitContext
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

  const programs = replayablePrograms(message.content, programsEnabled, isLast);
  // The output of the program whose calls are being replayed. It goes out
  // after the last of them, where the API put it.
  let programOutput: ResponseInputItem | undefined;
  let programOutputReasoning: ResponseInputItem[] = [];
  // Reasoning of a search this request leaves out, for the next program.
  const carriedReasoning: ResponseInputItem[] = [];
  const closeProgram = () => {
    if (programOutput) items.push(...programOutputReasoning, programOutput);
    programOutput = undefined;
    programOutputReasoning = [];
  };

  for (const part of message.content) {
    if (part.type === "text") {
      if (part.text.length > 0) closeProgram();
      assistantText += part.text;
      continue;
    }

    if (part.type === "reasoning") {
      // Drop — see function-level comment.
      continue;
    }

    if (part.type !== "tool-call") continue;

    flushText();

    const search = readToolSearchData(part);
    if (search) {
      closeProgram();
      // Sent back only to the API that ran it, finished, and while the
      // request still carries the search tool. Otherwise it is left out:
      // the calls of the tools it found speak for themselves.
      const reasoning =
        search.provider === OPENAI_TOOL_SEARCH_PROVIDER
          ? ((search.reasoning ?? []) as ResponseInputItem[])
          : [];
      if (
        search.provider !== OPENAI_TOOL_SEARCH_PROVIDER ||
        deferred.size === 0 ||
        part.result === undefined ||
        part.result === null ||
        part.isError
      ) {
        // A program further on may still be tied to this reasoning.
        carriedReasoning.push(...reasoning);
        continue;
      }
      items.push(...reasoning);
      // The API ran the search itself, so neither item has a call id.
      items.push({
        type: "tool_search_call",
        call_id: null,
        execution: "server",
        status: "completed",
        arguments: part.args ?? parseArguments(part.argsText),
      });
      items.push({
        type: "tool_search_output",
        call_id: null,
        execution: "server",
        status: "completed",
        // Only what the request still defers: a tool disabled or
        // disconnected since the search must not come back as callable.
        tools: readFoundToolNames(part.result).flatMap((name) => {
          const tool = deferred.get(name);
          if (!tool) return [];
          loaded.add(name);
          return [toFunctionTool(tool)];
        }),
      });
      continue;
    }

    const program = readProgramData(part);
    if (program) {
      closeProgram();
      // A program this request cannot replay is left out; its calls
      // below then go back as calls the model made itself.
      if (!part.toolCallId || !programs.has(part.toolCallId)) continue;
      // The reasoning the program came out of goes back in front of it,
      // as it came: the API refuses the program without it.
      items.push(
        ...carriedReasoning.splice(0),
        ...((program.reasoning ?? []) as ResponseInputItem[])
      );
      items.push({
        type: "program",
        id: program.id ?? "",
        call_id: part.toolCallId,
        code: readProgramCode(part.args),
        fingerprint: program.fingerprint ?? "",
      });
      if (program.outputId) {
        programOutputReasoning = (program.outputReasoning ??
          []) as ResponseInputItem[];
        programOutput = {
          type: "program_output",
          id: program.outputId,
          call_id: part.toolCallId,
          result: typeof part.result === "string" ? part.result : "",
          status: part.isError ? "incomplete" : "completed",
        };
      }
      continue;
    }

    const programCaller = readProgramCaller(part);
    // The service resumes a program by the caller its calls carry back.
    const caller =
      programCaller !== undefined && programs.has(programCaller)
        ? { caller: { type: "program" as const, caller_id: programCaller } }
        : undefined;
    if (!caller) closeProgram();

    const callId = part.toolCallId ?? generateFallbackCallId();
    const namespace = readCallNamespace(part);

    if (caller) {
      items.push(...(readCallReasoning(part) as ResponseInputItem[]));
    }
    items.push({
      type: "function_call",
      call_id: callId,
      name: part.toolName,
      arguments: part.argsText ?? "",
      // The API files a call of a function its search loaded under a
      // namespace, kept on the part as it came. It goes back only while
      // a search output of this request loads that function: a call made
      // while the tool was still sent up front was a plain one.
      ...(namespace && loaded.has(part.toolName) ? { namespace } : {}),
      ...caller,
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
        ...caller,
      });
      // output is a string in this SDK: images follow as a user item.
      // Not inside a program: it reads text only, and a user item would
      // split its calls from its output.
      if (images.length > 0 && !caller) {
        items.push({
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Image(s) returned by the tool "${part.toolName}":`,
            },
            ...images.map((img): ResponseInputContent => ({
              type: "input_image",
              image_url: img.dataUrl,
              detail: "high",
            })),
          ],
        });
      }
    }
  }
  closeProgram();
  flushText();

  return items;
};

type AssistantParts = Exclude<ThreadMessageLike["content"], string>;

/**
 * Call ids of the programs of one message this request can send back:
 * run by this API, with the hosted tool still in the request, and either
 * finished or still running with at least one call answered — the state
 * the service resumes it from. A program the engine closed without an
 * output (`closeUnfinishedPrograms`) is left out: its item would go back
 * with nothing after it.
 *
 * A program runs only in the message the request resumes, the last one.
 * Anywhere earlier a program without an output is one the thread moved
 * on from (a tab closed while its tool ran), and sent back as running it
 * would leave every later request with a program that never ends.
 */
const replayablePrograms = (
  content: AssistantParts,
  enabled: boolean,
  live: boolean
): ReadonlySet<string> => {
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
    if (program?.provider !== OPENAI_PROGRAM_PROVIDER) continue;
    const callId = (part as { toolCallId?: string }).toolCallId;
    if (!callId || !program.id || !program.fingerprint) continue;
    const running = live && (part as { result?: unknown }).result === undefined;
    if (program.outputId || (running && answered.has(callId))) ids.add(callId);
  }
  return ids;
};

const readProgramCode = (args: unknown): string => {
  const code = (args as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : "";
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
 *   them, the searches the API ran are replayed as `tool_search_call` /
 *   `tool_search_output` items; with one a program may call, stored
 *   programs are replayed as `program` / `program_output` items.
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
  const programsEnabled = tools.some(allowsProgrammaticCalls);
  const loaded = new Set<string>();

  messages.forEach((message, index) => {
    if (message.role === "user" || message.role === "system") {
      const role =
        message.role === "system" && downgradeSystem ? "user" : message.role;
      result.push({
        role,
        content: convertUserContent(message.content),
      } as ResponseInputItem);
      return;
    }

    result.push(
      ...splitAssistantMessage(message, {
        deferred,
        loaded,
        programsEnabled,
        isLast: index === messages.length - 1,
      })
    );
  });

  return result;
};

/** The namespace the API filed a stored function call under. */
const readCallNamespace = (part: unknown): string | undefined => {
  const artifact = (part as { artifact?: unknown }).artifact;
  const namespace = (artifact as { namespace?: unknown } | null | undefined)
    ?.namespace;
  return typeof namespace === "string" && namespace ? namespace : undefined;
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
  ...(allowsProgrammaticCalls(tool)
    ? { allowed_callers: ["direct", "programmatic"] as const }
    : {}),
});

/**
 * Convert MCP tool descriptors into Responses API tools. Unlike Chat
 * Completions, Responses tools are flat — no `function:` wrapping.
 *
 * With deferred tools in the list (see `shared/tool-search`), they go
 * out with `defer_loading: true` and the hosted `tool_search` tool joins
 * the list: the model searches through it, and the API loads the found
 * definitions itself (see {@link convertMessagesToResponses} for how a
 * stored search is sent back).
 *
 * With a tool a program may call (see `shared/programmatic-tools`), the
 * hosted `programmatic_tool_calling` tool joins the list: the model then
 * writes JavaScript the API runs, and that code calls those tools.
 *
 * @param tools - The tools of the request.
 * @returns The `tools` of a `responses.create` call.
 * @see https://developers.openai.com/api/docs/guides/tools-tool-search
 * @see https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling
 */
export const convertToolsToResponses = (tools: TMCPItem[]): Tool[] => {
  const converted: Tool[] = tools.map(toFunctionTool);
  // Last, with the programs tool: every other tool keeps its place in the
  // cached prefix.
  if (tools.some(isDeferredTool)) {
    converted.push({ type: "tool_search" });
  }
  if (tools.some(allowsProgrammaticCalls)) {
    converted.push({ type: "programmatic_tool_calling" });
  }
  return converted;
};
