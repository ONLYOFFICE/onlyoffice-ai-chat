import { describe, expect, it, vi } from "vitest";
import {
  callTool,
  listTools,
  requestToolCall,
  requestTools,
} from "../mcp-http-client";

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status });
// A server's answer to a notification.
const accepted = () => new Response(null, { status: 202 });
const headersOf = (fetchImpl: ReturnType<typeof vi.fn>, call: number) =>
  (fetchImpl.mock.calls[call][1] as RequestInit).headers as Record<
    string,
    string
  >;

describe("mcp-http-client", () => {
  it("listTools sends initialize then tools/list and merges headers", async () => {
    const tools = [{ name: "t1", description: "d", inputSchema: {} }];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ jsonrpc: "2.0", id: "init-s", result: {} }))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "tools-s", result: { tools } })
      );

    const result = await listTools(fetchImpl, "s", {
      url: "http://x",
      headers: { Authorization: "Bearer t" },
    });

    expect(result).toEqual(tools);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json"
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer t"
    );
    // R1: Accept negotiation header is always present.
    expect((init.headers as Record<string, string>).Accept).toBe(
      "application/json, text/event-stream"
    );
  });

  it("listTools parses SSE-framed responses", async () => {
    const tools = [{ name: "t", description: "", inputSchema: {} }];
    const sse = `event: message\ndata: ${JSON.stringify({
      jsonrpc: "2.0",
      id: "tools-s",
      result: { tools },
    })}\n\n`;
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(new Response(sse));

    expect(await listTools(fetchImpl, "s", { url: "http://x" })).toEqual(tools);
  });

  it("listTools returns [] on HTTP error (never throws)", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response("nope", { status: 500 }));
    expect(await listTools(fetchImpl, "s", { url: "http://x" })).toEqual([]);
  });

  it("requestTools carries the status text and response body in the error", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response("Bad credentials", {
        status: 401,
        statusText: "Unauthorized",
      })
    );
    await expect(
      requestTools(fetchImpl, "s", { url: "http://x" })
    ).rejects.toThrow("tools/list: HTTP 401 Unauthorized: Bad credentials");
  });

  it("callTool returns the serialised result", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ jsonrpc: "2.0", id: "init-s", result: {} }))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "c", result: { ok: true } })
      );
    expect(await callTool(fetchImpl, "s", { url: "http://x" }, "t", {})).toBe(
      JSON.stringify({ ok: true })
    );
  });

  it("callTool drops structuredContent from the serialised result", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ jsonrpc: "2.0", id: "init-s", result: {} }))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({
          jsonrpc: "2.0",
          id: "c",
          result: {
            content: [{ type: "text", text: '{"a":1}' }],
            structuredContent: { a: 1 },
            isError: false,
          },
        })
      );
    expect(await callTool(fetchImpl, "s", { url: "http://x" }, "t", {})).toBe(
      JSON.stringify({
        content: [{ type: "text", text: '{"a":1}' }],
        isError: false,
      })
    );
  });

  it("callTool throws on a JSON-RPC error", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ jsonrpc: "2.0", id: "init-s", result: {} }))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "c", error: { code: -1, message: "boom" } })
      );
    await expect(
      callTool(fetchImpl, "s", { url: "http://x" }, "t", {})
    ).rejects.toThrow(/boom/);
  });

  it("listTools does a stateful handshake when the server returns Mcp-Session-Id", async () => {
    const tools = [{ name: "t", description: "", inputSchema: {} }];
    const withSession = (obj: unknown, sessionId: string) =>
      new Response(JSON.stringify(obj), {
        headers: { "Mcp-Session-Id": sessionId },
      });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        withSession({ jsonrpc: "2.0", id: "init-s", result: {} }, "sess-1")
      )
      .mockResolvedValueOnce(new Response("", { status: 202 })) // notifications/initialized
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "tools-s", result: { tools } })
      );

    expect(await listTools(fetchImpl, "s", { url: "http://x" })).toEqual(tools);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    // Second call is the handshake notification, carrying the session id.
    const notif = fetchImpl.mock.calls[1][1] as RequestInit;
    expect(JSON.parse(notif.body as string).method).toBe(
      "notifications/initialized"
    );
    expect((notif.headers as Record<string, string>)["Mcp-Session-Id"]).toBe(
      "sess-1"
    );

    // tools/list echoes the session id.
    const list = fetchImpl.mock.calls[2][1] as RequestInit;
    expect((list.headers as Record<string, string>)["Mcp-Session-Id"]).toBe(
      "sess-1"
    );
  });

  it("callTool opens a session then calls with the session id", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: "2.0", id: "init-s", result: {} }), {
          headers: { "Mcp-Session-Id": "sess-2" },
        })
      )
      .mockResolvedValueOnce(new Response("", { status: 202 }))
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "c", result: { done: true } })
      );

    expect(await callTool(fetchImpl, "s", { url: "http://x" }, "t", {})).toBe(
      JSON.stringify({ done: true })
    );
    const call = fetchImpl.mock.calls[2][1] as RequestInit;
    expect(JSON.parse(call.body as string).method).toBe("tools/call");
    expect((call.headers as Record<string, string>)["Mcp-Session-Id"]).toBe(
      "sess-2"
    );
  });

  it("completes the handshake with a stateless server too, without a session id", async () => {
    const tools = [{ name: "t", description: "", inputSchema: {} }];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ jsonrpc: "2.0", id: "init-s", result: {} }))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "tools-s", result: { tools } })
      );

    expect(await listTools(fetchImpl, "s", { url: "http://x" })).toEqual(tools);
    // MCP requires `notifications/initialized` after every initialization.
    const sent = fetchImpl.mock.calls.map(
      ([, init]) => JSON.parse((init as RequestInit).body as string).method
    );
    expect(sent).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
    ]);
    for (let i = 0; i < 3; i++) {
      expect(headersOf(fetchImpl, i)["Mcp-Session-Id"]).toBeUndefined();
    }
  });

  it("sends the negotiated MCP-Protocol-Version on every request after initialize", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "init-s",
            result: { protocolVersion: "2025-03-26" },
          }),
          { headers: { "Mcp-Session-Id": "sess-9" } }
        )
      )
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "c", result: { ok: true } })
      );

    await callTool(fetchImpl, "s", { url: "http://x" }, "t", {});

    expect(headersOf(fetchImpl, 0)["MCP-Protocol-Version"]).toBeUndefined();
    expect(headersOf(fetchImpl, 1)["MCP-Protocol-Version"]).toBe("2025-03-26");
    expect(headersOf(fetchImpl, 2)["MCP-Protocol-Version"]).toBe("2025-03-26");
  });

  it("drops a server that refuses initialize or answers with an unsupported revision", async () => {
    const refused = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          jsonrpc: "2.0",
          id: "init-s",
          error: { code: -32602, message: "Unsupported protocol version" },
        })
      );
    await expect(
      callTool(refused, "s", { url: "http://x" }, "t", {})
    ).rejects.toThrow("initialize refused (-32602)");
    expect(refused).toHaveBeenCalledTimes(1);

    const unknown = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          jsonrpc: "2.0",
          id: "init-s",
          result: { protocolVersion: "2099-01-01" },
        })
      );
    await expect(
      callTool(unknown, "s", { url: "http://x" }, "t", {})
    ).rejects.toThrow("Unsupported MCP protocol version: 2099-01-01");
    expect(unknown).toHaveBeenCalledTimes(1);
  });

  it("falls back to the requested version when the server names none", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ jsonrpc: "2.0", id: "init-s", result: {} }))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "c", result: { ok: true } })
      );

    await callTool(fetchImpl, "s", { url: "http://x" }, "t", {});

    expect(headersOf(fetchImpl, 2)["MCP-Protocol-Version"]).toBe("2025-06-18");
  });
});

