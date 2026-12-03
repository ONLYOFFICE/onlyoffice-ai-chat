import { describe, expect, it } from "vitest";
import type { TMCPItem } from "../mcp-item";
import {
  deferTools,
  readFoundToolNames,
  readToolSearchData,
  readToolSearchQuery,
  SEARCH_TOOLS_TOOL,
  TOOL_SEARCH_THRESHOLD,
  toToolSearchResult,
  withToolSearchData,
} from "../tool-search";

const mcp = (
  name: string,
  description = "",
  serverType = "github"
): TMCPItem => ({
  name,
  description,
  serverType,
  inputSchema: { type: "object", properties: {} },
});

const host = (name: string): TMCPItem => ({
  ...mcp(name, "", "editor"),
  requireApproval: false,
});

const many = (count: number): TMCPItem[] =>
  Array.from({ length: count }, (_, i) => mcp(`tool_${i}`));

describe("shared/tool-search/deferTools", () => {
  it("defers nothing below the threshold", () => {
    const out = deferTools(many(TOOL_SEARCH_THRESHOLD - 1));
    expect(out.some((t) => t.deferLoading)).toBe(false);
  });

  it("defers the tools of MCP servers from the threshold on", () => {
    const out = deferTools(many(TOOL_SEARCH_THRESHOLD));
    expect(out.every((t) => t.deferLoading === true)).toBe(true);
  });

  it("keeps host tools and the built-in groups loaded", () => {
    const tools = [
      ...many(TOOL_SEARCH_THRESHOLD),
      host("insert_text"),
      mcp("web_search", "", "web-search"),
    ];
    const out = deferTools(tools, new Set(["web-search"]));
    const loaded = out.filter((t) => !t.deferLoading).map((t) => t.name);
    expect(loaded).toEqual(["insert_text", "web_search"]);
  });

  it("lets a source overrule the choice either way", () => {
    const tools = [
      ...many(TOOL_SEARCH_THRESHOLD),
      { ...mcp("pinned"), deferLoading: false },
      { ...host("rare_host_tool"), deferLoading: true },
    ];
    const out = deferTools(tools);
    expect(out.find((t) => t.name === "pinned")).not.toHaveProperty(
      "deferLoading"
    );
    expect(out.find((t) => t.name === "rare_host_tool")?.deferLoading).toBe(
      true
    );
  });

  it("keeps a tool that belongs to no server loaded", () => {
    const askUser: TMCPItem = {
      name: "ask_user_question",
      description: "",
      inputSchema: {},
    };
    const out = deferTools([...many(TOOL_SEARCH_THRESHOLD), askUser]);
    expect(out[out.length - 1]).not.toHaveProperty("deferLoading");
  });

  it("clears a source's mark below the threshold", () => {
    const out = deferTools([{ ...mcp("a"), deferLoading: true }]);
    expect(out[0]).not.toHaveProperty("deferLoading");
  });

  it("does not touch the input", () => {
    const tools = many(TOOL_SEARCH_THRESHOLD);
    deferTools(tools);
    expect(tools.some((t) => "deferLoading" in t)).toBe(false);
  });
});

describe("shared/tool-search/search data", () => {
  const part = (artifact?: unknown, toolName = SEARCH_TOOLS_TOOL) => ({
    type: "tool-call",
    toolName,
    toolCallId: "srvtoolu_1",
    ...(artifact ? { artifact } : {}),
  });

  it("reads the data a provider stamped on a search part", () => {
    const artifact = withToolSearchData(undefined, { provider: "anthropic" });
    expect(readToolSearchData(part(artifact))).toEqual({
      provider: "anthropic",
    });
  });

  it("keeps what the artifact and the data already hold", () => {
    const first = withToolSearchData(
      { progress: [] },
      { provider: "openai", id: "ts_1" }
    );
    const second = withToolSearchData(first, {
      provider: "openai",
      outputId: "tso_1",
    });
    expect(second).toEqual({
      progress: [],
      toolSearch: { provider: "openai", id: "ts_1", outputId: "tso_1" },
    });
  });

  it("reads none off a source's own search_tools call", () => {
    expect(readToolSearchData(part())).toBeUndefined();
    expect(readToolSearchData(part({ toolSearch: {} }))).toBeUndefined();
  });

  it("reads none off a part of another name", () => {
    const artifact = withToolSearchData(undefined, { provider: "anthropic" });
    expect(readToolSearchData(part(artifact, "create_issue"))).toBeUndefined();
  });

  it("stores the found tools the way they are read back", () => {
    expect(readFoundToolNames(toToolSearchResult(["a", "b"]))).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("shared/tool-search/readFoundToolNames", () => {
  it("reads nothing out of a result of another shape", () => {
    expect(readFoundToolNames("not json")).toEqual([]);
    expect(readFoundToolNames({ tools: "x" })).toEqual([]);
    expect(readFoundToolNames(null)).toEqual([]);
  });
});

describe("shared/tool-search/readToolSearchQuery", () => {
  it("reads the query, the pattern or the paths", () => {
    expect(readToolSearchQuery({ query: " list files " })).toBe("list files");
    expect(readToolSearchQuery({ pattern: "get_.*" })).toBe("get_.*");
    expect(readToolSearchQuery({ paths: ["a", "b", 1] })).toBe("a, b");
  });

  it("reads nothing off arguments that name none", () => {
    expect(readToolSearchQuery({})).toBeUndefined();
    expect(readToolSearchQuery(undefined)).toBeUndefined();
    expect(readToolSearchQuery({ query: " ", paths: [] })).toBeUndefined();
  });
});
