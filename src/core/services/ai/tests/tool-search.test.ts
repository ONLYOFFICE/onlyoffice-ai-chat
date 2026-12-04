import { describe, expect, it } from "vitest";
import type { TMCPItem } from "../../../../shared/mcp-item";
import type { ThreadMessageLike } from "@assistant-ui/react";
import {
  SEARCH_TOOLS_TOOL,
  withToolSearchData,
} from "../../../../shared/tool-search";
import {
  closeUnfinishedPrograms,
  findPendingToolCalls,
  stripUnresolvedToolCalls,
  UNFINISHED_SEARCH_RESULT,
} from "../stream";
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

const many = Array.from({ length: 3 }, (_, i) => mcp(`tool_${i}`));

const claude = { providerType: "anthropic", modelId: "claude-opus-5-5" };
const mistral = { providerType: "mistral", modelId: "mistral-large-latest" };

describe("services/ai/tools/withToolSearch", () => {
  it("defers MCP tools on a supporting profile and adds no tool", () => {
    const ctx = withToolSearch(ctxOf(many), claude);
    // the search tool is the provider's own, added to the request there
    expect(ctx.mergedTools.map((t) => t.name)).toEqual(many.map((t) => t.name));
    expect(ctx.mergedTools.every((t) => t.deferLoading === true)).toBe(true);
    expect(ctx.adapterToolNames.has(SEARCH_TOOLS_TOOL)).toBe(false);
  });

  it("defers a lone MCP tool and keeps a pinned one loaded", () => {
    const pinned = { ...mcp("base"), deferLoading: false };
    const ctx = withToolSearch(ctxOf([pinned, many[0]]), claude);
    expect(ctx.mergedTools[0]).toEqual(mcp("base"));
    expect(ctx.mergedTools[1].deferLoading).toBe(true);
  });

  it("clears every mark on a profile that cannot load a tool on demand", () => {
    const marked = many.map((t) => ({ ...t, deferLoading: true }));
    const ctx = withToolSearch(ctxOf(marked), mistral);
    expect(ctx.mergedTools).toEqual(many);
    expect(ctx.adapterToolNames.has(SEARCH_TOOLS_TOOL)).toBe(false);
  });

  it("treats a source's own search_tools as any other tool", () => {
    const own = mcp(SEARCH_TOOLS_TOOL);
    const ctx = withToolSearch(ctxOf([...many, own]), claude);
    expect(ctx.mergedTools.map((t) => t.name)).toEqual(
      [...many, own].map((t) => t.name)
    );
    expect(ctx.mergedTools.every((t) => t.deferLoading === true)).toBe(true);
  });
});

describe("services/ai/stream — a search the provider ran", () => {
  const search = (extra: Record<string, unknown> = {}) => ({
    type: "tool-call",
    toolCallId: "srvtoolu_1",
    toolName: SEARCH_TOOLS_TOOL,
    args: { query: "issue" },
    argsText: '{"query":"issue"}',
    artifact: withToolSearchData(undefined, { provider: "anthropic" }),
    ...extra,
  });

  const message = (content: unknown[]): ThreadMessageLike =>
    ({ role: "assistant", content }) as ThreadMessageLike;

  it("never reads it as a call waiting for an answer", () => {
    const open = message([search()]);
    expect(findPendingToolCalls(open)).toEqual([]);
    expect(stripUnresolvedToolCalls([open])[0].content).toEqual([search()]);
  });

  it("closes one that ended without a result", () => {
    const closed = closeUnfinishedPrograms(message([search()]));
    expect(closed.content[0]).toMatchObject({
      result: UNFINISHED_SEARCH_RESULT,
      isError: true,
    });
    const done = message([search({ result: '{"tools":[]}' })]);
    expect(closeUnfinishedPrograms(done)).toBe(done);
  });

  it("still runs a source's own search_tools call", () => {
    const own = message([search({ artifact: undefined })]);
    expect(findPendingToolCalls(own)).toEqual([0]);
  });
});
