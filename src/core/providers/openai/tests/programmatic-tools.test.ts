import { describe, expect, it } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import type { TMCPItem } from "../../../../shared/mcp-item";
import { RUN_PROGRAM_TOOL } from "../../../../shared/programmatic-tools";
import type { SendMessageResult } from "../../../../shared/send-message-args";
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

const open: TMCPItem["allowedCallers"] = ["direct", "programmatic"];
const tools = [tool("get_demand", { allowedCallers: open }), tool("write")];

const program = (extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "call_prog",
  toolName: RUN_PROGRAM_TOOL,
  args: { code: "await tools.get_demand({})" },
  argsText: '{"code":"await tools.get_demand({})"}',
  artifact: {
    program: { provider: "openai", id: "prog_1", fingerprint: "fp_1" },
  },
  ...extra,
});

const nested = (extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "call_1",
  toolName: "get_demand",
  args: {},
  argsText: "{}",
  artifact: { caller: "call_prog" },
  ...extra,
});

const assistant = (content: unknown[]): ThreadMessageLike[] => [
  { role: "assistant", content } as ThreadMessageLike,
];

describe("openai/responses-messages — programs", () => {
  it("does not resume a program the thread moved on from", () => {
    const out = convertMessagesToResponses(
      [
        ...assistant([program(), nested({ result: "[1]" })]),
        { role: "user", content: "and now?" },
      ],
      false,
      tools
    );
    expect(out.map((item) => (item as { type?: string }).type)).toEqual([
      "function_call",
      "function_call_output",
      undefined,
    ]);
    expect(out[0]).not.toHaveProperty("caller");
  });

  it("opens marked tools to programs and adds the hosted tool last", () => {
    expect(convertToolsToResponses(tools)).toEqual([
      {
        type: "function",
        name: "get_demand",
        description: "get_demand",
        parameters: { type: "object", properties: {} },
        strict: false,
        allowed_callers: ["direct", "programmatic"],
      },
      {
        type: "function",
        name: "write",
        description: "write",
        parameters: { type: "object", properties: {} },
        strict: false,
      },
      { type: "programmatic_tool_calling" },
    ]);
  });

  it("sends no hosted tool when no tool is open to programs", () => {
    const out = convertToolsToResponses([tool("write")]);
    expect(out.map((t) => t.type)).toEqual(["function"]);
  });

  it("resumes a paused program with the caller on its call and result", () => {
    const input = convertMessagesToResponses(
      assistant([program(), nested({ result: "42" })]),
      false,
      tools
    );
    expect(input).toEqual([
      {
        type: "program",
        id: "prog_1",
        call_id: "call_prog",
        code: "await tools.get_demand({})",
        fingerprint: "fp_1",
      },
      {
        type: "function_call",
        call_id: "call_1",
        name: "get_demand",
        arguments: "{}",
        caller: { type: "program", caller_id: "call_prog" },
      },
      {
        type: "function_call_output",
        call_id: "call_1",
        output: "42",
        caller: { type: "program", caller_id: "call_prog" },
      },
    ]);
  });

  it("puts the program output after its calls and before the answer", () => {
    const input = convertMessagesToResponses(
      assistant([
        program({
          result: '{"n":42}',
          artifact: {
            program: {
              provider: "openai",
              id: "prog_1",
              fingerprint: "fp_1",
              outputId: "out_1",
            },
          },
        }),
        nested({ result: "42" }),
        { type: "text", text: "Done." },
      ]),
      false,
      tools
    );
    expect(input.map((item) => (item as { type?: string }).type)).toEqual([
      "program",
      "function_call",
      "function_call_output",
      "program_output",
      undefined,
    ]);
    expect(input[3]).toEqual({
      type: "program_output",
      id: "out_1",
      call_id: "call_prog",
      result: '{"n":42}',
      status: "completed",
    });
    expect(input[4]).toEqual({ role: "assistant", content: "Done." });
  });

  const plainCalls = [
    {
      type: "function_call",
      call_id: "call_1",
      name: "get_demand",
      arguments: "{}",
    },
    { type: "function_call_output", call_id: "call_1", output: "42" },
  ];

  it("drops the program when the request runs no programs", () => {
    const input = convertMessagesToResponses(
      assistant([program(), nested({ result: "42" })]),
      false,
      [tool("get_demand")]
    );
    expect(input).toEqual(plainCalls);
  });

  it("drops a program another provider ran", () => {
    const input = convertMessagesToResponses(
      assistant([
        program({ artifact: { program: { provider: "anthropic", id: "x" } } }),
        nested({ result: "42" }),
      ]),
      false,
      tools
    );
    expect(input).toEqual(plainCalls);
  });

  it("drops a program closed without an output", () => {
    const input = convertMessagesToResponses(
      assistant([
        program({ result: "The program did not finish.", isError: true }),
        nested({ result: "42" }),
      ]),
      false,
      tools
    );
    expect(input).toEqual(plainCalls);
  });

  it("drops a running program none of whose calls was answered", () => {
    const input = convertMessagesToResponses(
      assistant([program(), { type: "text", text: "Stopped." }]),
      false,
      tools
    );
    expect(input).toEqual([{ role: "assistant", content: "Stopped." }]);
  });
});

