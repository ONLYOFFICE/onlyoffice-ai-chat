import { describe, expect, it } from "vitest";
import type { TMCPItem } from "../../../../shared/mcp-item";
import {
  SEARCH_TOOLS_TOOL,
  TOOL_SEARCH_THRESHOLD,
} from "../../../../shared/tool-search";
import { type ToolContext, withToolSearch } from "../tools";

const mcp = (name: string): TMCPItem => ({
  name,
  description: name,
  serverType: "github",
  inputSchema: { type: "object", properties: {} },
});

const ctxOf = (tools: TMCPItem[]): ToolContext => ({
  userTools: [],
  adapterTools: tools,
  mergedTools: tools,
  userToolNames: new Set(),
  adapterToolNames: new Set(tools.map((t) => t.name)),
  systemToolNames: new Set(),
});

const many = Array.from({ length: TOOL_SEARCH_THRESHOLD }, (_, i) =>
  mcp(`tool_${i}`)
);

const claude = { providerType: "anthropic", modelId: "claude-opus-5-5" };
const mistral = { providerType: "mistral", modelId: "mistral-large-latest" };

describe("services/ai/tools/withToolSearch", () => {
  it("defers MCP tools and adds search_tools on a supporting profile", () => {
    const ctx = withToolSearch(ctxOf(many), claude);
    const names = ctx.mergedTools.map((t) => t.name);
    expect(names[names.length - 1]).toBe(SEARCH_TOOLS_TOOL);
    expect(names.slice(0, -1)).toEqual(many.map((t) => t.name));
    expect(
      ctx.mergedTools.filter((t) => t.deferLoading).map((t) => t.name)
    ).toEqual(many.map((t) => t.name));
    // run in-engine, like the other built-ins
    expect(ctx.adapterToolNames.has(SEARCH_TOOLS_TOOL)).toBe(true);
  });

  it("changes nothing below the threshold", () => {
    const ctx = withToolSearch(ctxOf(many.slice(1)), claude);
    expect(ctx.mergedTools).toEqual(many.slice(1));
  });

  it("clears every mark on a profile that cannot load a tool on demand", () => {
    const marked = many.map((t) => ({ ...t, deferLoading: true }));
    const ctx = withToolSearch(ctxOf(marked), mistral);
    expect(ctx.mergedTools).toEqual(many);
    expect(ctx.adapterToolNames.has(SEARCH_TOOLS_TOOL)).toBe(false);
  });

  it("defers nothing when a source has its own search_tools", () => {
    const own = mcp(SEARCH_TOOLS_TOOL);
    const marked = many.map((t) => ({ ...t, deferLoading: true }));
    const ctx = withToolSearch(ctxOf([...marked, own]), claude);
    expect(ctx.mergedTools).toEqual([...many, own]);
  });
});
