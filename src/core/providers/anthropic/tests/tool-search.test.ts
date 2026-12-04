import { describe, expect, it } from "vitest";
import type { ToolUnion } from "@anthropic-ai/sdk/resources/index.mjs";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../../shared/mcp-item";
import {
  SEARCH_TOOLS_TOOL,
  toToolSearchResult,
  withToolSearchData,
} from "../../../../shared/tool-search";
import { withToolsAdded } from "../../../../shared/tools-added";
import { withToolsCacheControl } from "../cache-control";
import { convertMessages } from "../messages";
import { readStream } from "../stream";
import { convertTools } from "../tools";

const tool = (name: string, extra: Partial<TMCPItem> = {}): TMCPItem => ({
  name,
  description: name,
  inputSchema: { properties: {} },
  ...extra,
});

const SEARCH_TOOL = {
  type: "tool_search_tool_bm25_20251119",
  name: "tool_search_tool_bm25",
};

const references = (...names: string[]) => ({
  type: "tool_search_tool_search_result",
  tool_references: names.map((name) => ({
    type: "tool_reference",
    tool_name: name,
  })),
});

/** A search the API ran, the way the stream stores it. */
const searchPart = (extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "srvtoolu_1",
  toolName: SEARCH_TOOLS_TOOL,
  args: { query: "issue" },
  argsText: '{"query":"issue"}',
  result: toToolSearchResult(["create_issue", "gone_tool"]),
  artifact: withToolSearchData(undefined, {
    provider: "anthropic",
    tool: "tool_search_tool_bm25",
    raw: references("create_issue", "gone_tool"),
  }),
  ...extra,
});

const reply = (...content: unknown[]): ThreadMessageLike =>
  ({ role: "assistant", content }) as ThreadMessageLike;