describe("openai/responses-stream — programs", () => {
  type Final = { isEnd: true; responseMessage: ThreadMessageLike };

  const run = async (events: unknown[]): Promise<Final | undefined> => {
    async function* stream() {
      for (const event of events) yield event as ResponseStreamEvent;
    }
    let last: SendMessageResult | undefined;
    for await (const result of processResponsesStream(stream())) last = result;
    return last && "isEnd" in last ? (last as Final) : undefined;
  };

  const programItem = {
    type: "program",
    id: "prog_1",
    call_id: "call_prog",
    code: "await tools.get_demand({})",
    fingerprint: "fp_1",
  };
  const callItem = {
    type: "function_call",
    id: "fc_1",
    call_id: "call_1",
    name: "get_demand",
    arguments: "{}",
    caller: { type: "program", caller_id: "call_prog" },
  };
  const outputItem = {
    type: "program_output",
    id: "out_1",
    call_id: "call_prog",
    result: '{"n":42}',
    status: "completed",
  };
  const completed = (output: unknown[]) => ({
    type: "response.completed",
    response: { output },
  });

  it("stores a paused program and the call it issued", async () => {
    const last = await run([
      {
        type: "response.output_item.added",
        item: { ...programItem, code: "", fingerprint: "" },
      },
      { type: "response.output_item.done", item: programItem },
      { type: "response.output_item.added", item: callItem },
      { type: "response.output_item.done", item: callItem },
      completed([programItem, callItem]),
    ]);
    expect(last?.responseMessage.content).toEqual([
      {
        type: "tool-call",
        toolName: RUN_PROGRAM_TOOL,
        toolCallId: "call_prog",
        args: { code: "await tools.get_demand({})" },
        argsText: '{"code":"await tools.get_demand({})"}',
        artifact: {
          program: { provider: "openai", id: "prog_1", fingerprint: "fp_1" },
        },
      },
      {
        type: "tool-call",
        toolName: "get_demand",
        toolCallId: "call_1",
        args: {},
        argsText: "{}",
        artifact: { caller: "call_prog" },
      },
    ]);
  });

  it("reads a program delivered only by the closing event", async () => {
    const last = await run([completed([programItem, callItem])]);
    const parts = last?.responseMessage.content as unknown as Array<{
      toolName: string;
    }>;
    expect(parts.map((p) => p.toolName)).toEqual([
      RUN_PROGRAM_TOOL,
      "get_demand",
    ]);
  });

  it("puts the output on the program of the same response", async () => {
    const last = await run([
      { type: "response.output_item.done", item: programItem },
      { type: "response.output_item.done", item: outputItem },
      completed([programItem, outputItem]),
    ]);
    const parts = last?.responseMessage.content as unknown[];
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      toolCallId: "call_prog",
      result: '{"n":42}',
      artifact: {
        program: {
          provider: "openai",
          id: "prog_1",
          fingerprint: "fp_1",
          outputId: "out_1",
        },
      },
    });
    expect(parts[0]).not.toHaveProperty("isError");
  });

  it("carries the output of an earlier round's program on a part of its own", async () => {
    const last = await run([
      {
        type: "response.output_item.done",
        item: { ...outputItem, status: "incomplete" },
      },
      { type: "response.output_text.delta", delta: "Done." },
      completed([]),
    ]);
    expect(last?.responseMessage.content).toEqual([
      {
        type: "tool-call",
        toolName: RUN_PROGRAM_TOOL,
        toolCallId: "call_prog",
        args: {},
        argsText: "",
        result: '{"n":42}',
        isError: true,
        artifact: { program: { provider: "openai", outputId: "out_1" } },
      },
      { type: "text", text: "Done." },
    ]);
  });

  const rs = (id: string) => ({ type: "reasoning", id, summary: [] });
  const doneItem = (item: unknown) => ({
    type: "response.output_item.done",
    item,
  });

  it("keeps the reasoning in front of a program, its call and its output", async () => {
    const last = await run([
      doneItem(rs("rs_1")),
      doneItem(programItem),
      doneItem(rs("rs_2")),
      doneItem(callItem),
      doneItem(rs("rs_3")),
      doneItem(outputItem),
      completed([]),
    ]);
    const [prog, call] = last?.responseMessage.content as unknown as Array<{
      artifact: Record<string, unknown>;
    }>;
    expect(prog.artifact.program).toMatchObject({
      reasoning: [rs("rs_1")],
      outputReasoning: [rs("rs_3")],
    });
    expect(call.artifact).toEqual({
      caller: "call_prog",
      reasoning: [rs("rs_2")],
    });
  });

  it("leaves a program its own reasoning when the closing event repeats it", async () => {
    const answer = { type: "message", id: "msg_1", content: [] };
    const last = await run([
      doneItem(rs("rs_1")),
      doneItem(programItem),
      doneItem(rs("rs_2")),
      doneItem(outputItem),
      // finished after the program: belongs to the answer, not to it
      doneItem(rs("rs_3")),
      completed([
        rs("rs_1"),
        programItem,
        rs("rs_2"),
        outputItem,
        rs("rs_3"),
        answer,
      ]),
    ]);
    const [prog] = last?.responseMessage.content as unknown as Array<{
      artifact: Record<string, unknown>;
    }>;
    expect(prog.artifact.program).toMatchObject({
      reasoning: [rs("rs_1")],
      outputReasoning: [rs("rs_2")],
    });
  });

  it("does not keep reasoning on a call the model made itself", async () => {
    const plain = { ...callItem, caller: null };
    const last = await run([
      doneItem(rs("rs_1")),
      doneItem(plain),
      doneItem(programItem),
      completed([]),
    ]);
    const [call, prog] = last?.responseMessage.content as unknown as Array<{
      artifact?: Record<string, unknown>;
    }>;
    expect(call).not.toHaveProperty("artifact");
    // nor does it leak onto what follows
    expect(prog.artifact?.program).not.toHaveProperty("reasoning");
  });
});

