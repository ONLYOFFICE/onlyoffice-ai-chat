/**
 * MCP sampling (`sampling/createMessage`): a server asks the client to run
 * a model request for it. The wire shapes and their parsing live here; who
 * actually runs the request is the {@link McpSampler} the client was given.
 */

/**
 * Client capabilities sent with `initialize` by a client that answers
 * `sampling/createMessage`. A server must not send the request to a client
 * that did not advertise this.
 */
export const MCP_SAMPLING_CAPABILITIES = { sampling: {} };

/** JSON-RPC "invalid params": the request is not a usable sampling request. */
export const MCP_INVALID_PARAMS = -32602;

/** One `sampling/createMessage` request, reduced to what a model call needs. */
export type McpSamplingRequest = {
  /** The server's `systemPrompt`, or `""` when it sent none. */
  systemPrompt: string;
  /** Text of every message, in order, joined with a newline. */
  text: string;
  /** The server's `maxTokens`, when it is a positive number. */
  maxTokens?: number;
  /**
   * `metadata.actionType`: the server's hint at which kind of model the
   * request is for (`"Translation"`, `"Summarization"`, …). Not part of
   * MCP itself — `metadata` is the provider-specific bag the spec leaves
   * to the two sides.
   */
  actionType?: string;
};

/** What the model answered a sampling request with. */
export type McpSamplingReply = {
  text: string;
  /** Name of the model that answered; `""` on the wire when unknown. */
  model?: string;
};

/**
 * Runs a sampling request against a model. Rejects when it cannot: the
 * client turns the rejection into a JSON-RPC error for the server.
 */
export type McpSampler = (
  request: McpSamplingRequest
) => Promise<McpSamplingReply>;

/**
 * Read the `params` of a `sampling/createMessage` request.
 *
 * Only text content is taken: image and audio parts have no text and are
 * skipped. A message's `content` may be one part or, in later revisions,
 * a list of them.
 *
 * @param params - `params` of the JSON-RPC request, as received.
 * @returns The request, or `null` when `params` carries no message text.
 */
export function readSamplingRequest(
  params: unknown
): McpSamplingRequest | null {
  if (params === null || typeof params !== "object") return null;
  const p = params as {
    systemPrompt?: unknown;
    messages?: unknown;
    maxTokens?: unknown;
    metadata?: unknown;
  };
  if (!Array.isArray(p.messages)) return null;

  const texts: string[] = [];
  for (const message of p.messages) {
    const content = (message as { content?: unknown } | null)?.content;
    const parts = Array.isArray(content) ? content : [content];
    for (const part of parts) {
      const text = (part as { text?: unknown } | null)?.text;
      if (typeof text === "string") texts.push(text);
    }
  }
  if (texts.length === 0) return null;

  const actionType = (p.metadata as { actionType?: unknown } | null | undefined)
    ?.actionType;
  return {
    systemPrompt: typeof p.systemPrompt === "string" ? p.systemPrompt : "",
    text: texts.join("\n"),
    ...(typeof p.maxTokens === "number" && p.maxTokens > 0
      ? { maxTokens: p.maxTokens }
      : {}),
    ...(typeof actionType === "string" && actionType ? { actionType } : {}),
  };
}

/**
 * The `result` of a `sampling/createMessage` response for a model answer.
 *
 * @param reply - What the {@link McpSampler} resolved with.
 * @returns A `CreateMessageResult` with one text part.
 */
export function buildSamplingResult(reply: McpSamplingReply) {
  return {
    role: "assistant",
    content: { type: "text", text: reply.text },
    model: reply.model ?? "",
    stopReason: "endTurn",
  };
}
