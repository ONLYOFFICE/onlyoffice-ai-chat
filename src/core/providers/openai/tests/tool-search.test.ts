import { describe, expect, it } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import type { TMCPItem } from "../../../../shared/mcp-item";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import {
  SEARCH_TOOLS_TOOL,
  toToolSearchResult,
  withToolSearchData,
} from "../../../../shared/tool-search";
import {
  convertMessagesToResponses,
  convertToolsToResponses,
} from "../responses-messages";
import { processResponsesStream } from "../responses-stream";

const tool = (name: string, extra: Partial<TMCPItem> = {}): TMCPItem => ({
  name,
  description: name,
  inputSchema: { type: "object", properties: {} },
  ...extra,
});

const tools: TMCPItem[] = [
  tool("insert_text"),
  tool("create_issue", { deferLoading: true }),
];

const fn = (name: string, extra: Record<string, unknown> = {}) => ({
  type: "function",
  name,
  description: name,
  parameters: { type: "object", properties: {} },
  strict: false,
  ...extra,
});

describe("openai/responses-messages — tool search", () => {
  it("sends deferred tools with defer_loading and the hosted tool_search", () => {
    expect(convertToolsToResponses(tools)).toEqual([
      fn("insert_text"),
      fn("create_issue", { defer_loading: true }),
      { type: "tool_search" },
    ]);
  });

  it("adds no tool_search when nothing is deferred", () => {
    const out = convertToolsToResponses([tool("a"), tool(SEARCH_TOOLS_TOOL)]);
    expect(out.map((t) => t.type)).toEqual(["function", "function"]);
  });

  it("puts tool_search before the programs tool", () => {
    const out = convertToolsToResponses([
      tool("a", { allowedCallers: ["direct", "programmatic"] }),
      tool("b", { deferLoading: true }),
    ]);
    expect(out.map((t) => t.type)).toEqual([
      "function",
      "function",
      "tool_search",
      "programmatic_tool_calling",
    ]);
  });

  /** A search the API ran, the way the stream stores it. */
  const searchPart = (extra: Record<string, unknown> = {}) => ({
    type: "tool-call",
    toolCallId: "ts_1",
    toolName: SEARCH_TOOLS_TOOL,
    args: { paths: ["create_issue"] },
    argsText: '{"paths":["create_issue"]}',
    result: toToolSearchResult(["create_issue", "gone_tool"]),
    artifact: withToolSearchData(undefined, {
      provider: "openai",
      id: "ts_1",
      outputId: "tso_1",
    }),
    ...extra,
  });

  const call = (id: string, artifact?: unknown) => ({
    type: "tool-call",
    toolCallId: id,
    toolName: "create_issue",
    args: {},
    argsText: "{}",
    result: "ok",
    ...(artifact ? { artifact } : {}),
  });

  const reply = (...content: unknown[]): ThreadMessageLike =>
    ({ role: "assistant", content }) as ThreadMessageLike;

  const history = [reply(searchPart(), call("call_2", { namespace: "ns" }))];

  it("replays a search as server-run tool_search_call / tool_search_output", () => {
    const out = convertMessagesToResponses(history, false, tools);
    expect(out).toEqual([
      {
        type: "tool_search_call",
        call_id: null,
        execution: "server",
        status: "completed",
        arguments: { paths: ["create_issue"] },
      },
      {
        type: "tool_search_output",
        call_id: null,
        execution: "server",
        status: "completed",
        // only what the request still defers
        tools: [fn("create_issue", { defer_loading: true })],
      },
      {
        type: "function_call",
        call_id: "call_2",
        name: "create_issue",
        namespace: "ns",
        arguments: "{}",
      },
      { type: "function_call_output", call_id: "call_2", output: "ok" },
    ]);
  });

  it("sends the reasoning in front of a search back with it", () => {
    const reasoning = { type: "reasoning", id: "rs_1", summary: [] };
    const part = searchPart({
      artifact: withToolSearchData(undefined, {
        provider: "openai",
        reasoning: [reasoning],
      }),
    });
    const out = convertMessagesToResponses([reply(part)], false, tools);
    expect(out.map((item) => (item as { type: string }).type)).toEqual([
      "reasoning",
      "tool_search_call",
      "tool_search_output",
    ]);
  });

  it("sends a call without the namespace the API never gave it", () => {
    const out = convertMessagesToResponses(
      [reply(searchPart(), call("call_2"))],
      false,
      tools
    );
    expect(out[2]).not.toHaveProperty("namespace");
  });

  it("leaves a call made before the search without a namespace", () => {
    const out = convertMessagesToResponses(
      [reply(call("call_0", { namespace: "ns" })), ...history],
      false,
      tools
    ) as Array<{ type: string; call_id?: string }>;
    const calls = out.filter((item) => item.type === "function_call");
    expect(calls.map((item) => item.call_id)).toEqual(["call_0", "call_2"]);
    // no search output before it loads the function
    expect(calls[0]).not.toHaveProperty("namespace");
    expect(calls[1]).toHaveProperty("namespace", "ns");
  });

  it.each([
    ["nothing is deferred", searchPart(), [tool("create_issue")]],
    [
      "another provider ran it",
      searchPart({
        artifact: withToolSearchData(undefined, { provider: "anthropic" }),
      }),
      tools,
    ],
    ["it never finished", searchPart({ result: undefined }), tools],
    ["it failed", searchPart({ isError: true }), tools],
  ])("leaves the search out when %s", (_name, part, list) => {
    const out = convertMessagesToResponses(
      [reply(part, call("call_2", { namespace: "ns" }))],
      false,
      list
    );
    expect(out.map((item) => (item as { type: string }).type)).toEqual([
      "function_call",
      "function_call_output",
    ]);
    expect(out[0]).not.toHaveProperty("namespace");
  });

  it("replays a source's own search_tools as a plain function call", () => {
    const own = searchPart({ artifact: undefined, toolCallId: "call_1" });
    const out = convertMessagesToResponses([reply(own)], false, tools);
    expect(out.map((item) => (item as { type: string }).type)).toEqual([
      "function_call",
      "function_call_output",
    ]);
  });
});

