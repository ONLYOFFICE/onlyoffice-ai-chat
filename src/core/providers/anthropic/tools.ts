import type { ToolUnion } from "@anthropic-ai/sdk/resources/index.mjs";
import type { TMCPItem } from "../../../shared/mcp-item";

/**
 * Convert MCP tool descriptors into Anthropic's `ToolUnion` shape.
 *
 * Anthropic requires `input_schema.type: "object"` at the top level, so
 * we wrap the MCP schema even if it already declares `type`. Fields in
 * `tool.inputSchema` override the wrapper when a conflict occurs.
 *
 * A tool's `inputExamples` go out as `input_examples`, and a deferred
 * tool as `defer_loading: true` (see `shared/tool-search`).
 *
 * @param tools - Tool descriptors from the MCP layer.
 * @returns Tools in the Anthropic `ToolUnion` shape.
 */
export const convertTools = (tools: TMCPItem[]): ToolUnion[] =>
  tools.map((tool) => {
    // strict tool use is in the API but not yet in this SDK's types
    const converted: ToolUnion & { strict?: boolean } = {
      name: tool.name,
      description: tool.description,
      input_schema: {
        type: "object",
        ...tool.inputSchema,
      },
      ...(tool.strict ? { strict: true } : {}),
      ...(tool.inputExamples?.length
        ? { input_examples: tool.inputExamples }
        : {}),
      // The full definition still travels: the API keeps it out of the
      // model's context until a `tool_reference` names the tool.
      ...(tool.deferLoading ? { defer_loading: true } : {}),
    };
    return converted;
  });
