/**
 * MCP protocol constants shared by the server-side client (core) and the
 * widget's own client (custom servers), so both ask for the same revision
 * and speak Streamable HTTP the same way.
 */

/**
 * The revision the client asks for in `initialize`: the latest one it
 * supports, as MCP asks. Progress `message` and Streamable HTTP both need
 * 2025-03-26 or later.
 */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

/**
 * Revisions the client can work with when a server answers `initialize`
 * with an older one; a server that answers with anything else is dropped,
 * as MCP asks of a client that does not support the server's version.
 */
export const MCP_SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [
  MCP_PROTOCOL_VERSION,
  "2025-03-26",
  "2024-11-05",
];

/**
 * Client capabilities sent with `initialize`. None of the optional ones
 * (roots, sampling, elicitation) — except that the widget's stdio client
 * states `sampling` when it can answer it, see `mcp-sampling.ts`.
 */
export const MCP_CLIENT_CAPABILITIES = {};

/** Streamable HTTP: every POST must accept both a JSON body and an SSE stream. */
export const MCP_ACCEPT = "application/json, text/event-stream";

/** Streamable HTTP: the session a stateful server issued at `initialize`. */
export const MCP_SESSION_ID_HEADER = "Mcp-Session-Id";

/** Streamable HTTP: the negotiated revision, on every request after `initialize`. */
export const MCP_PROTOCOL_VERSION_HEADER = "MCP-Protocol-Version";

/**
 * The revision the server answered `initialize` with, or the requested one
 * when it named none. Throws for a revision the client does not support.
 */
export function negotiatedProtocolVersion(initializeResult: unknown): string {
  const version = (
    initializeResult as { protocolVersion?: unknown } | undefined
  )?.protocolVersion;
  if (typeof version !== "string" || !version) return MCP_PROTOCOL_VERSION;
  if (!MCP_SUPPORTED_PROTOCOL_VERSIONS.includes(version)) {
    throw new Error(`Unsupported MCP protocol version: ${version}`);
  }
  return version;
}