describe("requestToolCall progress", () => {
  const sseResponse = (...messages: unknown[]) =>
    new Response(
      messages.map((m) => `data: ${JSON.stringify(m)}\n\n`).join(""),
      { headers: { "Content-Type": "text/event-stream" } }
    );
  const sentBody = (fetchImpl: ReturnType<typeof vi.fn>, call = 0) =>
    JSON.parse((fetchImpl.mock.calls[call][1] as RequestInit).body as string);

  it("asks for progress with the request id and reports the server's notifications", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const { id } = JSON.parse(init!.body as string);
      return sseResponse(
        {
          jsonrpc: "2.0",
          method: "notifications/progress",
          params: { progressToken: id, progress: 1, total: 2, message: "Open" },
        },
        {
          jsonrpc: "2.0",
          method: "notifications/progress",
          params: { progressToken: "other", progress: 1, message: "Not ours" },
        },
        { jsonrpc: "2.0", id, result: { content: [] } }
      );
    });
    const onprogress = vi.fn();

    const result = await requestToolCall(
      fetchImpl,
      "s",
      { url: "http://x" },
      "t",
      {},
      undefined,
      { onprogress }
    );

    expect(result).toBe(JSON.stringify({ content: [] }));
    expect(onprogress.mock.calls).toEqual([
      [{ progress: 1, total: 2, message: "Open" }],
    ]);
    const body = sentBody(fetchImpl);
    expect(body.params._meta).toEqual({ progressToken: body.id });
  });

  it("gives every call its own id, so tokens never repeat", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const { id } = JSON.parse(init!.body as string);
      return json({ jsonrpc: "2.0", id, result: { content: [] } });
    });

    await Promise.all([
      requestToolCall(fetchImpl, "s", { url: "http://x" }, "t", {}),
      requestToolCall(fetchImpl, "s", { url: "http://x" }, "t", {}),
    ]);

    expect(sentBody(fetchImpl, 0).id).not.toBe(sentBody(fetchImpl, 1).id);
  });

  it("sends no progress token without a callback", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        json({ jsonrpc: "2.0", id: "x", result: { content: [] } })
      );

    await requestToolCall(fetchImpl, "s", { url: "http://x" }, "t", {});

    expect(sentBody(fetchImpl).params._meta).toBeUndefined();
  });
});
