import logger from "../../../shared/logger";
import type { TMCPItem } from "../../../shared/mcp-item";
import { serializeMcpToolResult } from "../../../shared/mcp-result";
import {
  MCP_ACCEPT,
  MCP_CLIENT_CAPABILITIES,
  MCP_PROTOCOL_VERSION,
  MCP_PROTOCOL_VERSION_HEADER,
  MCP_SESSION_ID_HEADER,
  negotiatedProtocolVersion,
} from "../../../shared/mcp-protocol";
import { readJsonRpcResponse } from "../../../shared/mcp-stream";
import {
  readProgressNotification,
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
 * (required by Streamable HTTP); after `initialize` it also carries the
 * negotiated `MCP-Protocol-Version` and, for a stateful server, the session
 * id. A stateless server never returns a session id and simply gets none.
 */

/** Minimal fetch contract — host passes `globalThis.fetch` or a proxy. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** HTTP MCP server connection details. */
export type McpHttpServerConfig = {
  url: string;
  headers?: Record<string, string>;
};

const CLIENT_INFO = { name: "ai-chat", version: "1.0.0" };

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
};

/**
 * What the `initialize` handshake settled, carried on every later request:
 * the `Mcp-Session-Id` a stateful server issued (absent for a stateless
 * one) and the protocol version both sides agreed on, which Streamable
 * HTTP requires in the `MCP-Protocol-Version` header from then on.
 */
export type McpSession = {
  id?: string;
  protocolVersion: string;
};

type RpcResult = {
  messages: JsonRpcMessage[];
  /** `Mcp-Session-Id` from the response, if the server issued one. */
  sessionId?: string;
};

/**
 * Issue one JSON-RPC POST. Always sends `Content-Type` + `Accept`
 * (Streamable HTTP negotiation); after the handshake also the session's
 * `Mcp-Session-Id` (when the server issued one) and `MCP-Protocol-Version`.
 * Returns the parsed messages and any session id the server handed back.
 * The negotiation headers are applied last so a host's forwarded headers
 * can never clobber them. `onMessage` sees every message as it arrives
 * (see `readJsonRpcResponse`).
 */
async function rpc(
  fetchImpl: FetchLike,
  server: McpHttpServerConfig,
  body: unknown,
  session?: McpSession,
  onMessage?: (message: JsonRpcMessage) => void
): Promise<RpcResult> {
  const headers: Record<string, string> = {
    ...server.headers,
    "Content-Type": "application/json",
    Accept: MCP_ACCEPT,
    ...sessionHeaders(session),
  };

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
  const returnedSession =
    response.headers.get(MCP_SESSION_ID_HEADER) ?? undefined;
  const messages = await readJsonRpcResponse(
    response,
    onMessage as ((message: unknown) => void) | undefined
  );
  return {
    messages: messages as JsonRpcMessage[],
    sessionId: returnedSession,
  };
}

/** Headers every request after `initialize` carries (see {@link McpSession}). */
function sessionHeaders(session?: McpSession): Record<string, string> {
  if (!session) return {};
  return {
    [MCP_PROTOCOL_VERSION_HEADER]: session.protocolVersion,
    ...(session.id ? { [MCP_SESSION_ID_HEADER]: session.id } : {}),
  };
}

/**
 * Run the MCP `initialize` handshake: captures the `Mcp-Session-Id` of a
 * stateful server and the protocol version the server answered with (the
 * requested one when it named none; throws when the server refused or
 * answered with a revision the client does not support), then sends the
 * `notifications/initialized` MCP requires after every successful
 * initialization (best-effort — some servers answer `202` with no body).
 */
export async function openSession(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig
): Promise<McpSession> {
  const init = await rpc(fetchImpl, server, {
    jsonrpc: "2.0",
    id: `init-${type}`,
    method: "initialize",
    params: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: MCP_CLIENT_CAPABILITIES,
      clientInfo: CLIENT_INFO,
    },
  });

  const refused = init.messages.find((msg) => msg.error)?.error;
  if (refused) {
    throw new Error(`initialize refused (${refused.code}): ${refused.message}`);
  }
  // Throws for a revision the client does not support: MCP asks the
  // client to drop such a server.
  const session: McpSession = {
    ...(init.sessionId ? { id: init.sessionId } : {}),
    protocolVersion: negotiatedProtocolVersion(initializeResult(init.messages)),
  };
  try {
    await rpc(
      fetchImpl,
      server,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      session
    );
  } catch {
    // Best-effort: the handshake notification is fire-and-forget.
  }
  return session;
}

/** The `result` of the `initialize` response, if one came back. */
function initializeResult(messages: JsonRpcMessage[]): unknown {
  return messages.find((msg) => msg.result !== undefined)?.result;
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
  session: McpSession
): Promise<void> {
  if (!session.id) return;
  try {
    await fetchImpl(server.url, {
      method: "DELETE",
      headers: {
        ...server.headers,
        Accept: MCP_ACCEPT,
        ...sessionHeaders(session),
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
  session?: McpSession
): Promise<TMCPItem[]> {
  const { messages } = await rpc(
    fetchImpl,
    server,
    { jsonrpc: "2.0", id: `tools-${type}`, method: "tools/list", params: {} },
    session
  );
  for (const msg of messages) {
    const tools = (msg.result as { tools?: TMCPItem[] } | undefined)?.tools;
    if (Array.isArray(tools)) return tools;
  }
  return [];
}

// Suffix that keeps each `tools/call` id, and so its progress token, unique
// across concurrent calls of the same tool: MCP requires a request id never
// reused in a session and a progress token unique among active requests.
let callSequence = 0;

/**
 * `tools/call` over an already-open session (no handshake). Throws on a
 * JSON-RPC error, a missing result, or a transport failure. With
 * `options.onprogress` the request carries the request id as its
 * `progressToken` (as the MCP SDK does) and the server's
 * `notifications/progress` for it are reported as they stream in.
 */
export async function requestToolCall(
  fetchImpl: FetchLike,
  type: string,
  server: McpHttpServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  session?: McpSession,
  options?: ToolCallOptions
): Promise<string> {
  callSequence += 1;
  const id = `call-${type}-${toolName}-${callSequence}`;
  const onprogress = options?.onprogress;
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
        ...(onprogress ? { _meta: { progressToken: id } } : {}),
      },
    },
    session,
    onprogress
      ? (msg) => {
          if (msg.method !== "notifications/progress") return;
          const progress = readProgressNotification(msg.params, id);
          if (progress) onprogress(progress);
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
    const session = await openSession(fetchImpl, type, server);
    const tools = await requestTools(fetchImpl, type, server, session);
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
  const session = await openSession(fetchImpl, type, server);
  return requestToolCall(
    fetchImpl,
    type,
    server,
    toolName,
    args,
    session,
    options
  );
}
