import type { ToolUnion } from "@anthropic-ai/sdk/resources/index.mjs";
import type { TMCPItem } from "../../../shared/mcp-item";
import {
  CODE_EXECUTION_TOOL_NAME,
  CODE_EXECUTION_TOOL_TYPE,
  isOpenToPrograms,
} from "./programmatic-tools";
import { TOOL_SEARCH_TOOL_NAME, TOOL_SEARCH_TOOL_TYPE } from "./tool-search";

/**
 * Convert MCP tool descriptors into Anthropic's `ToolUnion` shape.
 *
 * Anthropic requires `input_schema.type: "object"` at the top level, so
 * we wrap the MCP schema even if it already declares `type`. Fields in
 * `tool.inputSchema` override the wrapper when a conflict occurs.
 *
 * A tool's `inputExamples` go out as `input_examples`, and a deferred
 * tool as `defer_loading: true` (see `shared/tool-search`). With any
 * deferred, the API's own tool search tool joins the list: the model
 * searches through it, and the API loads what it finds.
 *
 * A tool a program may call (see `shared/programmatic-tools`) lists the
 * code execution tool among its `allowed_callers`, and that tool joins
 * the list: the model then writes Python the API runs, and the code
 * calls those tools.
 *
 * @param tools - Tool descriptors from the MCP layer.
 * @returns Tools in the Anthropic `ToolUnion` shape.
 */
export const convertTools = (tools: TMCPItem[]): ToolUnion[] => {
  const converted: ToolUnion[] = tools.map((tool) => {
    // strict tool use is in the API but not yet in this SDK's types
    const converted: ToolUnion & { strict?: boolean } = {
      name: tool.name,
      description: tool.description,
      input_schema: {
        type: "object",
        ...tool.inputSchema,
      },
      // Not with a code execution caller: the API refuses the pair, and
      // the caller wins (see `isOpenToPrograms`).
      ...(tool.strict && !isOpenToPrograms(tool) ? { strict: true } : {}),
      ...(tool.inputExamples?.length
        ? { input_examples: tool.inputExamples }
        : {}),
      // The full definition still travels: the API keeps it out of the
      // model's context until its tool search finds the tool.
      ...(tool.deferLoading ? { defer_loading: true } : {}),
      ...(isOpenToPrograms(tool)
        ? { allowed_callers: ["direct", CODE_EXECUTION_TOOL_TYPE] }
        : {}),
    };
    return converted;
  });
  // Last: every other tool keeps its place in the cached prefix.
  if (tools.some((tool) => tool.deferLoading)) {
    converted.push({
      type: TOOL_SEARCH_TOOL_TYPE,
      name: TOOL_SEARCH_TOOL_NAME,
    });
  }
  if (tools.some(isOpenToPrograms)) {
    converted.push({
      type: CODE_EXECUTION_TOOL_TYPE,
      name: CODE_EXECUTION_TOOL_NAME,
    });
  }
  return converted;
};
