import { describe, expect, it, vi } from "vitest";
import { parseJsonRpcText, readJsonRpcResponse } from "../mcp-stream";

const sse = (...messages: unknown[]) =>
  messages
    .map((m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`)
    .join("");

/** An SSE response whose body arrives in the given chunks. */
const streamed = (chunks: string[]) => {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream" },
  });
};

describe("parseJsonRpcText", () => {
  it("reads SSE data lines, with or without the space", () => {
    expect(parseJsonRpcText('data: {"a":1}\n\ndata:{"b":2}\n')).toEqual([
      { a: 1 },
      { b: 2 },
    ]);
  });

  it("parses a plain JSON body whole", () => {
    expect(parseJsonRpcText('{"id":1}')).toEqual([{ id: 1 }]);
    expect(parseJsonRpcText("not json")).toEqual([]);
  });
});

describe("readJsonRpcResponse", () => {
  it("hands over each message of a stream as it completes", async () => {
    const text = sse(
      { method: "notifications/progress", params: { message: "a" } },
      { id: 1, result: {} }
    );
    // Split mid-message to prove the line buffer carries over.
    const cut = text.indexOf("progress") + 3;
    const onMessage = vi.fn();
    const messages = await readJsonRpcResponse(
      streamed([text.slice(0, cut), text.slice(cut)]),
      onMessage
    );
    expect(onMessage.mock.calls.map(([m]) => m)).toEqual(messages);
    expect(messages).toHaveLength(2);
  });

  it("reads a JSON body whole and still reports its messages", async () => {
    const onMessage = vi.fn();
    const messages = await readJsonRpcResponse(
      new Response('{"id":1,"result":{}}', {
        headers: { "Content-Type": "application/json" },
      }),
      onMessage
    );
    expect(messages).toEqual([{ id: 1, result: {} }]);
    expect(onMessage).toHaveBeenCalledWith({ id: 1, result: {} });
  });
});
