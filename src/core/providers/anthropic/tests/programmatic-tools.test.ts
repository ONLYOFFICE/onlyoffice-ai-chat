import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../../shared/mcp-item";
import { RUN_PROGRAM_TOOL } from "../../../../shared/programmatic-tools";
import { withToolsCacheControl } from "../cache-control";
import { convertMessages } from "../messages";
import { findRunningContainer } from "../programmatic-tools";
import { processStream } from "../stream";
import { convertTools } from "../tools";

const tool = (name: string, extra: Partial<TMCPItem> = {}): TMCPItem => ({
  name,
  description: name,
  inputSchema: { properties: {} },
  ...extra,
});

const open: TMCPItem["allowedCallers"] = ["direct", "programmatic"];
const CALLER = "code_execution_20260120";

const program = (extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "srvtoolu_1",
  toolName: RUN_PROGRAM_TOOL,
  args: { code: "rows = await query({})" },
  argsText: '{"code":"rows = await query({})"}',
  artifact: { program: { provider: "anthropic", container: "container_1" } },
  ...extra,
});

const nested = (id: string, extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: id,
  toolName: "query",
  args: {},
  argsText: "{}",
  artifact: { caller: "srvtoolu_1" },
  ...extra,
});

const raw = {
  type: "code_execution_result",
  stdout: "Top 5",
  stderr: "",
  return_code: 0,
  content: [],
};

const finished = () =>
  program({
    result: "Top 5",
    artifact: {
      program: { provider: "anthropic", container: "container_1", raw },
    },
  });

const assistant = (content: unknown[]): ThreadMessageLike[] => [
  { role: "assistant", content } as ThreadMessageLike,
];

describe("anthropic/tools — programs", () => {
  it("lists the code execution caller and adds the tool last", () => {
    const out = convertTools([
      tool("query", { allowedCallers: open }),
      tool("write"),
    ]);
    expect(out).toEqual([
      {
        name: "query",
        description: "query",
        input_schema: { type: "object", properties: {} },
        allowed_callers: ["direct", CALLER],
      },
      {
        name: "write",
        description: "write",
        input_schema: { type: "object", properties: {} },
      },
      { type: CALLER, name: "code_execution" },
    ]);
    // the breakpoint moves to the new last tool
    expect(withToolsCacheControl(out)[2]).toHaveProperty("cache_control");
  });

  it("keeps a strict tool direct: the API refuses both together", () => {
    const out = convertTools([
      tool("query", { allowedCallers: open, strict: true }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).not.toHaveProperty("allowed_callers");
  });
});

describe("anthropic/messages — programs", () => {
  const options = { parallelToolCalls: true, programs: true };

  it("resumes a paused program with a tool_result-only user message", () => {
    const out = convertMessages(
      assistant([
        { type: "text", text: "Querying." },
        program(),
        nested("toolu_1", { result: "[1]" }),
        nested("toolu_2", { result: "[2]" }),
      ]),
      options
    );
    expect(out).toEqual([
      {
        role: "assistant",
        content: [
          { type: "text", text: "Querying." },
          {
            type: "server_tool_use",
            id: "srvtoolu_1",
            name: "code_execution",
            input: { code: "rows = await query({})" },
          },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "query",
            input: {},
            caller: { type: CALLER, tool_id: "srvtoolu_1" },
          },
          {
            type: "tool_use",
            id: "toolu_2",
            name: "query",
            input: {},
            caller: { type: CALLER, tool_id: "srvtoolu_1" },
          },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: "[1]" },
          { type: "tool_result", tool_use_id: "toolu_2", content: "[2]" },
        ],
      },
    ]);
  });

  it("opens the next round with the result of a finished program", () => {
    const out = convertMessages(
      assistant([
        finished(),
        nested("toolu_1", { result: "[1]" }),
        { type: "text", text: "Done." },
      ]),
      options
    );
    expect(out.map((m) => m.role)).toEqual(["assistant", "user", "assistant"]);
    expect(out[2].content).toEqual([
      {
        type: "code_execution_tool_result",
        tool_use_id: "srvtoolu_1",
        content: raw,
      },
      { type: "text", text: "Done." },
    ]);
  });

  it("keeps a program with no calls and its result in one message", () => {
    const out = convertMessages(assistant([finished()]), options);
    expect(out).toHaveLength(1);
    expect(
      (out[0].content as Array<{ type: string }>).map((b) => b.type)
    ).toEqual(["server_tool_use", "code_execution_tool_result"]);
  });

  it("answers a program's call with text only", () => {
    const result = JSON.stringify({
      content: [
        { type: "text", text: "chart" },
        { type: "image", data: "aGk=", mimeType: "image/png" },
      ],
    });
    const out = convertMessages(
      assistant([program(), nested("toolu_1", { result })]),
      options
    );
    const block = (out[1].content as Array<{ content: unknown }>)[0];
    expect(typeof block.content).toBe("string");
  });

  const plain = [
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "toolu_1", name: "query", input: {} }],
    },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "[1]" },
      ],
    },
  ];

  it("drops the program when the request has no code execution tool", () => {
    const out = convertMessages(
      assistant([finished(), nested("toolu_1", { result: "[1]" })]),
      { parallelToolCalls: true }
    );
    expect(out).toEqual(plain);
  });

  it("drops a program another provider ran or the engine closed", () => {
    for (const part of [
      program({
        artifact: {
          program: { provider: "openai", id: "p", fingerprint: "f" },
        },
      }),
      program({ result: "The program did not finish.", isError: true }),
    ]) {
      const out = convertMessages(
        assistant([part, nested("toolu_1", { result: "[1]" })]),
        options
      );
      expect(out).toEqual(plain);
    }
  });
});

