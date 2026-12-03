import { describe, expect, it } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import type { TMCPItem } from "../../../../shared/mcp-item";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import { SEARCH_TOOLS_TOOL } from "../../../../shared/tool-search";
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
  tool(SEARCH_TOOLS_TOOL, { description: "Find more tools." }),
];

describe("openai/responses-messages — tool search", () => {
  it("sends search_tools as the client-run tool_search tool", () => {
    expect(convertToolsToResponses(tools)).toEqual([
      {
        type: "function",
        name: "insert_text",
        description: "insert_text",
        parameters: { type: "object", properties: {} },
        strict: false,
      },
      {
        type: "tool_search",
        execution: "client",
        description: "Find more tools.",
        parameters: { type: "object", properties: {} },
      },
    ]);
  });

  it("keeps search_tools a plain function when nothing is deferred", () => {
    const out = convertToolsToResponses([tool(SEARCH_TOOLS_TOOL)]);
    expect(out.map((t) => t.type)).toEqual(["function"]);
  });

  const history: ThreadMessageLike[] = [
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: SEARCH_TOOLS_TOOL,
          args: { query: "issue" },
          argsText: '{"query":"issue"}',
          result: JSON.stringify({
            tools: [{ name: "create_issue" }, { name: "gone_tool" }],
          }),
        },
        {
          type: "tool-call",
          toolCallId: "call_2",
          toolName: "create_issue",
          args: {},
          argsText: "{}",
          result: "ok",
        },
      ],
    } as ThreadMessageLike,
  ];

  it("replays a search as tool_search_call / tool_search_output", () => {
    const out = convertMessagesToResponses(history, false, tools);
    expect(out).toEqual([
      {
        type: "tool_search_call",
        call_id: "call_1",
        execution: "client",
        status: "completed",
        arguments: { query: "issue" },
      },
      {
        type: "tool_search_output",
        call_id: "call_1",
        execution: "client",
        status: "completed",
        tools: [
          {
            type: "function",
            name: "create_issue",
            description: "create_issue",
            parameters: { type: "object", properties: {} },
            strict: false,
            defer_loading: true,
          },
        ],
      },
      {
        type: "function_call",
        call_id: "call_2",
        name: "create_issue",
        namespace: "create_issue",
        arguments: "{}",
      },
      { type: "function_call_output", call_id: "call_2", output: "ok" },
    ]);
  });

  it("leaves a call made before the tool was deferred without a namespace", () => {
    const direct = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "call_0",
          toolName: "create_issue",
          args: {},
          argsText: "{}",
          result: "ok",
        },
      ],
    } as ThreadMessageLike;
    const out = convertMessagesToResponses(
      [direct, ...history],
      false,
      tools
    ) as Array<{ type: string; call_id?: string }>;
    const calls = out.filter((item) => item.type === "function_call");
    expect(calls.map((item) => item.call_id)).toEqual(["call_0", "call_2"]);
    // no search output before it defines the namespace
    expect(calls[0]).not.toHaveProperty("namespace");
    expect(calls[1]).toHaveProperty("namespace", "create_issue");
  });

  it("replays a search as a plain function call when nothing is deferred", () => {
    const out = convertMessagesToResponses(history, false, [
      tool("create_issue"),
    ]);
    expect(out.map((item) => (item as { type: string }).type)).toEqual([
      "function_call",
      "function_call_output",
      "function_call",
      "function_call_output",
    ]);
    expect(out[2]).not.toHaveProperty("namespace");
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

  const searchItem = (execution: string, callId: string | null) => ({
    id: "ts_1",
    type: "tool_search_call",
    execution,
    call_id: callId,
    status: "completed",
    arguments: { query: "issue" },
  });

  const completed = (output: unknown[]) => ({
    type: "response.completed",
    response: { output },
  });

  it("reads a client tool_search_call as a search_tools call", async () => {
    const item = searchItem("client", "call_1");
    const last = await run([
      { type: "response.output_item.added", item: { ...item, arguments: {} } },
      { type: "response.output_item.done", item },
      completed([item]),
    ]);
    const parts = last?.responseMessage.content as Array<{
      type: string;
      toolName?: string;
      toolCallId?: string;
      args?: unknown;
    }>;
    expect(last?.isEnd).toBe(true);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      type: "tool-call",
      toolName: SEARCH_TOOLS_TOOL,
      toolCallId: "call_1",
      args: { query: "issue" },
    });
  });

  it("leaves a search the API ran itself alone", async () => {
    const last = await run([completed([searchItem("server", null)])]);
    expect(last?.responseMessage.content).toEqual([]);
  });
});
