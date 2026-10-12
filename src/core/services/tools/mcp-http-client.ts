import logger from "../../../shared/logger";
import type { TMCPItem } from "../../../shared/mcp-item";
import { serializeMcpToolResult } from "../../../shared/mcp-result";
import { readJsonRpcResponse } from "../../../shared/mcp-stream";
import {
  mcpProgressLine,
  type ToolCallOptions,
} from "../../../shared/tool-progress";

/**
 * Server-side MCP client over HTTP (JSON-RPC 2.0 / Streamable HTTP).
 *
 * Runs in core (Node / server) rather than the browser. Supports both
 * transport modes:
 *
 * - **Stateless** servers — each `POST` is independent; no session header.
 * - **Stateful (session)** servers — `initialize` returns an
 *   `Mcp-Session-Id` response header; subsequent requests must echo it
 *   and the client must send the `notifications/initialized` handshake.
 *
 * Every request advertises `Accept: application/json, text/event-stream`
 * (required by Streamable HTTP) and carries the session id when one was
 * issued. Stateless servers that never return a session id keep working
 * unchanged — the header is simply omitted.
 */

/** Minimal fetch contract — host passes `globalThis.fetch` or a proxy. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** HTTP MCP server connection details. */
export type McpHttpServerConfig = {
  url: string;
  headers?: Record<string, string>;
};

const CLIENT_INFO = { name: "ai-chat", version: "1.0.0" };
// Latest Streamable HTTP spec revision (announced by docspace-mcp v3.1.0+).
// Version negotiation is soft — the server echoes the revision it supports
// in the initialize result, which we don't hard-validate, so this stays
// compatible with older servers too.
const PROTOCOL_VERSION = "2025-06-18";
const ACCEPT = "application/json, text/event-stream";

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
};

type RpcResult = {
  messages: JsonRpcMessage[];
  /** `Mcp-Session-Id` from the response, if the server issued one. */
  sessionId?: string;
};

/**
 * Issue one JSON-RPC POST. Always sends `Content-Type` + `Accept`
 * (Streamable HTTP negotiation); echoes `Mcp-Session-Id` when a session
 * is active. Returns the parsed messages and any session id the server
 * handed back. The negotiation headers are applied last so a host's
 * forwarded headers can never clobber them. `onMessage` sees every
 * message as it arrives (see `readJsonRpcResponse`).
 */
async function rpc(
  fetchImpl: FetchLike,
  server: McpHttpServerConfig,
  body: unknown,
  sessionId?: string,
  onMessage?: (message: JsonRpcMessage) => void
): Promise<RpcResult> {
  const headers: Record<string, string> = {
    ...server.headers,
    "Content-Type": "application/json",
    Accept: ACCEPT,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const response = await fetchImpl(server.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    // Carry the failed JSON-RPC step and the response body into the message
    // (body truncated): "HTTP 401" alone says nothing about why — MCP
    // servers put the reason in the body ("Bad credentials", an HTML error
    // page, a JSON-RPC error), and the step says where the handshake died.
    let detail = "";
    try {
      detail = (await response.text()).trim();
    } catch {
      // body unreadable — status line only
    }
    const step =
      typeof (body as { method?: unknown })?.method === "string"
        ? `${(body as { method: string }).method}: `
        : "";
    const statusLine = response.statusText
      ? `HTTP ${response.status} ${response.statusText}`
      : `HTTP ${response.status}`;
    throw new Error(
      detail
        ? `${step}${statusLine}: ${detail.slice(0, 500)}`
        : `${step}${statusLine}`
    );
  }
  const returnedSession = response.headers.get("Mcp-Session-Id") ?? undefined;
  const messages = await readJsonRpcResponse(
    response,
    onMessage as ((message: unknown) => void) | undefined
  );
  return {
    messages: messages as JsonRpcMessage[],
    sessionId: returnedSession,
  };
}

/**
 * Run the MCP `initialize` handshake. On a stateful server this captures
 * the `Mcp-Session-Id` and fires the required `notifications/initialized`
 * notification (best-effort — some servers answer `202` with no body).
 * Returns the session id, or `undefined` for stateless servers.
 */
export async function openSession(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig
): Promise<string | undefined> {
  const init = await rpc(fetchImpl, server, {
    jsonrpc: "2.0",
    id: `init-${type}`,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      clientInfo: CLIENT_INFO,
    },
  });

  const { sessionId } = init;
  if (sessionId) {
    try {
      await rpc(
        fetchImpl,
        server,
        { jsonrpc: "2.0", method: "notifications/initialized" },
        sessionId
      );
    } catch {
      // Best-effort: the handshake notification is fire-and-forget.
    }
  }
  return sessionId;
}

