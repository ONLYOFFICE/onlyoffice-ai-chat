import { describe, expect, it } from "vitest";
import type { TMCPItem } from "../mcp-item";
import {
  callToolSearchTool,
  deferTools,
  getToolSearchTool,
  readFoundToolNames,
  SEARCH_TOOLS_TOOL,
  searchTools,
  TOOL_SEARCH_MAX_LIMIT,
  TOOL_SEARCH_THRESHOLD,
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

describe("shared/tool-search/getToolSearchTool", () => {
  it("is absent when nothing is deferred", () => {
    expect(getToolSearchTool(many(3))).toBeUndefined();
  });

  it("names the deferred groups in a stable order", () => {
    const tools = deferTools([
      ...many(TOOL_SEARCH_THRESHOLD),
      mcp("send", "", "slack"),
      mcp("alert", "", "alerts"),
    ]);
    const tool = getToolSearchTool(tools);
    expect(tool?.name).toBe(SEARCH_TOOLS_TOOL);
    expect(tool?.requireApproval).toBe(false);
    expect(tool?.description).toContain(
      `alerts (1), github (${TOOL_SEARCH_THRESHOLD}), slack (1)`
    );
  });
});

describe("shared/tool-search/searchTools", () => {
  const tools = deferTools([
    mcp("create_issue", "Open a new issue in a repository"),
    mcp("list_pull_requests", "List pull requests"),
    mcp("send_message", "Post a message to a channel", "slack"),
    mcp("getUserProfile", "Read a profile", "slack"),
    {
      ...mcp("run_query", "Run a query"),
      inputSchema: {
        type: "object",
        properties: {
          warehouse: { type: "string", description: "Snowflake warehouse" },
        },
      },
    },
    ...many(TOOL_SEARCH_THRESHOLD),
    host("insert_text"),
  ]);

  it("ranks a name match above a description match", () => {
    const found = searchTools(tools, "issue").map((t) => t.name);
    expect(found[0]).toBe("create_issue");
  });

  it("finds a tool by its group", () => {
    const found = searchTools(tools, "slack").map((t) => t.name);
    expect(found).toEqual(["getUserProfile", "send_message"]);
  });

  it("splits camelCase names into words", () => {
    expect(searchTools(tools, "profile")[0]?.name).toBe("getUserProfile");
  });

  it("looks into argument names and descriptions", () => {
    expect(searchTools(tools, "snowflake")[0]?.name).toBe("run_query");
  });

  it("never returns a loaded tool", () => {
    expect(searchTools(tools, "insert text")).toEqual([]);
  });

  it("caps the limit", () => {
    const found = searchTools(deferTools(many(40)), "tool", 1000);
    expect(found).toHaveLength(TOOL_SEARCH_MAX_LIMIT);
  });

  it("returns nothing for an empty query", () => {
    expect(searchTools(tools, "  ")).toEqual([]);
  });
});

describe("shared/tool-search/callToolSearchTool", () => {
  const tools = deferTools([
    mcp("create_issue", "Open a new issue"),
    ...many(TOOL_SEARCH_THRESHOLD),
  ]);

  it("lists the found tools by name and description", () => {
    const result = callToolSearchTool(tools, { query: "issue" });
    expect(JSON.parse(result)).toEqual({
      tools: [{ name: "create_issue", description: "Open a new issue" }],
    });
    expect(readFoundToolNames(result)).toEqual(["create_issue"]);
  });

  it("says so when nothing matched", () => {
    const result = callToolSearchTool(tools, { query: "zzz" });
    expect(readFoundToolNames(result)).toEqual([]);
    expect(JSON.parse(result).message).toContain("No tool matched");
  });
});

describe("shared/tool-search/readFoundToolNames", () => {
  it("reads nothing out of a result of another shape", () => {
    expect(readFoundToolNames("not json")).toEqual([]);
    expect(readFoundToolNames({ tools: "x" })).toEqual([]);
    expect(readFoundToolNames(null)).toEqual([]);
  });
});
