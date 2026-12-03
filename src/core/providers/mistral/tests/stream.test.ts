import type { ThreadMessageLike } from "@assistant-ui/react";
import type { CompletionEvent } from "@mistralai/mistralai/models/components";
import { describe, expect, it } from "vitest";
import {
  createEmptyResponse,
  createErrorResponse,
  createStopResponse,
  getChoiceFromEvent,
  handleTextContent,
  handleToolCall,
  processStream,
} from "../stream";

const makeEvent = (
  delta: Record<string, unknown>,
  finishReason?: string
): CompletionEvent =>
  ({
    data: {
      choices: [
        {
          index: 0,
          delta,
          finishReason: finishReason ?? null,
        },
      ],
    },
  }) as unknown as CompletionEvent;

async function* iter<T>(items: T[]) {
  for (const it of items) yield it;
}

async function drain<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of gen) out.push(v);
  return out;
}

const emptyMsg = (): ThreadMessageLike => createEmptyResponse();

describe("mistral/stream/response factories", () => {
  it("createEmptyResponse seeds fresh shell", () => {
    expect(createEmptyResponse()).toEqual({ role: "assistant", content: [] });
  });
  it("createErrorResponse carries the error on an incomplete status", () => {
    const msg = createErrorResponse(new Error("boom"));
    const status = (msg as { status?: { type?: string; reason?: string } })
      .status;
    expect(status?.type).toBe("incomplete");
    expect(status?.reason).toBe("error");
    expect(JSON.stringify(status)).toContain("boom");
  });
  it("createStopResponse marks cancelled", () => {
    expect(
      (createStopResponse() as { status: { reason: string } }).status.reason
    ).toBe("cancelled");
  });
});

describe("mistral/stream/handleTextContent", () => {
  it("creates the first text part when empty", () => {
    const out = handleTextContent(
      { content: "hi" } as unknown as never,
      emptyMsg()
    );
    expect(out.content).toEqual([{ type: "text", text: "hi" }]);
  });

  it("appends onto the last text part", () => {
    const seed: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "a" }],
    };
    const out = handleTextContent({ content: "b" } as unknown as never, seed);
    expect(out.content).toEqual([{ type: "text", text: "ab" }]);
  });

  it("is a no-op for missing / non-string content", () => {
    const seed = emptyMsg();
    expect(
      handleTextContent({ content: undefined } as unknown as never, seed)
    ).toBe(seed);
  });

  it("is a no-op when content is a string", () => {
    const seed: ThreadMessageLike = { role: "assistant", content: "s" };
    expect(handleTextContent({ content: "x" } as unknown as never, seed)).toBe(
      seed
    );
  });
});

describe("mistral/stream/handleToolCall", () => {
  it("appends a tool-call part with parsed args", () => {
    const out = handleToolCall(
      {
        toolCalls: [
          { id: "t1", function: { name: "search", arguments: '{"q":"x"}' } },
        ],
      } as unknown as never,
      emptyMsg()
    );
    const part = (
      out.content as unknown as Array<{
        toolName: string;
        args: Record<string, unknown>;
      }>
    )[0];
    expect(part.toolName).toBe("search");
    expect(part.args).toEqual({ q: "x" });
  });

  it("is a no-op when there are no toolCalls", () => {
    const seed = emptyMsg();
    expect(handleToolCall({ toolCalls: [] } as unknown as never, seed)).toBe(
      seed
    );
  });

  it("is a no-op when content is a string", () => {
    const seed: ThreadMessageLike = { role: "assistant", content: "s" };
    expect(
      handleToolCall(
        {
          toolCalls: [{ id: "t", function: { name: "n", arguments: "{}" } }],
        } as unknown as never,
        seed
      )
    ).toBe(seed);
  });
});

describe("mistral/stream/getChoiceFromEvent", () => {
  it("pulls the first choice", () => {
    const ev = makeEvent({ content: "x" });
    expect(getChoiceFromEvent(ev)?.delta?.content).toBe("x");
  });

  it("returns undefined when there are no choices", () => {
    expect(
      getChoiceFromEvent({
        data: { choices: [] },
      } as unknown as CompletionEvent)
    ).toBeUndefined();
  });
});

describe("mistral/stream/handleToolCall — parallel calls", () => {
  it("keeps every tool call of a delta, in order", () => {
    const out = handleToolCall(
      {
        toolCalls: [
          { id: "a", function: { name: "one", arguments: '{"x":1}' } },
          { id: "b", function: { name: "two", arguments: { y: 2 } } },
        ],
      } as never,
      createEmptyResponse()
    );
    expect(out.content).toEqual([
      expect.objectContaining({
        toolCallId: "a",
        toolName: "one",
        args: { x: 1 },
      }),
      expect.objectContaining({
        toolCallId: "b",
        toolName: "two",
        args: { y: 2 },
      }),
    ]);
  });
});

