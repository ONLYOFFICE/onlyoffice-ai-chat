import type {
  ReasoningMessagePart,
  ThreadMessageLike,
  ToolCallMessagePart,
} from "@assistant-ui/react";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import {
  RUN_PROGRAM_TOOL,
  withProgramCaller,
  withProgramData,
} from "../../../shared/programmatic-tools";
import type { SendMessageResult } from "../../../shared/send-message-args";
import {
  readToolSearchData,
  SEARCH_TOOLS_TOOL,
  toToolSearchResult,
  withToolSearchData,
} from "../../../shared/tool-search";
import { statsFromResponses, toStepUsage, withStepUsage } from "../usage";
import { OPENAI_PROGRAM_PROVIDER } from "./programmatic-tools";
import { OPENAI_TOOL_SEARCH_PROVIDER } from "./tool-search";
import {
  createEmptyResponse,
  createErrorResponse,
  createStopResponse,
  finalizeReasoning,
} from "./stream";

/**
 * Streaming iterable returned by `client.responses.create({stream:true})`.
 */
type ResponsesStream = AsyncIterable<ResponseStreamEvent>;

/**
 * Append a reasoning delta to the current response, extending the trailing
 * `reasoning` part if one exists, otherwise pushing a new one. Mirrors
 * {@link handleReasoning} in `stream.ts` — kept separate so reasoning
 * summary streams from Responses can land in the same content shape.
 */
const appendReasoning = (
  responseMessage: ThreadMessageLike,
  delta: string
): ThreadMessageLike => {
  if (!delta || !Array.isArray(responseMessage.content)) return responseMessage;

  const content = [...responseMessage.content];
  const lastPart = content[content.length - 1];

  if (!lastPart || lastPart.type !== "reasoning") {
    content.push({ type: "reasoning", text: delta } as ReasoningMessagePart);
  } else {
    content[content.length - 1] = {
      ...lastPart,
      text: lastPart.text + delta,
    };
  }

  return { ...responseMessage, content };
};

/**
 * Append a text delta. New text part is forced after `reasoning` or
 * `tool-call` so the three streams stay visually separated even when
 * Responses interleaves them within one logical response.
 */
const appendText = (
  responseMessage: ThreadMessageLike,
  delta: string
): ThreadMessageLike => {
  if (!delta || !Array.isArray(responseMessage.content)) return responseMessage;

  const content = [...responseMessage.content];
  const lastPart = content[content.length - 1];

  if (!lastPart) {
    content.push({ type: "text", text: delta });
  } else if (lastPart.type === "text") {
    content[content.length - 1] = { ...lastPart, text: lastPart.text + delta };
  } else {
    content.push({ type: "text", text: delta });
  }

  return { ...responseMessage, content };
};

/**
 * Create a fresh `tool-call` part for a newly-added `function_call` output
 * item. The item arrives with `call_id` and `name` populated; arguments
 * stream in later through `response.function_call_arguments.delta` events.
 */
const createToolCallPart = (
  callId: string,
  name: string,
  initialArgs = "",
  programCaller?: string,
  namespace?: string,
  reasoning: unknown[] = []
): ToolCallMessagePart =>
  ({
    type: "tool-call",
    args: parseArgs(initialArgs, {}),
    argsText: initialArgs,
    toolName: name,
    toolCallId: callId,
    // The program that issued the call; its result goes back under it.
    // The namespace the API filed the call under, when a search loaded
    // the function: the call goes back with it.
    ...(programCaller || namespace
      ? {
          artifact: {
            ...(programCaller
              ? withProgramCaller(undefined, programCaller)
              : {}),
            ...(namespace ? { namespace } : {}),
            // What the model reasoned before a call its program made.
            ...(programCaller && reasoning.length > 0 ? { reasoning } : {}),
          },
        }
      : {}),
  }) as ToolCallMessagePart;

/** A `program` or `program_output` output item, as far as it is read here. */
type ProgramItem = {
  type: "program" | "program_output";
  id?: string;
  call_id: string;
  code?: string;
  fingerprint?: string;
  result?: string;
  status?: string;
};

const asProgramItem = (item: unknown): ProgramItem | undefined => {
  const it = item as { type?: unknown; call_id?: unknown } | null;
  if (it?.type !== "program" && it?.type !== "program_output") return undefined;
  return typeof it.call_id === "string" && it.call_id
    ? (item as ProgramItem)
    : undefined;
};