describe("openai/responses-stream — tool search", () => {
  type Final = { isEnd: true; responseMessage: ThreadMessageLike };

  const run = async (events: unknown[]): Promise<Final | undefined> => {
    async function* stream() {
      for (const event of events) yield event as ResponseStreamEvent;
    }
    let last: SendMessageResult | undefined;
    for await (const result of processResponsesStream(stream())) last = result;
    return last && "isEnd" in last ? (last as Final) : undefined;
  };

  const searchCall = (execution: string, status = "completed") => ({
    id: "ts_1",
    type: "tool_search_call",
    execution,
    call_id: execution === "client" ? "call_1" : null,
    status,
    arguments: { paths: ["crm"] },
  });

  const searchOutput = {
    id: "tso_1",
    type: "tool_search_output",
    execution: "server",
    call_id: null,
    status: "completed",
    tools: [
      { type: "function", name: "create_issue" },
      {
        type: "namespace",
        name: "crm",
        tools: [{ type: "function", name: "list_orders" }],
      },
    ],
  };

  const added = (item: unknown) => ({
    type: "response.output_item.added",
    item,
  });
  const done = (item: unknown) => ({ type: "response.output_item.done", item });
  const completed = { type: "response.completed", response: { output: [] } };

  it("stores a search the API ran as one search_tools part", async () => {
    const last = await run([
      added({ ...searchCall("server", "in_progress"), arguments: {} }),
      done(searchCall("server")),
      added({ ...searchOutput, status: "in_progress", tools: [] }),
      done(searchOutput),
      completed,
    ]);
    expect(last?.responseMessage.content).toEqual([
      {
        type: "tool-call",
        toolName: SEARCH_TOOLS_TOOL,
        toolCallId: "ts_1",
        args: { paths: ["crm"] },
        argsText: '{"paths":["crm"]}',
        result: toToolSearchResult(["create_issue", "list_orders"]),
        artifact: {
          toolSearch: { provider: "openai", id: "ts_1", outputId: "tso_1" },
        },
      },
    ]);
  });

  it("reads the paths as what was loaded when the output lists nothing", async () => {
    const call = { ...searchCall("server"), arguments: { paths: ["get_x"] } };
    const last = await run([
      done(call),
      done({ ...searchOutput, tools: [] }),
      completed,
    ]);
    expect((last?.responseMessage.content as unknown[])[0]).toMatchObject({
      result: toToolSearchResult(["get_x"]),
    });
  });

  it("keeps the reasoning in front of a search with it", async () => {
    const reasoning = { type: "reasoning", id: "rs_1", summary: [] };
    const last = await run([
      done(reasoning),
      done(searchCall("server")),
      done(searchOutput),
      completed,
    ]);
    expect((last?.responseMessage.content as unknown[])[0]).toMatchObject({
      artifact: { toolSearch: { reasoning: [reasoning] } },
    });
  });

  it("keeps two searches of one reply apart", async () => {
    const second = { ...searchCall("server"), id: "ts_2" };
    const secondOutput = {
      ...searchOutput,
      id: "tso_2",
      tools: [{ type: "function", name: "close_issue" }],
    };
    const last = await run([
      done(searchCall("server")),
      done(searchOutput),
      done(second),
      done(secondOutput),
      completed,
    ]);
    const parts = last?.responseMessage.content as unknown as Array<{
      result: string;
    }>;
    expect(parts.map((part) => part.result)).toEqual([
      toToolSearchResult(["create_issue", "list_orders"]),
      toToolSearchResult(["close_issue"]),
    ]);
  });

  it("keeps the namespace of a call the search loaded", async () => {
    const call = {
      id: "fc_1",
      type: "function_call",
      call_id: "call_2",
      name: "list_orders",
      namespace: "crm",
      arguments: "{}",
    };
    const last = await run([done(call), completed]);
    expect((last?.responseMessage.content as unknown[])[0]).toMatchObject({
      toolName: "list_orders",
      artifact: { namespace: "crm" },
    });
  });

  it("leaves a search the client is to run alone", async () => {
    const last = await run([done(searchCall("client")), completed]);
    expect(last?.responseMessage.content).toEqual([]);
  });
});
