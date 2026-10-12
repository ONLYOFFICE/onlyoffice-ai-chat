/**
 * JSON-RPC messages of one MCP HTTP response (Streamable HTTP).
 *
 * A server answers either with a plain JSON body or with an SSE stream
 * (`data: {...}` events) that may carry notifications for the request,
 * such as `notifications/progress`, before the response itself. With
 * `onMessage` the stream is read as it arrives and every message is handed
 * over the moment it is complete, so a progress line shows while the tool
 * still runs; without it, or when the body cannot be streamed (a host
 * fetch proxy that buffers), the body is read whole. Either way the full
 * list of messages is returned.
 */
export async function readJsonRpcResponse(
  response: Response,
  onMessage?: (message: unknown) => void
): Promise<unknown[]> {
  const reader =
    onMessage && isEventStream(response)
      ? response.body?.getReader?.()
      : undefined;
  if (!reader) {
    const messages = parseJsonRpcText(await response.text());
    if (onMessage) for (const message of messages) onMessage(message);
    return messages;
  }

  const messages: unknown[] = [];
  const decoder = new TextDecoder();
  let buffer = "";
  const take = (line: string) => {
    const message = parseDataLine(line);
    if (message === undefined) return;
    messages.push(message);
    onMessage?.(message);
  };
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = done ? "" : (lines.pop() ?? "");
    lines.forEach(take);
    if (done) return messages;
  }
}

/**
 * Messages of a response body read whole: the `data:` lines of an SSE
 * body, or the body itself parsed as JSON when it has no SSE framing.
 */
export function parseJsonRpcText(text: string): unknown[] {
  const messages: unknown[] = [];
  for (const line of text.split("\n")) {
    const message = parseDataLine(line);
    if (message !== undefined) messages.push(message);
  }
  if (messages.length === 0 && text.trim()) {
    try {
      messages.push(JSON.parse(text));
    } catch {
      // Not JSON either.
    }
  }
  return messages;
}

function parseDataLine(line: string): unknown {
  if (!line.startsWith("data:")) return undefined;
  try {
    return JSON.parse(line.slice(5).trim());
  } catch {
    // A data line that is not JSON.
    return undefined;
  }
}

function isEventStream(response: Response): boolean {
  const type = response.headers?.get?.("Content-Type") ?? "";
  return type.toLowerCase().includes("text/event-stream");
}