/**
 * Terminate a session: `DELETE` on the MCP endpoint with the session id
 * (Streamable HTTP session termination). Strictly best-effort — a server
 * MAY answer 405 when it does not support client-initiated termination,
 * and an already-expired session is not an error either way.
 */
export async function closeSession(
  fetchImpl: FetchLike,
  server: McpHttpServerConfig,
  sessionId: string
): Promise<void> {
  try {
    await fetchImpl(server.url, {
      method: "DELETE",
      headers: {
        ...server.headers,
        Accept: ACCEPT,
        "Mcp-Session-Id": sessionId,
      },
    });
  } catch {
    // Fire-and-forget: the server reaps abandoned sessions on its own.
  }
}

/**
 * `tools/list` over an already-open session (no handshake). Throws on
 * transport failure. Returns `[]` when the response carries no tool array.
 */
export async function requestTools(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig,
  sessionId?: string
): Promise<TMCPItem[]> {
  const { messages } = await rpc(
    fetchImpl,
    server,
    { jsonrpc: "2.0", id: `tools-${type}`, method: "tools/list", params: {} },
    sessionId
  );
  for (const msg of messages) {
    const tools = (msg.result as { tools?: TMCPItem[] } | undefined)?.tools;
    if (Array.isArray(tools)) return tools;
  }
  return [];
}

/**
 * `tools/call` over an already-open session (no handshake). Throws on a
 * JSON-RPC error, a missing result, or a transport failure. With
 * `options.onProgress` the request carries a `progressToken` and the
 * server's `notifications/progress` messages for it are reported as they
 * stream in.
 */
export async function requestToolCall(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  sessionId?: string,
  options?: ToolCallOptions
): Promise<string> {
  const id = `call-${type}-${toolName}`;
  const onProgress = options?.onProgress;
  const { messages } = await rpc(
    fetchImpl,
    server,
    {
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name: toolName,
        arguments: args,
        ...(onProgress ? { _meta: { progressToken: id } } : {}),
      },
    },
    sessionId,
    onProgress
      ? (msg) => {
          if (msg.method !== "notifications/progress") return;
          const line = mcpProgressLine(msg.params, id);
          if (line) onProgress(line);
        }
      : undefined
  );
  for (const msg of messages) {
    if (msg.error) {
      throw new Error(
        `MCP tool error (${msg.error.code}): ${msg.error.message}`
      );
    }
    if (msg.result !== undefined) {
      return serializeMcpToolResult(msg.result);
    }
  }
  throw new Error(`No result from system MCP server ${type}`);
}

/**
 * Enumerate the tools a server exposes: `initialize` handshake (with
 * session capture) followed by `tools/list`. Returns the tool
 * descriptors, or an empty list on any failure (logged, never thrown —
 * a broken system server must not break the whole tool context).
 */
export async function listTools(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig
): Promise<TMCPItem[]> {
  try {
    const sessionId = await openSession(fetchImpl, type, server);
    const tools = await requestTools(fetchImpl, type, server, sessionId);
    logger.debug(
      `[mcp] listTools ${type}: ${tools.length} tool(s) — ` +
        `${tools.map((t) => t.name).join(", ") || "(none)"}`
    );
    return tools;
  } catch (error) {
    logger.error(`[mcp] listTools failed for system server ${type}:`, error);
    return [];
  }
}

/**
 * Invoke a tool via `tools/call`. Opens a session first (`initialize` +
 * `notifications/initialized`) so stateful servers accept the call, then
 * sends `tools/call` with the session id. Returns the result serialised
 * to a string (provider SDKs require string tool results); throws on a
 * JSON-RPC error or a missing result so the caller can surface it.
 */
export async function callTool(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  options?: ToolCallOptions
): Promise<string> {
  const sessionId = await openSession(fetchImpl, type, server);
  return requestToolCall(
    fetchImpl,
    type,
    server,
    toolName,
    args,
    sessionId,
    options
  );
}