describe("anthropic/programmatic-tools — findRunningContainer", () => {
  it("names the container only while the last reply's program runs", () => {
    expect(
      findRunningContainer(
        assistant([program(), nested("toolu_1", { result: "[1]" })])
      )
    ).toBe("container_1");
    expect(findRunningContainer(assistant([finished()]))).toBeUndefined();
    expect(
      findRunningContainer([
        ...assistant([program()]),
        { role: "user", content: "next" } as ThreadMessageLike,
      ])
    ).toBeUndefined();
    expect(findRunningContainer([])).toBeUndefined();
  });
});

describe("anthropic/stream — programs", () => {
  type Event = Anthropic.Messages.RawMessageStreamEvent;

  const run = async (events: unknown[]): Promise<ThreadMessageLike> => {
    async function* stream() {
      for (const event of events) yield event as Event;
    }
    let last: unknown;
    for await (const result of processStream(stream())) last = result;
    return (last as { responseMessage: ThreadMessageLike }).responseMessage;
  };

  const start = { type: "message_start", message: { role: "assistant" } };
  const block = (content_block: unknown) => ({
    type: "content_block_start",
    content_block,
  });
  const json = (partial_json: string) => ({
    type: "content_block_delta",
    delta: { type: "input_json_delta", partial_json },
  });
  const delta = (container: unknown) => ({
    type: "message_delta",
    delta: { container },
    usage: { output_tokens: 1 },
  });

  it("stores a paused program, its call and its container", async () => {
    const message = await run([
      start,
      block({
        type: "server_tool_use",
        id: "srvtoolu_1",
        name: "code_execution",
        input: {},
      }),
      json('{"code":"rows = '),
      json('await query({})"}'),
      block({
        type: "tool_use",
        id: "toolu_1",
        name: "query",
        input: {},
        caller: { type: CALLER, tool_id: "srvtoolu_1" },
      }),
      json("{}"),
      delta({ id: "container_1", expires_at: "2026-12-02T00:00:00Z" }),
      { type: "message_stop" },
    ]);
    expect(message.content).toEqual([
      {
        type: "tool-call",
        toolCallId: "srvtoolu_1",
        toolName: RUN_PROGRAM_TOOL,
        args: { code: "rows = await query({})" },
        argsText: '{"code":"rows = await query({})"}',
        artifact: {
          program: { provider: "anthropic", container: "container_1" },
        },
      },
      {
        type: "tool-call",
        toolCallId: "toolu_1",
        toolName: "query",
        args: {},
        argsText: "{}",
        artifact: { caller: "srvtoolu_1" },
      },
    ]);
  });

  it("leaves a direct call and other server tools as they were", async () => {
    const message = await run([
      start,
      block({
        type: "tool_use",
        id: "toolu_1",
        name: "query",
        input: {},
        caller: { type: "direct" },
      }),
      block({
        type: "server_tool_use",
        id: "srvtoolu_9",
        name: "web_search",
        input: {},
      }),
      { type: "message_stop" },
    ]);
    expect(message.content).toEqual([
      {
        type: "tool-call",
        toolCallId: "toolu_1",
        toolName: "query",
        args: {},
        argsText: "",
      },
    ]);
  });

  it("carries the result of an earlier round's program on a part of its own", async () => {
    const message = await run([
      start,
      block({
        type: "code_execution_tool_result",
        tool_use_id: "srvtoolu_1",
        content: { ...raw, stderr: "TimeoutError", return_code: 1 },
      }),
      block({ type: "text", text: "Done." }),
      { type: "message_stop" },
    ]);
    expect(message.content).toEqual([
      {
        type: "tool-call",
        toolCallId: "srvtoolu_1",
        toolName: RUN_PROGRAM_TOOL,
        args: {},
        argsText: "",
        result: "Top 5\nTimeoutError",
        isError: true,
        artifact: {
          program: {
            provider: "anthropic",
            raw: { ...raw, stderr: "TimeoutError", return_code: 1 },
          },
        },
      },
      { type: "text", text: "Done." },
    ]);
  });

  it("reads a refused program as a failed one", async () => {
    const message = await run([
      start,
      block({
        type: "code_execution_tool_result",
        tool_use_id: "srvtoolu_1",
        content: {
          type: "code_execution_tool_result_error",
          error_code: "unavailable",
        },
      }),
      { type: "message_stop" },
    ]);
    expect(message.content[0]).toMatchObject({
      result: "unavailable",
      isError: true,
    });
  });
});