describe("mistral/stream/processStream", () => {
  it("records nothing when the finishing chunk has no usage", async () => {
    const out = await drain(
      processStream(iter([makeEvent({ content: "hi" }), makeEvent({}, "stop")]))
    );
    const last = out[out.length - 1] as { responseMessage: ThreadMessageLike };
    expect(last.responseMessage.metadata).toBeUndefined();
  });

  it("records the usage carried by the finishing chunk", async () => {
    const finish = makeEvent({}, "stop") as unknown as {
      data: { usage?: Record<string, number> };
    };
    finish.data.usage = {
      promptTokens: 8,
      completionTokens: 2,
      totalTokens: 10,
    };
    const out = await drain(
      processStream(
        iter([
          makeEvent({ content: "hi" }),
          finish as unknown as CompletionEvent,
        ])
      )
    );
    const last = out[out.length - 1] as {
      isEnd: true;
      responseMessage: ThreadMessageLike;
    };
    expect(last.responseMessage.metadata?.steps).toEqual([
      { usage: { inputTokens: 8, outputTokens: 2 } },
    ]);
  });

  it("records the cached count the SDK passes through under its wire name", async () => {
    const finish = makeEvent({}, "stop") as unknown as {
      data: { usage?: Record<string, unknown> };
    };
    finish.data.usage = {
      promptTokens: 1029,
      completionTokens: 30,
      totalTokens: 1059,
      prompt_tokens_details: { cached_tokens: 1024 },
    };
    const out = await drain(
      processStream(iter([finish as unknown as CompletionEvent]))
    );
    const last = out[out.length - 1] as {
      isEnd: true;
      responseMessage: ThreadMessageLike;
    };
    expect(last.responseMessage.metadata?.steps).toMatchObject([
      {
        usage: { inputTokens: 1029, outputTokens: 30 },
        stats: { cacheReadTokens: 1024 },
      },
    ]);
  });

  it("yields snapshots and isEnd on finishReason", async () => {
    const out = await drain(
      processStream(iter([makeEvent({ content: "hi" }), makeEvent({}, "stop")]))
    );
    const last = out[out.length - 1] as {
      isEnd: true;
      responseMessage: ThreadMessageLike;
    };
    expect(last.isEnd).toBe(true);
    expect(last.responseMessage.content).toEqual([
      { type: "text", text: "hi" },
    ]);
  });

  it("yields cancelled when signal fires", async () => {
    const ac = new AbortController();
    ac.abort();
    const out = await drain(
      processStream(iter([makeEvent({ content: "hi" })]), ac.signal)
    );
    const last = out[out.length - 1] as {
      responseMessage: { status: { reason: string } };
    };
    expect(last.responseMessage.status.reason).toBe("cancelled");
  });

  it("skips events with no choice", async () => {
    const noChoice = {
      data: { choices: [] },
    } as unknown as CompletionEvent;
    const out = await drain(
      processStream(iter([noChoice, makeEvent({ content: "x" }, "stop")]))
    );
    const last = out[out.length - 1] as { isEnd: true };
    expect(last.isEnd).toBe(true);
  });
});

describe("mistral/stream — finish chunk, thinking chunks, malformed args", () => {
  const terminal = async (events: CompletionEvent[]) => {
    const out = await drain(processStream(iter(events)));
    const last = out[out.length - 1] as {
      isEnd: true;
      responseMessage: ThreadMessageLike;
    };
    expect(last.isEnd).toBe(true);
    return last.responseMessage;
  };

  it("keeps text and a tool call that arrive in the finish chunk", async () => {
    const msg = await terminal([
      makeEvent({ content: "Let me check. " }),
      makeEvent(
        {
          content: "",
          toolCalls: [
            {
              id: "c1",
              function: { name: "search", arguments: '{"q":"x"}' },
            },
          ],
        },
        "tool_calls"
      ),
    ]);
    expect(msg.content).toEqual([
      { type: "text", text: "Let me check. " },
      expect.objectContaining({
        type: "tool-call",
        toolCallId: "c1",
        toolName: "search",
        args: { q: "x" },
      }),
    ]);
  });

  it("routes Magistral thinking chunks to reasoning and text chunks to text", async () => {
    const msg = await terminal([
      makeEvent({
        content: [
          { type: "thinking", thinking: [{ type: "text", text: "hmm " }] },
        ],
      }),
      makeEvent({
        content: [
          { type: "thinking", thinking: [{ type: "text", text: "ok" }] },
        ],
      }),
      makeEvent({ content: [{ type: "text", text: "Answer" }] }, "stop"),
    ]);
    expect(msg.content).toEqual([
      { type: "reasoning", text: "hmm ok" },
      { type: "text", text: "Answer" },
    ]);
  });

  it("does not throw on malformed tool-call arguments", () => {
    const out = handleToolCall(
      {
        toolCalls: [{ id: "c1", function: { name: "f", arguments: "{bad" } }],
      } as never,
      emptyMsg()
    );
    expect(out.content).toEqual([
      expect.objectContaining({ toolName: "f", args: {}, argsText: "{bad" }),
    ]);
  });

  it("glues argument fragments that carry no id or name onto the call", () => {
    let msg = handleToolCall(
      {
        toolCalls: [{ id: "c1", function: { name: "f", arguments: '{"a":' } }],
      } as never,
      emptyMsg()
    );
    msg = handleToolCall(
      { toolCalls: [{ function: { name: "", arguments: "1}" } }] } as never,
      msg
    );
    expect(msg.content).toEqual([
      expect.objectContaining({
        toolCallId: "c1",
        args: { a: 1 },
        argsText: '{"a":1}',
      }),
    ]);
  });
});
