import type { ChatEventBus } from "../../providers/EventsProvider";
import logger from "../../../shared/logger";
import { serializeMcpToolResult } from "../../../shared/mcp-result";
import {
  MCP_ACCEPT,
  MCP_CLIENT_CAPABILITIES,
  MCP_PROTOCOL_VERSION,
  MCP_PROTOCOL_VERSION_HEADER,
  MCP_SESSION_ID_HEADER,
  negotiatedProtocolVersion,
} from "../../../shared/mcp-protocol";
import {
  MCP_INVALID_PARAMS,
  MCP_SAMPLING_CAPABILITIES,
  buildSamplingResult,
  readSamplingRequest,
  type McpSampler,
} from "../../../shared/mcp-sampling";
import {
  parseJsonRpcText,
  readJsonRpcResponse,
} from "../../../shared/mcp-stream";
import {
  readProgressNotification,
  type ProgressCallback,
  type ToolCallOptions,
} from "../../../shared/tool-progress";
import type { PlatformAdapter } from "../../providers/PlatformProvider/types";
import type { TMCPItem, TProcess } from "../../../types";

type THttpServer = {
  url: string;
  headers?: Record<string, string>;
  abortController?: AbortController;
  /**
   * `Mcp-Session-Id` captured from the `initialize` response for stateful
   * (Streamable HTTP session) servers. Echoed on every subsequent request
   * and used to terminate the session (`DELETE`) on teardown. Absent for
   * stateless servers.
   */
  sessionId?: string;
  /**
   * Protocol revision the server answered `initialize` with. Streamable
   * HTTP requires it in `MCP-Protocol-Version` on every later request;
   * unset until the handshake, so `initialize` itself goes without it.
   */
  protocolVersion?: string;
};

const getParams = (config: Record<string, unknown>) => {
  let command = "";
  const env: Record<string, string> = {};
  let args = "";

  Object.entries(config).forEach(([key, value]) => {
    if (key === "env") {
      Object.entries(value as Record<string, string>).forEach(([k, v]) => {
        env[k] = v;
      });
    }

    if (key === "command") {
      command = value as string;
    }

    if (key === "args") {
      args = (value as string[]).join(" ");
    }
  });

  const commandLine = `${command} ${args}`;

  return { commandLine, env };
};

// What the console may show of a server's config. The logger prints at
// `debug` unless the host lowers it, and an MCP config is where users paste
// credentials: `headers` and `env` values, a token in the URL's userinfo,
// query or path (Zapier and Pipedream put the secret in the path),
// `--api-key …` among a stdio server's args or inside its `command`. Log
// names and keys, never those values. Errors count too: a fetch of a URL
// with userinfo rejects with the whole URL in its message. The per-server
// log in settings still shows the full URL and command line — that is the
// user's own config shown back to them.

/** A server URL for the console: its origin, and whether it has a path. */
const urlForLog = (url: string): string => {
  try {
    const { origin, pathname } = new URL(url);
    if (origin === "null") return "(URL)";
    return pathname && pathname !== "/" ? `${origin}/…` : origin;
  } catch {
    return "(unparsable URL)";
  }
};

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi;

/** Text for the console with every URL in it cut down by {@link urlForLog}. */
const redactUrls = (text: string): string =>
  text.replace(URL_IN_TEXT, (url) => urlForLog(url));

/**
 * An error for the console, or for a message that leaves this class: its
 * name and message with the URLs cut down. Never the error object itself,
 * whose message, stack and cause the console prints in full.
 */
const errorForLog = (error: unknown): string =>
  redactUrls(
    error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  );

/** An error the MCP server answered a call with, as opposed to a transport one. */
class McpToolError extends Error {}

/**
 * A stdio server's config for the console: the executable's name, not its
 * path or arguments — `command` may hold a whole command line.
 */
const commandForLog = (config: Record<string, unknown>) => {
  const words =
    typeof config.command === "string"
      ? config.command.trim().split(/\s+/)
      : [];
  const executable = words[0]?.split(/[\\/]/).pop() || null;
  return {
    command: executable,
    argCount:
      Math.max(words.length - 1, 0) +
      (Array.isArray(config.args) ? config.args.length : 0),
  };
};

// How long a stdio tool call may stay silent before it is given up. A
// progress notification restarts the wait (MCP lets a client reset the
// timeout on progress), but never past the overall ceiling below, which MCP
// asks clients to keep regardless of progress. A caller that knows its job
// runs longer moves the ceiling with `ToolCallOptions.maxTimeoutMs`.
const STDIO_CALL_TIMEOUT_MS = 30000;
const STDIO_CALL_MAX_TIMEOUT_MS = 10 * 60 * 1000;

/** The overall ceiling of one stdio call: the caller's, if it is a usable one. */
const stdioCallCeiling = (options: ToolCallOptions | undefined): number => {
  const asked = options?.maxTimeoutMs;
  return typeof asked === "number" && Number.isFinite(asked) && asked > 0
    ? asked
    : STDIO_CALL_MAX_TIMEOUT_MS;
};

const isHttpServer = (config: Record<string, unknown>): boolean => {
  return typeof config.url === "string";
};

// A config is startable when it names a transport: `url` (HTTP) or
// `command` (stdio). Hosts may store marker entries with an empty config —
// e.g. DocSpace agent whitelist markers for server-executed system MCP
// servers, whose real config never leaves the backend. Those must not
// reach the start path: there is nothing to spawn or fetch, and they are
// not this runtime's servers to run.
const isStartable = (config: Record<string, unknown>): boolean => {
  return isHttpServer(config) || typeof config.command === "string";
};

/**
 * A JSON-RPC message is a plain object; primitives and arrays that a
 * server happens to print are not ours to interpret. Batches (arrays) are
 * not part of the MCP stdio transport since 2025-06-18.
 */
const isJsonRpcMessage = (value: unknown): value is JsonRpcMessage => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

/**
 * Whether a host `TProcess` handle refers to a live process. Only hosts that
 * expose the native id on the handle (ONLYOFFICE desktop's `ExternalProcess`)
 * can be checked; a handle without `id` is trusted. A missing or negative id
 * is the desktop's way of saying the spawn was refused.
 */
const hostSpawnSucceeded = (process: TProcess): boolean => {
  if (!("id" in (process as object))) return true;
  const id = (process as unknown as { id?: unknown }).id;
  return typeof id === "number" && id >= 0;
};

const getHttpParams = (
  config: Record<string, unknown>
): { url: string; headers: Record<string, string> } => {
  const url = config.url as string;
  const headers = (config.headers as Record<string, string>) || {};
  return { url, headers };
};

let clientInfo: { name: string; version: string } = {
  name: "ai-chat",
  version: "1.0.0",
};

export const setClientInfo = (info: { name: string; version: string }) => {
  clientInfo = info;
};

export const getClientInfo = () => clientInfo;

const MAX_LOG_LINES = 1000;

/**
 * Upper bound for an unterminated stdout line kept between chunks. A
 * `tools/list` answer with big schemas runs to a few hundred KB; anything
 * past this is not a JSON-RPC message we are waiting for, so the buffer is
 * dropped rather than grown without limit.
 */
const MAX_STDOUT_BUFFER = 4 * 1024 * 1024;

/**
 * Delay between a `notifications/tools/list_changed` and the `tools/list`
 * it triggers. Servers that rebuild their catalog fire one notification per
 * registered tool; one listing after the burst is enough.
 */
const LIST_CHANGED_DEBOUNCE_MS = 250;

/**
 * Upper bound a `tools/call` result is held back while the catalog it
 * changed is re-listed (see `waitForToolsRefresh`). The re-listing itself
 * is one stdio round trip; the bound only matters for a server that never
 * answers it.
 */
const TOOLS_REFRESH_WAIT_MS = 1500;

/**
 * Pause between unanswered `initialize` attempts to a stdio server. The
 * first attempt goes out as soon as the process is started; this only
 * paces the re-sends for a server that is slow to read its stdin.
 */
const INIT_RETRY_MS = 1000;