describe("openai/responses-messages — reasoning tied to a program", () => {
  const rs = (id: string) => ({ type: "reasoning", id, summary: [] });

  it("sends the reasoning back where it came, in front of each item", () => {
    const out = convertMessagesToResponses(
      assistant([
        program({
          result: '{"n":42}',
          artifact: {
            program: {
              provider: "openai",
              id: "prog_1",
              fingerprint: "fp_1",
              outputId: "out_1",
              reasoning: [rs("rs_1")],
              outputReasoning: [rs("rs_3")],
            },
          },
        }),
        nested({
          result: "7",
          artifact: { caller: "call_prog", reasoning: [rs("rs_2")] },
        }),
      ]),
      false,
      tools
    ) as Array<{ type: string; id?: string }>;
    expect(out.map((item) => item.id ?? item.type)).toEqual([
      "rs_1",
      "prog_1",
      "rs_2",
      "function_call",
      "function_call_output",
      "rs_3",
      "out_1",
    ]);
  });

  it("drops the reasoning with a program the request cannot replay", () => {
    const out = convertMessagesToResponses(
      assistant([
        program({
          result: '{"n":42}',
          artifact: {
            program: {
              provider: "openai",
              id: "prog_1",
              fingerprint: "fp_1",
              outputId: "out_1",
              reasoning: [rs("rs_1")],
            },
          },
        }),
        nested({
          result: "7",
          artifact: { caller: "call_prog", reasoning: [rs("rs_2")] },
        }),
      ]),
      false,
      [tool("get_demand")]
    ) as Array<{ type: string }>;
    expect(out.map((item) => item.type)).toEqual([
      "function_call",
      "function_call_output",
    ]);
  });
});
