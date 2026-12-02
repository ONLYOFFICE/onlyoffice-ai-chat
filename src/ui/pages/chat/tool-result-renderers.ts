import type { ComponentType } from "react";

/**
 * What a host's renderer of a named tool gets — see
 * {@link WidgetConfig.toolResultRenderers}.
 */
export interface ToolResultRenderProps {
  /** The tool's name as the model called it, its `${serverType}_` qualifier included. */
  toolName: string;
  /** The name without the qualifier, as the MCP Servers page lists it. */
  name: string;
  /** The server type (host group id or server config key); `""` for a built-in tool. */
  serverType: string;
  toolCallId: string;
  /**
   * The call's arguments, without the synthetic intent field. `{}` while
   * they are still streaming.
   */
  args: Record<string, unknown>;
  /** The result as stored, usually a JSON string; `undefined` while the call runs. */
  result: unknown;
  /** {@link result} parsed when it is a JSON string, else as stored. */
  parsedResult: unknown;
  /** `true` while the call has no result yet. */
  isRunning: boolean;
  /**
   * `true` for a result that reports a failure: `{ data: { error } }` or an
   * MCP envelope with `isError`.
   */
  isError: boolean;
}

/**
 * Draws the result of a named tool under its row in the reply, such as a
 * card for a document the tool created. It may return `null` to draw
 * nothing.
 */
export type ToolResultRenderer = ComponentType<ToolResultRenderProps>;