/**
 * Fold a `program` / `program_output` item into the part that stands for
 * the program (see `shared/programmatic-tools`). The output of a program
 * paused in an earlier round arrives with no `program` item before it:
 * the part made for it then carries the output alone, and the engine
 * joins it to the stored program by its call id.
 */
const applyProgramItem = (
  message: ThreadMessageLike,
  item: ProgramItem,
  reasoning: unknown[] = []
): ThreadMessageLike => {
  if (!Array.isArray(message.content)) return message;
  const content = [...message.content];
  let idx = content.findIndex(
    (part) =>
      part.type === "tool-call" &&
      part.toolName === RUN_PROGRAM_TOOL &&
      part.toolCallId === item.call_id
  );
  if (idx === -1) {
    content.push({
      type: "tool-call",
      toolName: RUN_PROGRAM_TOOL,
      toolCallId: item.call_id,
      args: {},
      argsText: "",
      artifact: withProgramData(undefined, {
        provider: OPENAI_PROGRAM_PROVIDER,
      }),
    } as ToolCallMessagePart);
    idx = content.length - 1;
  }
  const part = content[idx] as ToolCallMessagePart;
  if (item.type === "program") {
    const args = { code: item.code ?? "" };
    content[idx] = {
      ...part,
      ...(item.code ? { args, argsText: JSON.stringify(args) } : {}),
      artifact: withProgramData(part.artifact, {
        provider: OPENAI_PROGRAM_PROVIDER,
        ...(item.id ? { id: item.id } : {}),
        ...(item.fingerprint ? { fingerprint: item.fingerprint } : {}),
        ...(reasoning.length > 0 ? { reasoning } : {}),
      }),
    } as ToolCallMessagePart;
  } else {
    content[idx] = {
      ...part,
      result: item.result ?? "",
      ...(item.status === "incomplete" ? { isError: true } : {}),
      artifact: withProgramData(part.artifact, {
        provider: OPENAI_PROGRAM_PROVIDER,
        ...(item.id ? { outputId: item.id } : {}),
        ...(reasoning.length > 0 ? { outputReasoning: reasoning } : {}),
      }),
    } as ToolCallMessagePart;
  }
  return { ...message, content };
};

/** Parse accumulated arguments, keeping `fallback` while they are partial. */
const parseArgs = (argsText: string, fallback: unknown): unknown => {
  if (!argsText.trim()) return {};
  try {
    return JSON.parse(argsText);
  } catch {
    return fallback;
  }
};

/** The fields of a `function_call` output item this stream reads. */
type FunctionCallItem = {
  id?: string;
  call_id: string;
  name: string;
  arguments?: string;
  /** Set to the program's call id on a call a program issued. */
  caller?: { type?: string; caller_id?: string } | null;
  /** Set on a call of a function the API's tool search loaded. */
  namespace?: string | null;
};

const programCallerOf = (item: FunctionCallItem): string | undefined =>
  item.caller?.type === "program" ? item.caller.caller_id : undefined;

/** Read an output item as a call the engine has to answer. */
const asFunctionCall = (item: unknown): FunctionCallItem | undefined =>
  (item as { type?: unknown } | null)?.type === "function_call"
    ? (item as FunctionCallItem)
    : undefined;

/** A `tool_search_call` or `tool_search_output` item the API ran itself. */
type ToolSearchItem = {
  type: "tool_search_call" | "tool_search_output";
  id?: string;
  status?: string;
  arguments?: unknown;
  tools?: unknown;
};

const asToolSearchItem = (item: unknown): ToolSearchItem | undefined => {
  const it = item as { type?: unknown; execution?: unknown } | null;
  if (it?.type !== "tool_search_call" && it?.type !== "tool_search_output") {
    return undefined;
  }
  // A search the client is to run is not one this provider asks for.
  return it.execution === "client" ? undefined : (item as ToolSearchItem);
};

/** Names of the functions a `tool_search_output` loaded, namespaces opened. */
const readLoadedToolNames = (tools: unknown): string[] => {
  if (!Array.isArray(tools)) return [];
  return tools.flatMap((tool): string[] => {
    const entry = tool as { type?: unknown; name?: unknown; tools?: unknown };
    if (entry?.type === "namespace") return readLoadedToolNames(entry.tools);
    return typeof entry?.name === "string" ? [entry.name] : [];
  });
};

/** The paths a `tool_search_call` asked to load. */
const readSearchPaths = (args: unknown): string[] => {
  const paths = (args as { paths?: unknown } | null | undefined)?.paths;
  return Array.isArray(paths)
    ? paths.filter((path): path is string => typeof path === "string")
    : [];
};

