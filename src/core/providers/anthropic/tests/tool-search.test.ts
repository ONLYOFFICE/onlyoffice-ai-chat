import { describe, expect, it } from "vitest";
import type { ToolUnion } from "@anthropic-ai/sdk/resources/index.mjs";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../../shared/mcp-item";
import { SEARCH_TOOLS_TOOL } from "../../../../shared/tool-search";
import { withToolsCacheControl } from "../cache-control";
import { convertMessages } from "../messages";
import { convertTools } from "../tools";

const tool = (name: string, extra: Partial<TMCPItem> = {}): TMCPItem => ({
  name,
  description: name,
  inputSchema: { properties: {} },
  ...extra,
});

const searchCall = (result: string): ThreadMessageLike =>
  ({
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "toolu_1",
        toolName: SEARCH_TOOLS_TOOL,
        args: { query: "issue" },
        argsText: '{"query":"issue"}',
        result,
      },
    ],
  }) as ThreadMessageLike;

const found = JSON.stringify({
  tools: [
    { name: "create_issue", description: "" },
    { name: "gone_tool", description: "" },
  ],
});

describe("anthropic/tools — advanced tool fields", () => {
  it("sends a deferred tool with defer_loading", () => {
    const [loaded, deferred] = convertTools([
      tool("a"),
      tool("b", { deferLoading: true }),
    ]) as Array<{ defer_loading?: boolean }>;
    expect(loaded).not.toHaveProperty("defer_loading");
    expect(deferred.defer_loading).toBe(true);
  });

  it("sends inputExamples as input_examples", () => {
    const [converted] = convertTools([
      tool("a", { inputExamples: [{ city: "Riga" }] }),
    ]) as Array<{ input_examples?: unknown }>;
    expect(converted.input_examples).toEqual([{ city: "Riga" }]);
  });

  it("leaves both fields out of a plain tool", () => {
    const [converted] = convertTools([tool("a", { inputExamples: [] })]);
    expect(converted).not.toHaveProperty("input_examples");
    expect(converted).not.toHaveProperty("defer_loading");
  });
});

describe("anthropic/cache-control — deferred tools", () => {
  const marked = (tools: ToolUnion[]): number[] =>
    tools.flatMap((t, i) =>
      (t as { cache_control?: unknown }).cache_control ? [i] : []
    );

  it("marks the last loaded tool, never a deferred one", () => {
    const out = withToolsCacheControl(
      convertTools([
        tool("a"),
        tool("b"),
        tool("c", { deferLoading: true }),
        tool("d", { deferLoading: true }),
      ])
    );
    expect(marked(out)).toEqual([1]);
  });

  it("marks nothing when every tool is deferred", () => {
    const out = withToolsCacheControl(
      convertTools([tool("a", { deferLoading: true })])
    );
    expect(marked(out)).toEqual([]);
  });
});

describe("anthropic/messages — search_tools result", () => {
  const resultOf = (
    message: ThreadMessageLike,
    deferredTools?: ReadonlySet<string>
  ): unknown => {
    const out = convertMessages([message], { deferredTools });
    return (out[1].content as Array<{ content: unknown }>)[0].content;
  };

  it("replays the found tools as tool_reference blocks", () => {
    expect(
      resultOf(searchCall(found), new Set(["create_issue", "gone_tool"]))
    ).toEqual([
      { type: "tool_reference", tool_name: "create_issue" },
      { type: "tool_reference", tool_name: "gone_tool" },
    ]);
  });

  it("drops a reference to a tool the request no longer defers", () => {
    expect(resultOf(searchCall(found), new Set(["create_issue"]))).toEqual([
      { type: "tool_reference", tool_name: "create_issue" },
    ]);
  });

  it("falls back to the stored text when no found tool is left", () => {
    expect(resultOf(searchCall(found), new Set(["other"]))).toBe(found);
  });

  it("replays plain text when the request defers nothing", () => {
    expect(resultOf(searchCall(found))).toBe(found);
    expect(resultOf(searchCall(found), new Set())).toBe(found);
  });
});