/** Shape of one JSON-RPC 2.0 message read off a server's stdout. */
type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
};

/** Answers one request a server sent to the client, under the request's id. */
type ServerRequestReply = {
  result(value: unknown): void;
  error(reason: unknown, code?: number): void;
};

/**
 * Per-server bookkeeping for `tools/list` refreshes requested by
 * `notifications/tools/list_changed`: a pending debounce timer, whether a
 * listing is already on the wire, and whether another notification arrived
 * while it was — in which case one more listing follows the answer.
 */
type ToolsRefreshState = {
  timer?: ReturnType<typeof setTimeout>;
  inFlight: boolean;
  queued: boolean;
  /**
   * Set once a `tools/list` error has already sent this process back
   * through `initialize`. One retry per process: a server that keeps
   * refusing the listing is broken, not un-initialized.
   */
  reinitialized?: boolean;
  /**
   * A refused `tools/list` sent the process back through `initialize` and
   * the listing that follows the handshake has not gone out yet: the
   * refresh is not over, so `waitForToolsRefresh` callers stay parked.
   */
  reinitPending?: boolean;
};

/** The error a call cancelled through `ToolCallOptions.signal` rejects with. */
const abortError = (): Error => {
  const error = new Error("The tool call was cancelled");
  error.name = "AbortError";
  return error;
};

/**
 * The `_meta` of a `tools/call`: the caller's `meta` plus the progress
 * token, which wins over a `progressToken` of the caller's. Nothing when
 * there is neither, so the request keeps its shape.
 */
const callMeta = (
  options: ToolCallOptions | undefined,
  progressToken: string | undefined
): { _meta?: Record<string, unknown> } => {
  const meta = options?.meta;
  if (!progressToken && (!meta || Object.keys(meta).length === 0)) return {};
  return {
    _meta: { ...meta, ...(progressToken ? { progressToken } : {}) },
  };
};

class CustomServers {
  customServers: Record<string, Record<string, unknown>>;
  startedCustomServers: Record<string, string>;
  initedCustomServers: Record<string, boolean>;
  /**
   * Servers whose `tools/list` has been answered at least once since they
   * started. `waitUntilReady` checks this rather than the tool count: a
   * server may legitimately list zero tools, and a `list_changed` refresh
   * can shrink a list to zero — neither should stall a send.
   */
  listedCustomServers: Record<string, boolean>;
  /**
   * `capabilities` from each server's `initialize` result. Read for
   * diagnostics only: a server that advertises `tools.listChanged` is
   * expected to push `notifications/tools/list_changed`, one that does not
   * will never refresh its catalog until restarted.
   */
  serverCapabilities: Record<string, Record<string, unknown>>;
  stoppedCustomServers: string[];
  customServersProcesses: Record<string, TProcess>;
  httpServers: Record<string, THttpServer>;
  customServersLogs: Record<string, string[]>;
  tools: Record<string, TMCPItem[]>;
  /**
   * `instructions` from each server's `initialize` result — the server's
   * own hint on how its tools are meant to be used. Stated once at
   * handshake time and per server (not per tool), so it is kept beside
   * the tool map and handed to the engine as `actionArgs.toolInstructions`.
   */
  instructions: Record<string, string>;
  private _pendingRequests: Map<
    string,
    { resolve: (value: unknown) => void; reject: (reason: unknown) => void }
  >;
  /**
   * Progress listeners of running stdio tool calls, by the
   * `progressToken` the call carried (its request id). Fed by
   * `notifications/progress`; removed when the call settles.
   */
  private progressListeners: Map<string, ProgressCallback>;
  /**
   * Unterminated tail of a stdio server's stdout, per server. The host
   * hands chunks over as the pipe delivers them, so a message may arrive
   * split across two `onprocess` calls or share one call with its
   * neighbour; messages are cut on `\n` and the remainder waits here.
   */
  private stdoutBuffers: Record<string, string>;
  private toolsRefresh: Record<string, ToolsRefreshState>;
  /**
   * Number of unanswered `tools/call` requests per stdio server. A
   * `list_changed` that lands while one is open announces a catalog the
   * call itself changed (e.g. a document of another type was opened), so
   * it is listed right away instead of being debounced as a burst.
   */
  private callsInFlight: Record<string, number>;
  /**
   * Number of requests a stdio server sent that are not answered yet
   * (a `sampling/createMessage` waiting for the model). While one is open
   * the server's `tools/call` requests are not given up as idle, see
   * `callTimers`.
   */
  private serverRequestsOpen: Record<string, number>;
  /**
   * Re-arms the timeout of every open `tools/call`, per stdio server.
   * Called when the server's own requests start and finish: a tool that
   * waits for the model's answer is busy, not silent.
   */
  private callTimers: Record<string, Set<() => void>>;
  /** Callers of `waitForToolsRefresh` parked until the refresh settles. */
  private refreshWaiters: Record<string, Array<() => void>>;
  private requestCounter: number;
  private platform: PlatformAdapter;
  private eventBus: ChatEventBus;
  /**
   * Runs the model requests stdio servers ask for with
   * `sampling/createMessage`. Unset, the client neither advertises the
   * `sampling` capability nor answers the request.
   */
  private sampler?: McpSampler;

  constructor(
    platform: PlatformAdapter,
    eventBus: ChatEventBus,
    sampler?: McpSampler
  ) {
    this.platform = platform;
    this.eventBus = eventBus;
    this.sampler = sampler;
    this.customServers = {};
    this.startedCustomServers = {};
    this.initedCustomServers = {};
    this.listedCustomServers = {};
    this.serverCapabilities = {};
    this.customServersProcesses = {};
    this.httpServers = {};
    this.customServersLogs = {};
    this.tools = {};
    this.instructions = {};
    this.stoppedCustomServers = [];
    this._pendingRequests = new Map();
    this.progressListeners = new Map();
    this.stdoutBuffers = {};
    this.toolsRefresh = {};
    this.callsInFlight = {};
    this.serverRequestsOpen = {};
    this.callTimers = {};
    this.refreshWaiters = {};
    this.requestCounter = 0;
  }

  /**
   * Set or clear the {@link McpSampler}. The capability is stated at
   * `initialize`, so this takes effect for servers started afterwards —
   * call it before `startCustomServers`.
   */
  setSampler = (sampler: McpSampler | undefined) => {
    this.sampler = sampler;
  };

  /**
   * Capabilities for a stdio `initialize`. `sampling` is offered only
   * here: a stdio server's requests arrive on the stdout the client
   * already reads, while over Streamable HTTP they travel on a stream
   * this client does not open.
   */
  private stdioCapabilities = () =>
    this.sampler ? MCP_SAMPLING_CAPABILITIES : MCP_CLIENT_CAPABILITIES;

  /**
   * Monotonic per-instance suffix for request ids. `Date.now()` collided
   * when two listings were issued within the same millisecond (initial
   * `tools/list` plus a `list_changed` refresh), and the later answer was
   * then dropped as a duplicate.
   */
  private nextRequestId = (): number => {
    this.requestCounter += 1;
    return this.requestCounter;
  };

  /** Use platform fetchProxy if available, otherwise standard fetch */
  private platformFetch = (
    url: string,
    init?: RequestInit
  ): Promise<Response> => {
    const proxy = this.platform.fetchProxy;
    return proxy ? proxy(url, init) : fetch(url, init);
  };

