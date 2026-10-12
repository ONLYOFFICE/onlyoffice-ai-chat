import logger from "./logger";

/**
 * JSON-RPC messages of one MCP HTTP response (Streamable HTTP).
 *
 * A server answers either with a plain JSON body or with an SSE stream
 * (`text/event-stream`) whose events carry one JSON-RPC message each and
 * may include notifications for the request, such as
 * `notifications/progress`, before the response itself. With `onMessage`
 * the stream is read as it arrives and every message is handed over the
 * moment its event is complete, so progress shows while the tool still
 * runs; without it, or when the body cannot be streamed (a host fetch
 * proxy that buffers), the body is read whole. Either way the full list of
 * messages is returned.
 *
 * A throwing `onMessage` is logged and does not fail the response: the
 * messages are the caller's result, a listener is only an observer.
 */
export async function readJsonRpcResponse(
  response: Response,
  onMessage?: (message: unknown) => void
): Promise<unknown[]> {
  const notify = (message: unknown) => {
    if (!onMessage) return;
    try {
      onMessage(message);
    } catch (error) {
      logger.warn("[mcp] message listener failed", error);
    }
  };

  const reader =
    onMessage && isEventStream(response)
      ? response.body?.getReader?.()
      : undefined;
  if (!reader) {
    const messages = parseJsonRpcText(await response.text());
    for (const message of messages) notify(message);
    return messages;
  }

  const messages: unknown[] = [];
  const parser = createSseParser((data) => {
    for (const message of parseEventData(data)) {
      messages.push(message);
      notify(message);
    }
  });
  const decoder = new TextDecoder();
  // Kept for a server that labels a plain JSON body as an event stream.
  let raw = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const chunk = done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      raw += chunk;
      parser.push(chunk);
      if (done) break;
    }
  } finally {
    reader.releaseLock?.();
  }
  parser.end();
  if (messages.length === 0) {
    const whole = parseJson(raw);
    if (whole !== undefined) {
      messages.push(whole);
      notify(whole);
    }
  }
  return messages;
}

/**
 * Messages of a response body read whole: the events of an SSE body, or
 * the body itself parsed as JSON when it has no SSE framing.
 */
export function parseJsonRpcText(text: string): unknown[] {
  const messages: unknown[] = [];
  const parser = createSseParser((data) => {
    messages.push(...parseEventData(data));
  });
  parser.push(text);
  parser.end();
  if (messages.length === 0) {
    const whole = parseJson(text);
    if (whole !== undefined) messages.push(whole);
  }
  return messages;
}

/**
 * Incremental Server-Sent Events parser (WHATWG HTML, "Parsing an event
 * stream"), reduced to what MCP uses: lines end with CRLF, LF or CR; the
 * `data` lines of an event are joined with LF; a blank line dispatches the
 * event; comments and the other fields (`event`, `id`, `retry`) are
 * ignored. `end` dispatches an event the stream left unterminated.
 */
function createSseParser(onData: (data: string) => void): {
  push: (chunk: string) => void;
  end: () => void;
} {
  let buffer = "";
  let data: string[] = [];
  // A CR at the end of a chunk may be the first half of a CRLF.
  let pendingCr = false;

  const dispatch = () => {
    if (data.length > 0) onData(data.join("\n"));
    data = [];
  };
  const line = (text: string) => {
    if (text === "") return dispatch();
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":");
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") data.push(value);
  };

  return {
    push(chunk) {
      let text = chunk;
      if (pendingCr && text.startsWith("\n")) text = text.slice(1);
      pendingCr = false;
      buffer += text;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i];
        if (ch !== "\n" && ch !== "\r") continue;
        line(buffer.slice(start, i));
        if (ch === "\r") {
          if (i + 1 === buffer.length) pendingCr = true;
          else if (buffer[i + 1] === "\n") i++;
        }
        start = i + 1;
      }
      buffer = buffer.slice(start);
    },
    end() {
      if (buffer) line(buffer);
      buffer = "";
      dispatch();
    },
  };
}

/**
 * The message of one event. A server that writes several messages as
 * consecutive `data:` lines without the blank line between events gets
 * them joined into one data string by the SSE rules; when that is not
 * JSON, each line is tried on its own, as the old line-based reader did.
 */
function parseEventData(data: string): unknown[] {
  const whole = parseJson(data);
  if (whole !== undefined) return [whole];
  return data
    .split("\n")
    .map(parseJson)
    .filter((message) => message !== undefined);
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isEventStream(response: Response): boolean {
  const type = response.headers?.get?.("Content-Type") ?? "";
  return type.toLowerCase().includes("text/event-stream");
}