describe("anthropic/tools — advanced tool fields", () => {
  it("sends a deferred tool with defer_loading and adds the search tool", () => {
    const [loaded, deferred, search] = convertTools([
      tool("a"),
      tool("b", { deferLoading: true }),
    ]) as Array<{ defer_loading?: boolean }>;
    expect(loaded).not.toHaveProperty("defer_loading");
    expect(deferred.defer_loading).toBe(true);
    expect(search).toEqual(SEARCH_TOOL);
  });

  it("adds no search tool when nothing is deferred", () => {
    expect(convertTools([tool("a"), tool("b")])).toHaveLength(2);
  });

  it("puts the search tool before the code execution tool", () => {
    const out = convertTools([
      tool("a", { allowedCallers: ["direct", "programmatic"] }),
      tool("b", { deferLoading: true }),
    ]) as Array<{ name: string }>;
    expect(out.map((t) => t.name)).toEqual([
      "a",
      "b",
      "tool_search_tool_bm25",
      "code_execution",
    ]);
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

  it("marks the search tool, the last loaded one, never a deferred one", () => {
    const out = withToolsCacheControl(
      convertTools([
        tool("a"),
        tool("b"),
        tool("c", { deferLoading: true }),
        tool("d", { deferLoading: true }),
      ])
    );
    expect(marked(out)).toEqual([4]);
  });

  it("marks the search tool when every tool is deferred", () => {
    const out = withToolsCacheControl(
      convertTools([tool("a", { deferLoading: true })])
    );
    expect(marked(out)).toEqual([1]);
  });
});

describe("anthropic/messages — a search the API ran", () => {
  const deferred = new Set(["create_issue", "gone_tool"]);

  it("sends the search back as it came, in the assistant turn", () => {
    const call = {
      type: "tool-call",
      toolCallId: "toolu_2",
      toolName: "create_issue",
      args: {},
      argsText: "{}",
      result: "ok",
    };
    const out = convertMessages([reply(searchPart(), call)], {
      deferredTools: deferred,
    });
    expect(out).toEqual([
      {
        role: "assistant",
        content: [
          {
            type: "server_tool_use",
            id: "srvtoolu_1",
            name: "tool_search_tool_bm25",
            input: { query: "issue" },
          },
          {
            type: "tool_search_tool_result",
            tool_use_id: "srvtoolu_1",
            content: references("create_issue", "gone_tool"),
          },
          { type: "tool_use", id: "toolu_2", name: "create_issue", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_2", content: "ok" },
        ],
      },
    ]);
  });

  it("drops a reference to a tool the request no longer defers", () => {
    const out = convertMessages([reply(searchPart())], {
      deferredTools: new Set(["create_issue"]),
    });
    expect((out[0].content as unknown[])[1]).toEqual({
      type: "tool_search_tool_result",
      tool_use_id: "srvtoolu_1",
      content: references("create_issue"),
    });
  });

  it("sends a failed search back with its error", () => {
    const raw = {
      type: "tool_search_tool_result_error",
      error_code: "unavailable",
    };
    const part = searchPart({
      isError: true,
      artifact: withToolSearchData(undefined, { provider: "anthropic", raw }),
    });
    const out = convertMessages([reply(part)], { deferredTools: deferred });
    expect((out[0].content as unknown[])[1]).toMatchObject({ content: raw });
  });

  it("opens a new round after the calls already answered", () => {
    const call = {
      type: "tool-call",
      toolCallId: "toolu_0",
      toolName: "insert_text",
      args: {},
      argsText: "{}",
      result: "ok",
    };
    const out = convertMessages([reply(call, searchPart())], {
      deferredTools: deferred,
    });
    expect(out.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ]);
  });

  it.each([
    ["the request defers nothing", searchPart(), undefined],
    ["the request defers nothing (empty set)", searchPart(), new Set<string>()],
    [
      "another provider ran it",
      searchPart({
        artifact: withToolSearchData(undefined, { provider: "openai" }),
      }),
      deferred,
    ],
    [
      "it never finished",
      searchPart({
        artifact: withToolSearchData(undefined, { provider: "anthropic" }),
      }),
      deferred,
    ],
  ])("leaves the search out when %s", (_name, part, deferredTools) => {
    const text = { type: "text", text: "done" };
    expect(convertMessages([reply(part, text)], { deferredTools })).toEqual([
      { role: "assistant", content: [text] },
    ]);
  });

  it("answers a source's own search_tools like any other call", () => {
    const own = searchPart({ artifact: undefined, toolCallId: "toolu_1" });
    const out = convertMessages([reply(own)], { deferredTools: deferred });
    expect((out[0].content as Array<{ type: string }>)[0].type).toBe(
      "tool_use"
    );
    expect(out[1].role).toBe("user");
  });
});

describe("anthropic/stream — a search the API ran", () => {
  const run = async (events: unknown[]): Promise<ThreadMessageLike> => {
    async function* stream() {
      for (const event of events) yield event as never;
    }
    const gen = readStream(stream());
    for (;;) {
      const next = await gen.next();
      if (next.done) return next.value.message;
    }
  };

  const start = (index: number, content_block: unknown) => ({
    type: "content_block_start",
    index,
    content_block,
  });

  const searchUse = start(0, {
    type: "server_tool_use",
    id: "srvtoolu_1",
    name: "tool_search_tool_bm25",
  });
  const query = {
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: '{"query":"issue"}' },
  };
  const opening = [
    { type: "message_start", message: { role: "assistant", usage: {} } },
    searchUse,
    query,
  ];

  it("stores the search as a search_tools part with the API's result", async () => {
    const message = await run([
      ...opening,
      start(1, {
        type: "tool_search_tool_result",
        tool_use_id: "srvtoolu_1",
        content: references("create_issue"),
      }),
      { type: "message_stop" },
    ]);
    expect(message.content).toEqual([
      {
        type: "tool-call",
        toolCallId: "srvtoolu_1",
        toolName: SEARCH_TOOLS_TOOL,
        args: { query: "issue" },
        argsText: '{"query":"issue"}',
        result: toToolSearchResult(["create_issue"]),
        artifact: {
          toolSearch: {
            provider: "anthropic",
            tool: "tool_search_tool_bm25",
            raw: references("create_issue"),
          },
        },
      },
    ]);
  });

  it("stores a failed search as an error", async () => {
    const message = await run([
      ...opening,
      start(1, {
        type: "tool_search_tool_result",
        tool_use_id: "srvtoolu_1",
        content: {
          type: "tool_search_tool_result_error",
          error_code: "unavailable",
        },
      }),
      { type: "message_stop" },
    ]);
    expect((message.content as unknown[])[0]).toMatchObject({
      result: '{"error":"unavailable"}',
      isError: true,
    });
  });

  it("round-trips what it stored", async () => {
    const message = await run([
      ...opening,
      start(1, {
        type: "tool_search_tool_result",
        tool_use_id: "srvtoolu_1",
        content: references("create_issue"),
      }),
      { type: "message_stop" },
    ]);
    const out = convertMessages([message], {
      deferredTools: new Set(["create_issue"]),
    });
    expect(
      (out[0].content as Array<{ type: string }>).map((b) => b.type)
    ).toEqual(["server_tool_use", "tool_search_tool_result"]);
  });
});

describe("anthropic/messages — tools a call made available", () => {
  const call = (extra: Record<string, unknown> = {}) => ({
    type: "tool-call",
    toolCallId: "toolu_1",
    toolName: "open_document",
    args: {},
    argsText: "{}",
    result: "opened",
    artifact: withToolsAdded(undefined, ["add_chart", "loaded_tool"]),
    ...extra,
  });
  const resultOf = (out: ReturnType<typeof convertMessages>) =>
    (out[1].content as Array<{ content: unknown }>)[0].content;

  it("references the deferred ones after the result", () => {
    const out = convertMessages([reply(call())], {
      deferredTools: new Set(["add_chart"]),
    });
    expect(resultOf(out)).toEqual([
      { type: "text", text: "opened" },
      { type: "tool_reference", tool_name: "add_chart" },
    ]);
  });

  it("sends a blank result as the references alone", () => {
    const out = convertMessages([reply(call({ result: " " }))], {
      deferredTools: new Set(["add_chart"]),
    });
    expect(resultOf(out)).toEqual([
      { type: "tool_reference", tool_name: "add_chart" },
    ]);
  });

  it("sends the result as it is when told to leave the references out", () => {
    const out = convertMessages([reply(call())], {
      deferredTools: new Set(["add_chart"]),
      toolReferences: false,
    });
    expect(resultOf(out)).toBe("opened");
  });

  it("sends the result as it is when the request defers none of them", () => {
    expect(resultOf(convertMessages([reply(call())], {}))).toBe("opened");
    expect(
      resultOf(
        convertMessages([reply(call())], { deferredTools: new Set(["x"]) })
      )
    ).toBe("opened");
  });
});