/**
 * Fold a search the API ran into the part that stands for it (see
 * `shared/tool-search`). Neither item has a call id: the call is known by
 * its item id, and an output belongs to the last search still open.
 */
const applyToolSearchItem = (
  message: ThreadMessageLike,
  item: ToolSearchItem,
  reasoning: unknown[] = []
): ThreadMessageLike => {
  if (!Array.isArray(message.content)) return message;
  const content = [...message.content];
  if (item.type === "tool_search_call") {
    const args =
      item.arguments && typeof item.arguments === "object"
        ? item.arguments
        : parseArgs(
            typeof item.arguments === "string" ? item.arguments : "",
            {}
          );
    const idx = content.findIndex(
      (part) =>
        part.type === "tool-call" &&
        readToolSearchData(part)?.id !== undefined &&
        readToolSearchData(part)?.id === item.id
    );
    const part = {
      ...(idx === -1
        ? {
            type: "tool-call",
            toolName: SEARCH_TOOLS_TOOL,
            toolCallId: item.id ?? `tool_search_${content.length}`,
          }
        : content[idx]),
      args,
      argsText: JSON.stringify(args),
      artifact: withToolSearchData(
        idx === -1 ? undefined : (content[idx] as ToolCallMessagePart).artifact,
        {
          provider: OPENAI_TOOL_SEARCH_PROVIDER,
          ...(item.id ? { id: item.id } : {}),
          ...(reasoning.length > 0 ? { reasoning } : {}),
        }
      ),
    } as ToolCallMessagePart;
    if (idx === -1) content.push(part);
    else content[idx] = part;
    return { ...message, content };
  }

  let idx = -1;
  for (let i = content.length - 1; i >= 0; i--) {
    const data = readToolSearchData(content[i]);
    if (!data) continue;
    // The finished item repeats the output the open one announced.
    if (data.outputId === undefined || data.outputId === item.id) idx = i;
    break;
  }
  if (idx === -1) return message;
  const part = content[idx] as ToolCallMessagePart;
  const loaded = readLoadedToolNames(item.tools);
  content[idx] = {
    ...part,
    // A function deferred on its own, outside a namespace, is loaded by
    // its path and the output may list nothing: the paths then name what
    // the search loaded.
    result: toToolSearchResult(
      loaded.length > 0 ? loaded : readSearchPaths(part.args)
    ),
    ...(item.status === "incomplete" ? { isError: true } : {}),
    artifact: withToolSearchData(part.artifact, {
      provider: OPENAI_TOOL_SEARCH_PROVIDER,
      ...(item.id ? { outputId: item.id } : {}),
    }),
  } as ToolCallMessagePart;
  return { ...message, content };
};

/**
 * Collect the plain text of a finished `message` output item. Used only
 * when the stream never sent `output_text.delta` events for it.
 */
const readMessageText = (item: unknown): string => {
  const parts = (item as { content?: unknown }).content;
  if (!Array.isArray(parts)) return "";
  let text = "";
  for (const part of parts) {
    const p = part as { type?: unknown; text?: unknown };
    if (p.type === "output_text" && typeof p.text === "string") text += p.text;
  }
  return text;
};

/**
 * Walk a Responses API streaming response and yield snapshot-style
 * `SendMessageResult`s in the same shape as the chat.completions
 * {@link processStream} — one snapshot per event, one terminal
 * `{ isEnd: true, responseMessage }` on `response.completed`. Function
 * call arguments are routed by `item_id` because Responses can interleave
 * multiple in-flight calls.
 */