  /**
   * JSON-RPC request headers for an HTTP server, echoing the captured
   * `Mcp-Session-Id` when the server issued one so stateful sessions keep
   * routing to the same session. Stateless servers carry no session id and
   * the header is simply omitted.
   */
  private httpHeaders = (server: THttpServer): Record<string, string> => {
    // A configured `accept` in any letter case would be sent next to ours
    // and merged by fetch; Streamable HTTP fixes its value, so ours wins.
    const configured = Object.fromEntries(
      Object.entries(server.headers ?? {}).filter(
        ([name]) => name.toLowerCase() !== "accept"
      )
    );
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...configured,
      // Streamable HTTP: a POST must accept both a JSON body and a stream.
      Accept: MCP_ACCEPT,
    };
    if (server.sessionId) headers[MCP_SESSION_ID_HEADER] = server.sessionId;
    if (server.protocolVersion) {
      headers[MCP_PROTOCOL_VERSION_HEADER] = server.protocolVersion;
    }
    return headers;
  };

  /**
   * Terminate a stateful MCP session (Streamable HTTP `DELETE` with the
   * `Mcp-Session-Id` header). Best-effort and never throws: stateless
   * servers issue no session id (nothing to close), and a server that does
   * not support client-initiated termination answers `405` — both are fine.
   */
  /** Whether the client supports the revision an `initialize` answer names. */
  private supportsRevisionOf = (msg: JsonRpcMessage): boolean => {
    try {
      negotiatedProtocolVersion(msg.result);
      return true;
    } catch {
      return false;
    }
  };

  /**
   * `notifications/initialized` over HTTP, which MCP requires after every
   * successful `initialize` (the stdio path sends it in `sendInitialized`).
   * Best-effort: a server answers it with `202` and no body.
   */
  private sendHttpInitialized = async (server: THttpServer): Promise<void> => {
    try {
      await this.platformFetch(server.url, {
        method: "POST",
        headers: this.httpHeaders(server),
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }),
      });
    } catch (error) {
      logger.info("[mcp] notifications/initialized failed (best-effort)", {
        url: urlForLog(server.url),
        error: errorForLog(error),
      });
    }
  };

  private closeHttpSession = async (server: THttpServer): Promise<void> => {
    if (!server.sessionId) return;
    try {
      await this.platformFetch(server.url, {
        method: "DELETE",
        headers: {
          ...server.headers,
          [MCP_SESSION_ID_HEADER]: server.sessionId,
          ...(server.protocolVersion
            ? { [MCP_PROTOCOL_VERSION_HEADER]: server.protocolVersion }
            : {}),
        },
      });
    } catch (error) {
      logger.info("[mcp] closeHttpSession failed (best-effort)", {
        url: urlForLog(server.url),
        error: errorForLog(error),
      });
    }
  };

  /**
   * Record the `instructions` an `initialize` result carried, if any. The
   * entry is dropped when the field is absent or blank rather than left
   * alone, so a server that stops advertising instructions (or is
   * restarted against a different backend) doesn't keep injecting the
   * stale text into the system prompt.
   */
  private captureInstructions = (type: string, result: unknown) => {
    const text = (result as { instructions?: unknown } | undefined)
      ?.instructions;
    if (typeof text === "string" && text.trim().length > 0) {
      this.instructions[type] = text;
      logger.info("[mcp] initialize instructions captured", {
        type,
        length: text.length,
      });
      return;
    }
    delete this.instructions[type];
  };

  private _appendLog(type: string, line: string) {
    const logs = this.customServersLogs[type];
    if (!logs) return;
    logs.push(line);
    if (logs.length > MAX_LOG_LINES) {
      logs.splice(0, logs.length - MAX_LOG_LINES);
    }
  }

  /** Output of a stdio process, as the host delivers it. */
  onProcess = (type: string, t: number, message: string) => {
    this.receive(type, t, message, false);
  };

  /**
   * One chunk of a server's output. `viaHttp` marks the body of an HTTP
   * response fed through the same parser: the transport is told by where
   * the message came from, not by what is registered under the name — a
   * stdio process may still sit there after the server was re-registered
   * with a `url`.
   */
  private receive = (
    type: string,
    t: number,
    message: string,
    viaHttp: boolean
  ) => {
    logger.info("[mcp] onProcess", {
      type,
      stream: t === 0 ? "stdout" : t === 1 ? "stderr" : "exit",
      length: message?.length ?? 0,
      // The exit line carries an error, which may name the server's URL.
      preview:
        typeof message === "string"
          ? redactUrls(message.slice(0, 200))
          : message,
    });
    if (t === 0) {
      for (const msg of this.consumeStdout(type, message)) {
        this.handleJsonRpcMessage(type, msg, viaHttp);
      }
    }

    const timestamp = new Date().toLocaleString();
    switch (t) {
      case 0: {
        this._appendLog(type, `${timestamp}: ${message}\n`);
        break;
      }
      case 1: {
        this._appendLog(type, `${timestamp}: ${message}\n`);
        break;
      }
      case 2: {
        this._appendLog(type, `${timestamp}: [stop] ${message}\n`);
        this.stoppedCustomServers.push(type);
        // A dead process answers nothing: drop the half-line it left behind
        // and any listing we were still waiting on, so the next start
        // begins from a clean slate.
        this.resetStdioState(type);
        break;
      }
      default:
        break;
    }
  };

  /**
   * Cut a stdout chunk into complete JSON-RPC messages. Lines end on `\n`
   * (stdio transport rule); the unterminated tail is either a message the
   * host delivered whole without a newline (the HTTP paths feed responses
   * through here that way, and some hosts trim lines) — parsed right away —
   * or a partial object kept for the next chunk. A tail that cannot be the
   * start of an object is a stray log line and is discarded, otherwise one
   * bad print would poison every message that follows it.
   */
  private consumeStdout = (type: string, chunk: string): JsonRpcMessage[] => {
    const combined = (this.stdoutBuffers[type] ?? "") + chunk;
    const lines = combined.split("\n");
    const tail = lines.pop() ?? "";
    const messages: JsonRpcMessage[] = [];

    for (const line of lines) {
      const parsed = this.parseJsonRpcLine(type, line);
      if (parsed) messages.push(parsed);
    }

    const trimmed = tail.trim();
    if (trimmed.length === 0) {
      this.stdoutBuffers[type] = "";
      return messages;
    }

    try {
      const parsed = JSON.parse(trimmed) as unknown;
      this.stdoutBuffers[type] = "";
      if (isJsonRpcMessage(parsed)) messages.push(parsed);
      return messages;
    } catch {
      // Not (yet) a whole message.
    }

    if (trimmed.startsWith("{") && trimmed.length <= MAX_STDOUT_BUFFER) {
      this.stdoutBuffers[type] = tail;
    } else {
      this.stdoutBuffers[type] = "";
      logger.warn("[mcp] stdout line is not JSON-RPC, dropped", {
        type,
        length: tail.length,
        preview: tail.slice(0, 200),
      });
    }
    return messages;
  };

  private parseJsonRpcLine = (
    type: string,
    line: string
  ): JsonRpcMessage | null => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return null;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (isJsonRpcMessage(parsed)) return parsed;
      logger.debug("[mcp] stdout JSON is not a JSON-RPC message", {
        type,
        preview: trimmed.slice(0, 200),
      });
    } catch (err) {
      logger.warn("[mcp] stdout line JSON.parse failed", {
        type,
        length: line.length,
        preview: line.slice(0, 200),
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return null;
  };

  /**
   * Route one message by JSON-RPC shape: `method` without `id` is a
   * notification from the server, `method` with `id` is a request the
   * server expects us to answer, anything else with an `id` is a response
   * to something we sent.
   */
  private handleJsonRpcMessage = (
    type: string,
    msg: JsonRpcMessage,
    viaHttp = false
  ) => {
    const hasId = msg.id !== null && msg.id !== undefined;
    const method = typeof msg.method === "string" ? msg.method : null;

    if (method && !hasId) {
      this.handleNotification(type, method, msg.params);
      return;
    }
    if (method && hasId) {
      this.handleServerRequest(
        type,
        msg.id as string | number,
        method,
        msg.params,
        viaHttp
      );
      return;
    }
    if (!hasId || msg.jsonrpc !== "2.0") return;

    const jsonId = String(msg.id);

    if (jsonId === `init-${type}` && msg.error) {
      // A refused `initialize` (e.g. mcp-go's "duplicate initialize
      // received" when the retry loop sent a second one before the first
      // was answered) is not a handshake. Treating it as one re-sent
      // `notifications/initialized` and, on a fresh process, would have
      // marked a server ready that never accepted us.
      logger.warn("[mcp] initialize rejected by server", {
        type,
        error: msg.error,
      });
      this.endReinit(type);
    } else if (jsonId === `init-${type}` && !this.supportsRevisionOf(msg)) {
      // MCP asks a client to drop a server whose revision it does not
      // support; the server stays not ready.
      logger.warn("[mcp] unsupported protocol version", {
        type,
        protocolVersion: (msg.result as { protocolVersion?: unknown })
          ?.protocolVersion,
      });
      this.endReinit(type);
    } else if (jsonId === `init-${type}`) {
      // A lenient server answers every `initialize` the retry loop sent
      // before the first answer came back; only the first one completes
      // the handshake, the rest would re-send `initialized` and re-list.
      const alreadyInited = this.initedCustomServers[type] === true;
      this.captureInstructions(type, msg.result);
      this.captureCapabilities(type, msg.result);
      this.initedCustomServers[type] = true;
      this.stoppedCustomServers = this.stoppedCustomServers.filter(
        (s) => s !== type
      );
      if (!alreadyInited) {
        this.sendInitialized(type);
        // List on the answer itself rather than on the retry loop's next
        // tick, which kept a stdio server's tools out of the chat for up to
        // a second more. HTTP servers are listed by `initHttpServer`.
        if (this.customServersProcesses[type]) void this.getToolsFromMCP(type);
      }
    }

    if (jsonId.startsWith(`tools-${type}`)) {
      this.handleToolsListResponse(type, msg);
    }

    // Dispatch to pending request resolvers
    const pending = this._pendingRequests.get(jsonId);
    if (pending) {
      this._pendingRequests.delete(jsonId);
      if (msg.error) {
        pending.reject(
          new Error(`MCP tool error (${msg.error.code}): ${msg.error.message}`)
        );
      } else {
        pending.resolve(serializeMcpToolResult(msg.result));
      }
    }
  };

  private handleToolsListResponse = (type: string, msg: JsonRpcMessage) => {
    const state = this.toolsRefresh[type];
    if (state) state.inFlight = false;

    const tools = (msg.result as { tools?: unknown } | undefined)?.tools;
    if (Array.isArray(tools)) {
      this.tools[type] = tools as TMCPItem[];
      this.listedCustomServers[type] = true;
      logger.info("[mcp] tools/list answered", { type, count: tools.length });
      this.eventBus.emit("tools-changed");
    } else {
      logger.warn("[mcp] tools/list answered without a tool array", {
        type,
        error: msg.error,
      });
      this.reinitializeAfterListingError(type, msg);
    }

    // A `list_changed` that landed while this listing was on the wire may
    // describe a catalog newer than the one just received — list once more.
    if (state?.queued) {
      state.queued = false;
      void this.getToolsFromMCP(type);
    }
    this.releaseRefreshWaiters(type);
  };

  /**
   * A `tools/list` refused with a JSON-RPC error on a stdio server almost
   * always means the session was never initialized from the server's point
   * of view — the process was restarted under a stale `inited` flag, or the
   * server dropped the session. Run the handshake again, once per process;
   * the new `initialize` answer then re-issues `tools/list`. A server that
   * still refuses stays empty and its log shows why.
   */
  private reinitializeAfterListingError = (
    type: string,
    msg: JsonRpcMessage
  ) => {
    if (!msg.error || !this.customServersProcesses[type]) return;
    const state = (this.toolsRefresh[type] ??= {
      inFlight: false,
      queued: false,
    });
    if (state.reinitialized) return;
    state.reinitialized = true;
    state.reinitPending = true;
    logger.warn("[mcp] tools/list rejected — re-running initialize", {
      type,
      error: msg.error,
    });
    this.initedCustomServers[type] = false;
    this.initCustomServer(type);
  };

  /**
   * Notifications the server pushes on its own. The tools catalog is
   * acted on: `list_changed` carries no payload, it just marks the list
   * stale, so the reaction is a fresh `tools/list`. `progress` goes to the
   * running call that asked for it (see `callToolFromStdioMCP`). Prompts
   * and resources are not consumed by the widget, so their `list_changed`
   * is only logged.
   */
  private handleNotification = (
    type: string,
    method: string,
    params: unknown
  ) => {
    switch (method) {
      case "notifications/tools/list_changed": {
        logger.info("[mcp] tools/list_changed received", { type });
        this.scheduleToolsRefresh(type);
        break;
      }
      case "notifications/progress": {
        const token = (params as { progressToken?: unknown } | undefined)
          ?.progressToken;
        const listener =
          token === undefined
            ? undefined
            : this.progressListeners.get(String(token));
        const progress = listener
          ? readProgressNotification(params, token as string | number)
          : undefined;
        if (listener && progress) listener(progress);
        break;
      }
      case "notifications/prompts/list_changed":
      case "notifications/resources/list_changed":
      case "notifications/resources/updated":
      case "notifications/message": {
        logger.debug("[mcp] notification ignored", { type, method, params });
        break;
      }
      default: {
        logger.debug("[mcp] unknown notification", { type, method });
        break;
      }
    }
  };

  /**
   * Requests the server sends *to* the client, by method; a new kind of
   * request is a new entry. Anything not listed (roots, elicitation) is
   * answered with JSON-RPC "method not found" by `handleServerRequest`.
   */
  private serverRequests: Record<
    string,
    (params: unknown, reply: ServerRequestReply) => void
  > = {
    // A server that health-checks its client keeps the pipe open on this.
    ping: (_params, reply) => reply.result({}),

    "sampling/createMessage": (params, reply) => {
      const sampler = this.sampler;
      if (!sampler) {
        // Never advertised, so a compliant server does not get here.
        reply.error("Method not found: sampling/createMessage", -32601);
        return;
      }
      const request = readSamplingRequest(params);
      if (!request) {
        reply.error(
          "sampling/createMessage: no text in messages",
          MCP_INVALID_PARAMS
        );
        return;
      }
      // `Promise.resolve().then` so a sampler that throws synchronously is
      // answered with an error too, not left as an unanswered request.
      Promise.resolve()
        .then(() => sampler(request))
        .then(
          (answer) => reply.result(buildSamplingResult(answer)),
          (error: unknown) =>
            reply.error(error instanceof Error ? error.message : error)
        );
    },
  };

  /**
   * Answer a request from the server. Every request gets a response —
   * a result, the handler's error, or "method not found" — since an
   * unanswered one can block the server's own loop. The response goes to
   * the process that asked: an answer that arrives after the server was
   * restarted is dropped, the new process never sent that id.
   *
   * Only a stdio process is answered. HTTP responses are routed through
   * the same parser, but a request inside one has no channel to be
   * answered on and was never offered a capability — it is ignored, so a
   * remote server cannot start a model call this way. That holds even
   * when a stdio process is still registered under the server's name.
   *
   * While a request is open the server's `tools/call` requests keep
   * waiting past the idle timeout (see `callTimers`).
   */
  private handleServerRequest = (
    type: string,
    id: string | number,
    method: string,
    params?: unknown,
    viaHttp = false
  ) => {
    const asker = this.customServersProcesses[type];
    if (viaHttp || !asker) {
      logger.warn("[mcp] request from a server without a process, ignored", {
        type,
        method,
        viaHttp,
      });
      return;
    }
    this.countServerRequest(type, 1);
    let open = true;
    const settle = () => {
      if (!open) return;
      open = false;
      this.countServerRequest(type, -1);
    };
    const write = (body: Record<string, unknown>) => {
      settle();
      if (this.customServersProcesses[type] !== asker) {
        logger.info("[mcp] server request answered after restart, dropped", {
          type,
          method,
        });
        return;
      }
      this.writeStdio(type, { jsonrpc: "2.0", id, ...body });
    };
    const reply: ServerRequestReply = {
      result: (value) => write({ result: value }),
      error: (reason, code = -32603) => {
        logger.warn("[mcp] server request failed", {
          type,
          method,
          code,
          error: String(reason),
        });
        write({ error: { code, message: String(reason) } });
      },
    };

    const handler = this.serverRequests[method];
    if (!handler) {
      reply.error(`Method not found: ${method}`, -32601);
      return;
    }
    handler(params, reply);
  };

  /**
   * Count a server's request in or out, and re-arm the open tool calls of
   * that server so they pick up the change. The count belongs to the
   * process, so it may already be gone when a late answer counts out.
   */
  private countServerRequest = (type: string, delta: 1 | -1) => {
    const open = Math.max(0, (this.serverRequestsOpen[type] ?? 0) + delta);
    if (open > 0) this.serverRequestsOpen[type] = open;
    else delete this.serverRequestsOpen[type];
    for (const arm of this.callTimers[type] ?? []) arm();
  };

  /**
   * Second half of the handshake. Until the client sends
   * `notifications/initialized` a compliant server holds back every
   * notification of its own, `tools/list_changed` included, so without
   * this the catalog would never refresh. Sent to stdio servers only —
   * the HTTP path negotiates its session in `initHttpServer`.
   */
  private sendInitialized = (type: string) => {
    if (!this.customServersProcesses[type]) return;
    this.writeStdio(type, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
  };

  private writeStdio = (type: string, message: unknown) => {
    const process = this.customServersProcesses[type];
    if (!process) return;
    try {
      process.stdin(`${JSON.stringify(message)}\n`);
    } catch (error) {
      logger.error(`[mcp] stdin write failed for ${type}:`, errorForLog(error));
    }
  };

  private captureCapabilities = (type: string, result: unknown) => {
    const capabilities = (
      result as { capabilities?: Record<string, unknown> } | undefined
    )?.capabilities;
    if (capabilities && typeof capabilities === "object") {
      this.serverCapabilities[type] = capabilities;
      const tools = capabilities.tools as { listChanged?: unknown } | undefined;
      logger.info("[mcp] server capabilities", {
        type,
        toolsListChanged: tools?.listChanged === true,
      });
      return;
    }
    delete this.serverCapabilities[type];
  };

  /**
   * Coalesce `list_changed` bursts into one `tools/list`. While a listing
   * is already in flight the refresh is queued behind it instead of being
   * sent in parallel, so answers can't land out of order and overwrite a
   * newer catalog with an older one.
   *
   * A notification that arrives while a `tools/call` to the same server is
   * open is not debounced: the server announces the catalog that call
   * produced, and the call's result is held until the new list is in (see
   * `waitForToolsRefresh`) so the next model turn is built from it.
   */
  private scheduleToolsRefresh = (type: string) => {
    if (!this.customServersProcesses[type]) return;
    const state = (this.toolsRefresh[type] ??= {
      inFlight: false,
      queued: false,
    });
    if (state.inFlight) {
      state.queued = true;
      return;
    }
    if ((this.callsInFlight[type] ?? 0) > 0) {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = undefined;
      }
      void this.getToolsFromMCP(type);
      return;
    }
    if (state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = undefined;
      void this.getToolsFromMCP(type);
    }, LIST_CHANGED_DEBOUNCE_MS);
  };

  /** No `list_changed` refresh is pending, on the wire, queued, or re-initializing. */
  private isToolsRefreshIdle = (type: string): boolean => {
    const state = this.toolsRefresh[type];
    return (
      !state ||
      (!state.timer && !state.inFlight && !state.queued && !state.reinitPending)
    );
  };

  /**
   * The re-initialize a refused listing started ended without a new
   * listing (refused, unsupported, given up): release the parked callers.
   */
  private endReinit = (type: string) => {
    const state = this.toolsRefresh[type];
    if (!state?.reinitPending) return;
    state.reinitPending = false;
    this.releaseRefreshWaiters(type);
  };

  /** Resolve every `waitForToolsRefresh` caller once the refresh is over. */
  private releaseRefreshWaiters = (type: string) => {
    if (!this.isToolsRefreshIdle(type)) return;
    const waiters = this.refreshWaiters[type];
    if (!waiters) return;
    delete this.refreshWaiters[type];
    for (const release of waiters) release();
  };

  /**
   * Resolve once no `list_changed` refresh is pending for `type` — right
   * away when there is none, otherwise when the re-listing is answered
   * (or the process exits). Bounded by `timeoutMs` so a server that never
   * answers its listing cannot hold a tool result back indefinitely.
   */
  waitForToolsRefresh = (
    type: string,
    timeoutMs = TOOLS_REFRESH_WAIT_MS
  ): Promise<void> => {
    if (this.isToolsRefreshIdle(type)) return Promise.resolve();
    return new Promise((resolve) => {
      const waiters = (this.refreshWaiters[type] ??= []);
      const release = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const list = this.refreshWaiters[type];
        if (list) {
          const at = list.indexOf(release);
          if (at !== -1) list.splice(at, 1);
          if (list.length === 0) delete this.refreshWaiters[type];
        }
        logger.warn("[mcp] tools/list refresh not answered in time", {
          type,
          timeoutMs,
        });
        resolve();
      }, timeoutMs);
      waiters.push(release);
    });
  };

  /**
   * Forget everything tied to one stdio process: the partial stdout line,
   * the pending refresh timer and the in-flight/queued listing flags, plus
   * the "has listed" mark. Called on exit, restart and delete.
   */
  private resetStdioState = (type: string) => {
    delete this.stdoutBuffers[type];
    const state = this.toolsRefresh[type];
    if (state?.timer) clearTimeout(state.timer);
    delete this.toolsRefresh[type];
    // Nothing will answer a listing on a dead or restarted process.
    this.releaseRefreshWaiters(type);
    delete this.listedCustomServers[type];
    delete this.serverCapabilities[type];
    // Its unanswered requests died with it: open calls wait as idle again.
    delete this.serverRequestsOpen[type];
    for (const arm of this.callTimers[type] ?? []) arm();
  };

  setCustomServers = (servers: {
    mcpServers: Record<string, Record<string, unknown>>;
  }) => {
    // When the host backend runs the registered servers itself, none of
    // them are this runtime's to start or list — their tools and permission
    // cards come back via `api.tools.listSystemTools`. Keeping the map here
    // would connect every server twice (browser + backend) and render a
    // duplicate card per server.
    if (this.platform.customServersExecutedByHost) {
      logger.info("[mcp] setCustomServers skipped — host executes them", {
        receivedKeys: Object.keys(servers?.mcpServers ?? {}),
      });
      this.customServers = {};
      // Nothing runs locally, so no started server will ever emit
      // `tools-changed` — fire it here so consumers refetch the system
      // listing after a config change (a removed server would otherwise
      // linger in the permission list, and a new one would spin forever).
      this.eventBus.emit("tools-changed");
      return;
    }
    // Keep only startable entries; non-startable markers are dropped here
    // so every consumer of the map (start, ready-wait, settings cards)
    // sees the same filtered set.
    const startable: Record<string, Record<string, unknown>> = {};
    const skipped: string[] = [];
    for (const [type, config] of Object.entries(servers?.mcpServers ?? {})) {
      if (isStartable(config)) {
        startable[type] = config;
      } else {
        skipped.push(type);
      }
    }
    logger.info("[mcp] setCustomServers", {
      receivedKeys: servers ? Object.keys(servers) : null,
      mcpServersType: typeof servers?.mcpServers,
      mcpServersKeys: servers?.mcpServers
        ? Object.keys(servers.mcpServers)
        : null,
      skippedNonStartable: skipped,
    });
    this.customServers = startable;
  };

  getServerType = (name: string) => {
    // Resolve by actual tool ownership — MCP servers expose their tool
    // names verbatim (no server-name prefix), so prefix-matching the
    // configured server keys (as `HostToolSource` does) misses every
    // MCP tool. Fall back to prefix-matching only if no live tool list
    // claims the name, so a tool-call that fires before `tools/list`
    // finishes still has a chance to route to the right server when
    // the model happens to use a prefixed name.
    for (const [serverType, tools] of Object.entries(this.tools)) {
      if (tools.some((t) => t.name === name)) {
        return serverType;
      }
    }
    const keys = Object.keys(this.customServers).sort(
      (a, b) => b.length - a.length
    );
    for (const serverType of keys) {
      if (name.startsWith(`${serverType}_`)) {
        return serverType;
      }
    }
    return "";
  };

  startCustomServers = () => {
    logger.info("[mcp] startCustomServers", {
      customServersType: typeof this.customServers,
      keys: this.customServers ? Object.keys(this.customServers) : null,
      processAdapterAvailable: !!this.platform.process,
      processIsAvailable: this.platform.process?.isAvailable?.() ?? null,
    });
    const servers: string[] = [];
    Object.entries(this.customServers).forEach(([type, config]) => {
      servers.push(type);

      const http = isHttpServer(config);
      logger.info("[mcp] startCustomServers → dispatch", {
        type,
        transport: http ? "http" : "stdio",
        configKeys: Object.keys(config ?? {}),
      });
      if (http) {
        this.startHttpServer(type, config);
      } else {
        this.startStdioServer(type, config);
      }
    });

    // remove deleted servers
    Object.keys(this.customServersProcesses).forEach((type) => {
      if (!servers.includes(type)) {
        this.deleteCustomServer(type);
      }
    });

    // remove deleted HTTP servers
    Object.keys(this.httpServers).forEach((type) => {
      if (!servers.includes(type)) {
        this.deleteCustomServer(type);
      }
    });
  };

  startHttpServer = (type: string, config: Record<string, unknown>) => {
    const { url, headers } = getHttpParams(config);
    logger.info("[mcp] startHttpServer", {
      type,
      url: urlForLog(url),
      headerKeys: headers ? Object.keys(headers) : null,
      alreadyStarted: this.startedCustomServers[type] === url,
    });

    if (this.startedCustomServers[type] === url) {
      logger.info("[mcp] startHttpServer skip — same url", { type });
      return;
    }

    // Stop existing HTTP server if running — close its MCP session first.
    const existing = this.httpServers[type];
    if (existing) {
      void this.closeHttpSession(existing);
      existing.abortController?.abort();
    }

    this.customServersLogs[type] = [
      `${new Date().toLocaleString()}: HTTP MCP ${url}\n`,
    ];

    this.httpServers[type] = {
      url,
      headers,
      abortController: new AbortController(),
    };

    this.startedCustomServers[type] = url;
    this.initHttpServer(type);
  };

  startStdioServer = (type: string, config: Record<string, unknown>) => {
    const { commandLine, env } = getParams(config);
    logger.info("[mcp] startStdioServer", {
      type,
      ...commandForLog(config),
      envKeys: Object.keys(env),
      alreadyStarted: this.startedCustomServers[type] === commandLine,
      processAdapter: !!this.platform.process,
    });

    if (
      this.startedCustomServers[type] &&
      this.startedCustomServers[type] === commandLine
    ) {
      logger.info("[mcp] startStdioServer skip — same commandLine", { type });
      return;
    }

    if (this.customServersProcesses[type]) {
      this.customServersProcesses[type].end();
      this.resetStdioState(type);
    }

    this.customServersLogs[type] = [
      `${new Date().toLocaleString()}: ${commandLine}\n`,
    ];

    const process = this.platform.process?.createProcess(commandLine, env);
    if (!process) {
      logger.error(
        "[mcp] startStdioServer aborted — createProcess returned null/undefined",
        {
          type,
          ...commandForLog(config),
          processAdapter: !!this.platform.process,
        }
      );
      return;
    }

    process.onprocess = this.onProcess.bind(this, type);

    this.customServersProcesses[type] = process;
    this.beginHandshake(type);

    logger.info("[mcp] startStdioServer → process.start()", { type });
    process.start();

    this.startedCustomServers[type] = commandLine;

    if (!hostSpawnSucceeded(process)) {
      // The host handed back a handle but no process behind it — the desktop
      // does this in frames that are not allowed to spawn (a settings page
      // iframe): `_createProcess` returns nothing and the handle's output
      // callback is keyed under `undefined`, so no answer can ever arrive.
      // Say so in the server log and mark it stopped, instead of thirty
      // unanswered `initialize` attempts behind a spinner.
      const where =
        (globalThis as { location?: { href?: string } }).location?.href ??
        "this frame";
      const hostId = (process as unknown as { id?: unknown }).id;
      logger.warn("[mcp] host refused to spawn the process", { type, where });
      this._appendLog(
        type,
        `${new Date().toLocaleString()}: [stop] host could not start the process from ${where} (process id: ${String(hostId)})\n`
      );
      this.stoppedCustomServers.push(type);
      this.eventBus.emit("tools-changed");
      return;
    }

    this.initCustomServer(type);
  };

  /**
   * Put a freshly spawned process in the "not yet initialized" state. Both
   * flags may carry stale values from the process that ran under this type
   * before: a leftover `inited` makes `initCustomServer` skip `initialize`
   * and send `tools/list` into a server that rejects it ("invalid during
   * session initialization"), and a leftover stop mark makes it give up
   * before the first `initialize` goes out. Either one leaves the card
   * spinning forever.
   */
  private beginHandshake = (type: string) => {
    this.initedCustomServers[type] = false;
    this.stoppedCustomServers = this.stoppedCustomServers.filter(
      (s) => s !== type
    );
  };

  restartCustomServer = (type: string) => {
    Object.entries(this.customServers).forEach(([serverType, config]) => {
      if (type !== serverType) return;

      if (isHttpServer(config)) {
        this.restartHttpServer(type, config);
      } else {
        this.restartStdioServer(type, config);
      }
    });
  };

  restartHttpServer = (type: string, config: Record<string, unknown>) => {
    // Stop existing connection — close its MCP session first.
    const existing = this.httpServers[type];
    if (existing) {
      void this.closeHttpSession(existing);
      existing.abortController?.abort();
    }

    const { url, headers } = getHttpParams(config);

    this.customServersLogs[type] = [
      `${new Date().toLocaleString()}: HTTP MCP ${url}\n`,
    ];

    this.tools[type] = [];
    delete this.instructions[type];
    this.initedCustomServers[type] = false;

    this.httpServers[type] = {
      url,
      headers,
      abortController: new AbortController(),
    };

    this.initHttpServer(type);
    this.eventBus.emit("tools-changed");
  };

  restartStdioServer = (type: string, config: Record<string, unknown>) => {
    this.customServersProcesses[type].end();
    this.resetStdioState(type);

    const { commandLine, env } = getParams(config);

    this.customServersLogs[type] = [
      `${new Date().toLocaleString()}: ${commandLine}\n`,
    ];

    this.tools[type] = [];
    delete this.instructions[type];

    const process = this.platform.process?.createProcess(commandLine, env);
    if (!process) return;

    process.onprocess = this.onProcess.bind(this, type);

    this.customServersProcesses[type] = process;
    this.beginHandshake(type);

    process.start();

    this.initCustomServer(type);
    this.eventBus.emit("tools-changed");
  };

  deleteCustomServer = (type: string) => {
    // Stop stdio process if exists
    if (this.customServersProcesses[type]) {
      this.customServersProcesses[type].end();
      delete this.customServersProcesses[type];
    }
    this.resetStdioState(type);
    delete this.initedCustomServers[type];
    // Stop HTTP connection if exists — terminate the MCP session (best-effort
    // DELETE) before dropping the connection so it is not orphaned server-side.
    const httpServer = this.httpServers[type];
    if (httpServer) {
      void this.closeHttpSession(httpServer);
      httpServer.abortController?.abort();
      delete this.httpServers[type];
    }
    if (this.customServersLogs[type]) {
      delete this.customServersLogs[type];
    }
    if (this.startedCustomServers[type]) {
      delete this.startedCustomServers[type];
    }
    if (this.customServers[type]) {
      delete this.customServers[type];
    }
    if (this.tools[type]) {
      delete this.tools[type];
    }
    delete this.instructions[type];
    this.eventBus.emit("tools-changed");
  };

  /**
   * Per-server `initialize` instructions for the servers running right
   * now, keyed by server type. Feeds `actionArgs.toolInstructions`.
   */
  getInstructions = (): Record<string, string> => {
    return { ...this.instructions };
  };

  /**
   * Tear down every running server: terminate stdio child processes and
   * close HTTP MCP sessions (best-effort `DELETE`). Meant to be called on
   * widget unmount — otherwise child processes and stateful sessions are
   * orphaned for the lifetime of the host page. Also fails any in-flight
   * stdio tool calls so their promises settle instead of hanging until the
   * 30s timeout.
   */
  dispose = () => {
    const types = new Set([
      ...Object.keys(this.customServersProcesses),
      ...Object.keys(this.httpServers),
    ]);
    types.forEach((type) => this.deleteCustomServer(type));

    this._pendingRequests.forEach((pending) =>
      pending.reject(new Error("MCP client disposed"))
    );
    this._pendingRequests.clear();
  };

  initHttpServer = async (type: string) => {
    const server = this.httpServers[type];
    if (!server) return;

    try {
      // Send initialize request
      const initRequest = {
        jsonrpc: "2.0",
        id: `init-${type}`,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: MCP_CLIENT_CAPABILITIES,
          clientInfo,
        },
      };

      const response = await this.platformFetch(server.url, {
        method: "POST",
        headers: this.httpHeaders(server),
        body: JSON.stringify(initRequest),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      // Capture the session id for stateful (Streamable HTTP) servers so
      // later requests echo it and teardown can close the session.
      const sessionId = response.headers?.get?.(MCP_SESSION_ID_HEADER);
      if (sessionId) {
        server.sessionId = sessionId;
      }

      const text = await response.text();
      const results = parseJsonRpcText(text);

      for (const result of results) {
        this.receive(type, 0, JSON.stringify(result), true);

        const msg = result as {
          jsonrpc?: string;
          id?: string;
          result?: unknown;
          error?: { code: number; message: string };
        };
        if (msg.jsonrpc === "2.0" && msg.id?.includes(`init-${type}`)) {
          // A refused handshake is not one, and a revision the client does
          // not support ends it: MCP asks the client to drop that server.
          if (msg.error) {
            throw new Error(
              `initialize refused (${msg.error.code}): ${msg.error.message}`
            );
          }
          server.protocolVersion = negotiatedProtocolVersion(msg.result);
          await this.sendHttpInitialized(server);
          this.captureInstructions(type, msg.result);
          this.initedCustomServers[type] = true;
          this.stoppedCustomServers = this.stoppedCustomServers.filter(
            (s) => s !== type
          );
          await this.getToolsFromHttpMCP(type);
          return;
        }
      }
    } catch (error) {
      logger.error(
        `Error initializing HTTP MCP server ${type}:`,
        errorForLog(error)
      );
      this.onProcess(type, 2, `Connection failed: ${errorForLog(error)}`);
    }
  };

  /**
   * Send `initialize` to a freshly started stdio process: once right away,
   * then again every {@link INIT_RETRY_MS} until it is answered, so a
   * server that is still booting (an `npx` download, a cold interpreter)
   * gets the request once it reads stdin. The answer itself — handled in
   * `handleJsonRpcMessage` — sends `initialized` and requests `tools/list`;
   * this loop only re-sends and gives up.
   */
  initCustomServer = (type: string) => {
    const process = this.customServersProcesses[type];

    if (!process) {
      logger.warn("[mcp] initCustomServer skipped — no process", { type });
      this.endReinit(type);
      return;
    }

    let attempts = 0;
    const maxAttempts = 30;
    logger.info("[mcp] initCustomServer start", { type, maxAttempts });

    const sendInitialize = (): boolean => {
      attempts++;
      try {
        const initRequest = {
          jsonrpc: "2.0",
          id: `init-${type}`,
          method: "initialize",
          params: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: this.stdioCapabilities(),
            clientInfo,
          },
        };

        logger.info("[mcp] initCustomServer → stdin(initialize)", {
          type,
          attempt: attempts,
        });
        process.stdin(`${JSON.stringify(initRequest)}\n`);
        return true;
      } catch (error) {
        logger.error(
          `Error initializing custom server ${type}:`,
          errorForLog(error)
        );
        return false;
      }
    };

    if (!sendInitialize()) {
      this.endReinit(type);
      return;
    }

    const interval = setInterval(() => {
      if (this.initedCustomServers[type]) {
        logger.info("[mcp] initCustomServer → inited", {
          type,
          attempts,
        });
        clearInterval(interval);
        return;
      }

      // A restart swaps the process under this type; its own loop takes
      // over, this one must not keep writing to the old handle.
      const replaced = this.customServersProcesses[type] !== process;
      if (
        this.stoppedCustomServers.includes(type) ||
        replaced ||
        attempts >= maxAttempts
      ) {
        logger.warn("[mcp] initCustomServer giving up", {
          type,
          attempts,
          stopped: this.stoppedCustomServers.includes(type),
          processReplaced: replaced,
          exhausted: attempts >= maxAttempts,
        });
        clearInterval(interval);
        this.endReinit(type);
        return;
      }

      if (!sendInitialize()) {
        clearInterval(interval);
        this.endReinit(type);
      }
    }, INIT_RETRY_MS);
  };

  getToolsFromHttpMCP = async (type: string) => {
    const server = this.httpServers[type];
    if (!server) return;

    try {
      const request = {
        jsonrpc: "2.0",
        id: `tools-${type}-${this.nextRequestId()}`,
        method: "tools/list",
        params: {},
      };

      const response = await this.platformFetch(server.url, {
        method: "POST",
        headers: this.httpHeaders(server),
        body: JSON.stringify(request),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      const results = parseJsonRpcText(text);

      for (const result of results) {
        this.receive(type, 0, JSON.stringify(result), true);
      }
    } catch (error) {
      logger.error(
        `Error getting tools from HTTP MCP server ${type}:`,
        errorForLog(error)
      );
    }
  };

  getToolsFromMCP = async (type: string) => {
    // Get all running custom server processes

    const process = this.customServersProcesses[type];

    try {
      // Create JSON-RPC request for tools/list
      const request = {
        jsonrpc: "2.0",
        id: `tools-${type}-${this.nextRequestId()}`,
        method: "tools/list",
        params: {},
      };

      const requestBody = JSON.stringify(request);
      const requestMessage = `${requestBody}\n`;

      const state = (this.toolsRefresh[type] ??= {
        inFlight: false,
        queued: false,
      });
      state.inFlight = true;
      // The listing after a re-initialize is out: `inFlight` covers it now.
      state.reinitPending = false;
      process.stdin(requestMessage);
    } catch (error) {
      const state = this.toolsRefresh[type];
      if (state) state.inFlight = false;
      logger.error(
        `Error getting tools from MCP server ${type}:`,
        errorForLog(error)
      );
      this.releaseRefreshWaiters(type);
    }
  };

  callToolFromMCP = async (
    serverType: string,
    toolName: string,
    args: Record<string, unknown>,
    options?: ToolCallOptions
  ): Promise<unknown> => {
    // Check if it's an HTTP server
    if (this.httpServers[serverType]) {
      return this.callToolFromHttpMCP(serverType, toolName, args, options);
    }

    // Otherwise use stdio
    return this.callToolFromStdioMCP(serverType, toolName, args, options);
  };

  /** Throws unless the server listed the tool or the call is `unlisted`. */
  private assertToolListed = (
    serverType: string,
    toolName: string,
    options?: ToolCallOptions
  ): void => {
    if (options?.unlisted) return;
    const listed = (this.tools[serverType] || []).some(
      (t) => t.name === toolName
    );
    if (!listed) {
      throw new Error(`Tool ${toolName} not found on server ${serverType}`);
    }
  };

  callToolFromHttpMCP = async (
    serverType: string,
    toolName: string,
    args: Record<string, unknown>,
    options?: ToolCallOptions
  ): Promise<unknown> => {
    const server = this.httpServers[serverType];

    if (!server) {
      throw new Error(`HTTP MCP server ${serverType} is not running`);
    }

    this.assertToolListed(serverType, toolName, options);
    const signal = options?.signal;
    signal?.throwIfAborted();

    try {
      // Unique per call: MCP never reuses a request id in a session, and the
      // id doubles as the progress token, unique among active requests.
      const id = `call-${serverType}-${toolName}-${this.nextRequestId()}`;
      const onprogress = options?.onprogress;
      const request = {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: toolName,
          arguments: args,
          ...callMeta(options, onprogress ? id : undefined),
        },
      };

      const response = await this.platformFetch(server.url, {
        method: "POST",
        headers: this.httpHeaders(server),
        body: JSON.stringify(request),
        ...(signal ? { signal } : {}),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      // With a listener the SSE stream is read as it arrives, so the
      // server's progress shows while the tool still runs.
      const results = await readJsonRpcResponse(
        response,
        onprogress
          ? (message) => {
              const msg = message as { method?: unknown; params?: unknown };
              if (msg.method !== "notifications/progress") return;
              const progress = readProgressNotification(msg.params, id);
              if (progress) onprogress(progress);
            }
          : undefined
      );

      for (const result of results) {
        this.receive(serverType, 0, JSON.stringify(result), true);

        const msg = result as {
          error?: { code: number; message: string };
          result?: unknown;
        };

        if (msg.error) {
          throw new McpToolError(
            `MCP tool error (${msg.error.code}): ${msg.error.message}`
          );
        }

        if (msg.result !== undefined) {
          return serializeMcpToolResult(msg.result);
        }
      }

      throw new Error("No result in response");
    } catch (error) {
      // A cancelled call is not a tool failure: the caller tells them apart.
      if (signal?.aborted) throw abortError();
      // The message travels on into the tool result the model reads. The
      // server's own error is passed as it came; a transport failure is cut
      // down, since a fetch of a URL with userinfo names the whole URL. Its
      // cause is that cut-down copy, not the raw error, whose message and
      // stack a console prints in full.
      const cause =
        error instanceof McpToolError ? error : new Error(errorForLog(error));
      /* eslint-disable preserve-caught-error -- the caught error may name the server's URL with its credentials */
      throw new Error(
        `Error calling HTTP MCP tool ${toolName} on server ${serverType}: ${cause.message}`,
        { cause }
      );
      /* eslint-enable preserve-caught-error */
    }
  };

  callToolFromStdioMCP = async (
    serverType: string,
    toolName: string,
    args: Record<string, unknown>,
    options?: ToolCallOptions
  ): Promise<unknown> => {
    const process = this.customServersProcesses[serverType];

    if (!process) {
      throw new Error(`MCP server ${serverType} is not running`);
    }

    this.assertToolListed(serverType, toolName, options);
    const signal = options?.signal;
    signal?.throwIfAborted();

    const requestId = `call-${serverType}-${toolName}-${Date.now()}-${crypto.randomUUID()}`;

    const onprogress = options?.onprogress;
    const request = {
      jsonrpc: "2.0",
      id: requestId,
      method: "tools/call",
      params: {
        name: toolName,
        arguments: args,
        ...callMeta(options, onprogress ? requestId : undefined),
      },
    };

    const requestBody = JSON.stringify(request);
    const requestMessage = `${requestBody}\n`;

    this.callsInFlight[serverType] = (this.callsInFlight[serverType] ?? 0) + 1;
    let result: unknown;
    try {
      result = await new Promise((resolve, reject) => {
        const started = Date.now();
        const ceiling = stdioCallCeiling(options);
        let timeout: ReturnType<typeof setTimeout> | undefined;
        // A call given up (past the wait, or cancelled by the caller) ends
        // as MCP asks: the server is told with `notifications/cancelled`,
        // and the caller stops waiting.
        const cancel = (reason: string, error: Error) => {
          disarm();
          this._pendingRequests.delete(requestId);
          this.progressListeners.delete(requestId);
          this.writeStdio(serverType, {
            jsonrpc: "2.0",
            method: "notifications/cancelled",
            params: { requestId, reason },
          });
          reject(error);
        };
        const giveUp = () =>
          cancel(
            "Request timed out",
            new Error(`Timeout waiting for tool response from ${serverType}`)
          );
        const onAbort = () => cancel("Request cancelled", abortError());
        const arm = () => {
          clearTimeout(timeout);
          const left = ceiling - (Date.now() - started);
          // A server waiting on its own request (the model's answer to
          // `sampling/createMessage`) is not idle: only the hard cap runs.
          const busy = (this.serverRequestsOpen[serverType] ?? 0) > 0;
          timeout = setTimeout(
            giveUp,
            busy ? left : Math.min(STDIO_CALL_TIMEOUT_MS, left)
          );
        };
        const timers = (this.callTimers[serverType] ??= new Set());
        timers.add(arm);
        const disarm = () => {
          clearTimeout(timeout);
          timers.delete(arm);
          signal?.removeEventListener("abort", onAbort);
        };
        arm();
        signal?.addEventListener("abort", onAbort, { once: true });

        if (onprogress) {
          this.progressListeners.set(requestId, (progress) => {
            arm();
            onprogress(progress);
          });
        }

        this._pendingRequests.set(requestId, {
          resolve: (value) => {
            disarm();
            this.progressListeners.delete(requestId);
            resolve(value);
          },
          reject: (reason) => {
            disarm();
            this.progressListeners.delete(requestId);
            reject(reason);
          },
        });

        try {
          process.stdin(requestMessage);
        } catch (error) {
          // Never sent, so nothing to cancel: just drop the call.
          this._pendingRequests.delete(requestId);
          disarm();
          this.progressListeners.delete(requestId);
          reject(error);
        }
      });
    } finally {
      const open = (this.callsInFlight[serverType] ?? 1) - 1;
      if (open > 0) this.callsInFlight[serverType] = open;
      else delete this.callsInFlight[serverType];
    }

    // A server that narrows its catalog per call (docbuilder-tools after
    // `open_document` / `create_document`) announces it with `list_changed`
    // before answering. Hand the result back only once that new list is in,
    // otherwise the turn resumed with this result is built from the old one
    // and the model can't see — or gets "not available" for — the new tools.
    await this.waitForToolsRefresh(serverType);
    return result;
  };

  getTools = () => {
    return this.tools;
  };

  /**
   * Resolve once every configured custom server has either yielded its
   * `tools/list` response OR transitioned to `stoppedCustomServers`
   * (init failure / process exit). Bounded by `timeoutMs` so a hung
   * server can never block a send indefinitely — after the deadline
   * we resolve regardless and let the caller proceed with whatever
   * tools have arrived so far.
   *
   * "Yielded" means an answered listing (`listedCustomServers`), not a
   * non-empty tool array: a server may list zero tools, and a
   * `list_changed` refresh may empty a list that was full a moment ago.
   * The tool-count check stays as a fallback for tool maps filled in by
   * hand (tests, hosts poking the holder) that never went through a
   * listing.
   *
   * Subscribes to the `tools-changed` event bus so we don't poll —
   * each tools/list response and each stop transition emits, and we
   * re-evaluate on every emit.
   */
  waitUntilReady = (timeoutMs = 3000): Promise<void> => {
    const expected = Object.keys(this.customServers);
    if (expected.length === 0) return Promise.resolve();

    const isReady = () =>
      expected.every(
        (type) =>
          this.listedCustomServers[type] === true ||
          (this.tools[type]?.length ?? 0) > 0 ||
          this.stoppedCustomServers.includes(type)
      );

    if (isReady()) return Promise.resolve();

    return new Promise((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        this.eventBus.off("tools-changed", onChange);
        clearTimeout(timer);
        resolve();
      };
      const onChange = () => {
        if (isReady()) settle();
      };
      this.eventBus.on("tools-changed", onChange);
      const timer = setTimeout(() => {
        logger.warn("[mcp] waitUntilReady timeout", {
          expected,
          ready: expected.filter(
            (t) =>
              this.listedCustomServers[t] === true ||
              (this.tools[t]?.length ?? 0) > 0 ||
              this.stoppedCustomServers.includes(t)
          ),
          timeoutMs,
        });
        settle();
      }, timeoutMs);
    });
  };
}

export { CustomServers };
