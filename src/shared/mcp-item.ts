/**
 * Descriptor for a tool exposed by an MCP server.
 *
 * @example
 * ```ts
 * const tool: TMCPItem = {
 *   name: "web_search",
 *   description: "Search the web for information",
 *   inputSchema: { type: "object", properties: { query: { type: "string" } } },
 *   enabled: true,
 * };
 * ```
 */
export type TMCPItem = {
  /** Tool name as registered on the MCP server (e.g. `"web_search"`, `"insert_text"`). */
  name: string;

  /** Human-readable description shown to the AI model and in the tools list UI. */
  description: string;

  /** JSON Schema describing the tool's input parameters. */
  inputSchema: Record<string, unknown>;

  /** Whether this tool is currently enabled. Disabled tools are hidden from the AI model. */
  enabled?: boolean;

  /**
   * Server type (MCP server name / host tool group id) this tool belongs
   * to — the key the persisted disabled map is stored under. Set by the
   * source that enumerated the tool, so a caller-supplied tool can still
   * be attributed to its group after being flattened into a single list:
   * that is what lets the engine apply the disabled map to
   * `actionArgs.tools` instead of trusting the caller to pre-filter.
   * Wire-serializable, so it survives a remote (server-side) engine.
   */
  serverType?: string;

  /**
   * Whether the consumer must show an approval dialog before this tool
   * runs. Feeds the `autoAllow` flag on a `tool-call-pending` event
   * together with the user's tool permission mode: `false` skips the
   * dialog under the "auto" mode, the default (under "ask" only the
   * persisted "always-allow" list does), `true` and `undefined` defer to
   * that list; "allow" skips it for every tool. Host tools set it and
   * default to `false`; MCP / custom-server tools leave it unset.
   * Wire-serializable, so it survives a remote (server-side) engine.
   */
  requireApproval?: boolean;

  /**
   * The MCP tool annotations as the server declared them in `tools/list`
   * (kept verbatim on the descriptor; never sent to the model). The
   * approval flow reads two of them under the "auto" permission mode:
   * `readOnlyHint: true` and `destructiveHint: false` run without the
   * dialog, a destructive or unannotated tool keeps asking — see
   * `resolveAutoAllow`. Wire-serializable.
   */
  annotations?: ToolAnnotations;

  /**
   * Hold the model's arguments to `inputSchema` (`strict` of OpenAI and
   * Anthropic tools). Set by the chat action for a closed schema on a
   * profile whose provider takes it.
   */
  strict?: boolean;

  /**
   * Sample arguments of a correct call, each one valid against
   * `inputSchema`. Sent as `input_examples` to a provider that takes them
   * (Anthropic refuses the request when an example does not fit the
   * schema); ignored elsewhere.
   */
  inputExamples?: Array<Record<string, unknown>>;

  /**
   * Hold the tool back from the model until the provider's own tool
   * search finds it. A source may set it either way to overrule the engine's own
   * choice (the tools of MCP servers, once the request carries enough
   * tools); the engine clears it on a profile whose provider cannot load
   * a tool on demand.
   */
  deferLoading?: boolean;

  /**
   * Who may call the tool: the model itself (`"direct"`), code it wrote
   * and the provider runs (`"programmatic"`), or both. Set by the engine
   * when the host switched programmatic tool calling on, for the tools
   * that run without an approval dialog; cleared on a profile whose
   * provider runs no programs. Absent means direct calls only.
   */
  allowedCallers?: Array<"direct" | "programmatic">;
};

/**
 * MCP tool annotations (`Tool.annotations` in the protocol). All hints are
 * advisory and optional; the protocol's defaults are `readOnlyHint: false`
 * and `destructiveHint: true`, which is why an unannotated tool is treated
 * as one that may destroy state.
 */
export type ToolAnnotations = {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};