export async function* processResponsesStream(
  stream: ResponsesStream,
  signal?: AbortSignal
): AsyncGenerator<SendMessageResult> {
  let responseMessage: ThreadMessageLike = createEmptyResponse();
  let hasUnfinalizedReasoning = false;
  // item_id → index inside responseMessage.content[] for the tool-call
  // part that owns this function_call output item. Lets us locate the
  // part when a `function_call_arguments.delta` arrives later.
  const toolCallIndexByItemId = new Map<string, number>();
  // Whether any answer text streamed as deltas — decides if the text of a
  // finished `message` item still has to be taken from the closing events.
  let sawTextDelta = false;
  // Reasoning items finished since the last program item or program
  // call. The API ties a program to the reasoning in front of it, so they
  // are kept with it and go back as they came.
  let pendingReasoning: unknown[] = [];
  const takeReasoning = (): unknown[] => {
    const taken = pendingReasoning;
    pendingReasoning = [];
    return taken;
  };

  // Add a tool-call part for a `function_call` item unless one is already
  // tracked for it (by item id or, failing that, by call id). Shared by
  // `output_item.added` and the closing events, which are where gateways
  // that skip `.added` deliver the whole call — losing it there ended the
  // round as an empty reply instead of a tool call.
  const addFunctionCall = (item: FunctionCallItem): void => {
    if (!Array.isArray(responseMessage.content)) return;
    if (item.id && toolCallIndexByItemId.has(item.id)) return;
    const known = responseMessage.content.some(
      (p) => p.type === "tool-call" && p.toolCallId === item.call_id
    );
    if (known) return;
    if (hasUnfinalizedReasoning) {
      responseMessage = finalizeReasoning(responseMessage);
      hasUnfinalizedReasoning = false;
    }
    if (!Array.isArray(responseMessage.content)) return;
    const next = [...responseMessage.content];
    next.push(
      createToolCallPart(
        item.call_id,
        item.name,
        item.arguments ?? "",
        programCallerOf(item),
        item.namespace ?? undefined,
        takeReasoning()
      )
    );
    toolCallIndexByItemId.set(item.id ?? "", next.length - 1);
    responseMessage = { ...responseMessage, content: next };
  };

  const addToolSearchItem = (item: ToolSearchItem): void => {
    if (hasUnfinalizedReasoning) {
      responseMessage = finalizeReasoning(responseMessage);
      hasUnfinalizedReasoning = false;
    }
    // An output follows its call with no reasoning between them.
    responseMessage = applyToolSearchItem(
      responseMessage,
      item,
      item.type === "tool_search_call" ? takeReasoning() : []
    );
  };

  // `inOrder` is false for an item read out of the closing event: the
  // reasoning pending by then finished after the item, not in front of
  // it, so it is not the item's to keep.
  const addProgramItem = (item: ProgramItem, inOrder = true): void => {
    if (hasUnfinalizedReasoning) {
      responseMessage = finalizeReasoning(responseMessage);
      hasUnfinalizedReasoning = false;
    }
    responseMessage = applyProgramItem(
      responseMessage,
      item,
      inOrder ? takeReasoning() : []
    );
  };

  for await (const event of stream) {
    // Same as the chat-completions stream: a hang-up mid-reply is a
    // cancellation, not a finished reply (DocSpace bug 84028).
    if (signal?.aborted) {
      yield { isEnd: true, responseMessage: createStopResponse() };
      return;
    }
    let mutated = true;

    switch (event.type) {
      case "response.output_item.added": {
        const call = asFunctionCall(event.item);
        const program = asProgramItem(event.item);
        const search = asToolSearchItem(event.item);
        if (call) {
          addFunctionCall(call);
        } else if (program) {
          addProgramItem(program);
        } else if (search) {
          addToolSearchItem(search);
        } else {
          mutated = false;
        }
        break;
      }

      // The finished item repeats the full call. Usually it is already
      // tracked and complete; when `.added` / the argument events never
      // came, this is the only place the call shows up.
      case "response.output_item.done": {
        if ((event.item as { type?: unknown }).type === "reasoning") {
          pendingReasoning.push(event.item);
          mutated = false;
          break;
        }
        const item = asFunctionCall(event.item);
        if (!item) {
          // The finished item is the one sure to carry the fingerprint.
          const program = asProgramItem(event.item);
          const search = asToolSearchItem(event.item);
          if (program) addProgramItem(program);
          else if (search) addToolSearchItem(search);
          else mutated = false;
          break;
        }
        const before = responseMessage;
        addFunctionCall(item);
        const idx = item.id ? toolCallIndexByItemId.get(item.id) : undefined;
        if (
          responseMessage === before &&
          idx !== undefined &&
          item.arguments &&
          Array.isArray(responseMessage.content)
        ) {
          const existing = responseMessage.content[idx] as ToolCallMessagePart;
          if (existing.argsText !== item.arguments) {
            const next = [...responseMessage.content];
            next[idx] = {
              ...existing,
              argsText: item.arguments,
              args: parseArgs(
                item.arguments,
                existing.args
              ) as typeof existing.args,
            };
            responseMessage = { ...responseMessage, content: next };
          }
        }
        mutated = responseMessage !== before;
        break;
      }

      case "response.function_call_arguments.delta": {
        const idx = toolCallIndexByItemId.get(event.item_id);
        if (idx === undefined || !Array.isArray(responseMessage.content)) {
          mutated = false;
          break;
        }
        const next = [...responseMessage.content];
        const existing = next[idx] as ToolCallMessagePart;
        const argsText = (existing.argsText ?? "") + event.delta;
        let parsedArgs = existing.args ?? {};
        try {
          parsedArgs = JSON.parse(argsText || "{}");
        } catch {
          // partial JSON — keep previous parse
        }
        next[idx] = { ...existing, argsText, args: parsedArgs };
        responseMessage = { ...responseMessage, content: next };
        break;
      }

      case "response.function_call_arguments.done": {
        const idx = toolCallIndexByItemId.get(event.item_id);
        if (idx === undefined || !Array.isArray(responseMessage.content)) {
          mutated = false;
          break;
        }
        const next = [...responseMessage.content];
        const existing = next[idx] as ToolCallMessagePart;
        let parsedArgs = existing.args ?? {};
        try {
          parsedArgs = JSON.parse(event.arguments || "{}");
        } catch {
          // keep partial parse
        }
        next[idx] = {
          ...existing,
          argsText: event.arguments,
          args: parsedArgs,
        };
        responseMessage = { ...responseMessage, content: next };
        break;
      }

      case "response.output_text.delta": {
        if (hasUnfinalizedReasoning) {
          responseMessage = finalizeReasoning(responseMessage);
          hasUnfinalizedReasoning = false;
        }
        sawTextDelta = sawTextDelta || !!event.delta;
        responseMessage = appendText(responseMessage, event.delta);
        break;
      }

      // Two spellings carry the thinking text on this transport. OpenAI emits
      // the summary event (the only reasoning text its Responses API ever
      // exposes); OpenRouter emits the raw one — its Anthropic and Gemini
      // routes stream `response.reasoning_text.delta`, and listening for the
      // summary alone left a round on those models with no thinking at all.
      // The matching `.done` events repeat the full text, so only the deltas
      // are consumed.
      case "response.reasoning_summary_text.delta":
      case "response.reasoning_text.delta": {
        hasUnfinalizedReasoning = true;
        responseMessage = appendReasoning(responseMessage, event.delta);
        break;
      }

      case "response.completed": {
        // The closing event carries the full output. Fold in what never
        // arrived as its own events — a function call, or the answer
        // text of a gateway that sends no `output_text.delta`.
        for (const item of event.response.output ?? []) {
          const call = asFunctionCall(item);
          const program = asProgramItem(item);
          if (call) {
            addFunctionCall(call);
          } else if (program) {
            addProgramItem(program, false);
          } else if (item.type === "message" && !sawTextDelta) {
            const text = readMessageText(item);
            if (text) {
              if (hasUnfinalizedReasoning) {
                responseMessage = finalizeReasoning(responseMessage);
                hasUnfinalizedReasoning = false;
              }
              responseMessage = appendText(responseMessage, text);
            }
          }
        }
        if (hasUnfinalizedReasoning) {
          responseMessage = finalizeReasoning(responseMessage, true);
          hasUnfinalizedReasoning = false;
        }
        const usage = event.response.usage;
        yield {
          isEnd: true,
          responseMessage: withStepUsage(
            responseMessage,
            toStepUsage(usage?.input_tokens, usage?.output_tokens),
            statsFromResponses(usage, event.response.model)
          ),
        };
        return;
      }

      case "response.failed": {
        const failure = event.response.error?.message ?? "Response failed";
        yield {
          isEnd: true,
          responseMessage: createErrorResponse(new Error(failure)),
        };
        return;
      }

      case "error": {
        yield {
          isEnd: true,
          responseMessage: createErrorResponse(new Error(event.message)),
        };
        return;
      }

      default:
        mutated = false;
        break;
    }

    if (mutated) yield responseMessage;
  }

  // Stream ended without `response.completed` — surface what we have or
  // an error so the caller's terminal handler always fires.
  const hasContent =
    typeof responseMessage.content === "string"
      ? responseMessage.content.length > 0
      : responseMessage.content.length > 0;

  if (signal?.aborted) {
    // User stopped — the SDK closes the iterator without throwing, so the
    // end of the stream is a cancellation whether or not text had already
    // arrived (DocSpace bug 84028).
    yield { isEnd: true, responseMessage: createStopResponse() };
  } else if (hasContent) {
    if (hasUnfinalizedReasoning) {
      responseMessage = finalizeReasoning(responseMessage, true);
    }
    yield { isEnd: true, responseMessage };
  } else {
    yield {
      isEnd: true,
      responseMessage: createErrorResponse(
        new Error("Stream ended unexpectedly without response")
      ),
    };
  }
}
