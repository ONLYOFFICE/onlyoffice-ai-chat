import { describe, expect, it, vi } from "vitest";
import {
  buildToolContext,
  executeAdapterTool,
  executeAdapterTools,
  mergeToolsByName,
  resolveToolSource,
} from "../tools";
import type { ToolsAdapter } from "../../../tools-adapter";

const {
  callWebSearchToolMock,
  callImageGenerationToolMock,
  getWebSearchToolsMock,
  getImageGenerationToolsMock,
  resumeChatMock,
} = vi.hoisted(() => ({
  callWebSearchToolMock: vi.fn(),
  callImageGenerationToolMock: vi.fn(),
  getWebSearchToolsMock: vi.fn().mockResolvedValue([]),
  getImageGenerationToolsMock: vi.fn().mockResolvedValue([]),
  resumeChatMock: vi.fn(),
}));

vi.mock("../../web-search", () => ({
  callWebSearchTool: callWebSearchToolMock,
  getWebSearchTools: getWebSearchToolsMock,
  WEB_SEARCH_TYPE: "web-search",
}));

const { callSkillsToolMock, getSkillsToolsMock } = vi.hoisted(() => ({
  callSkillsToolMock: vi.fn(),
  getSkillsToolsMock: vi.fn().mockReturnValue([]),
}));

vi.mock("../../context/skills", () => ({
  callSkillsTool: callSkillsToolMock,
  getSkillsTools: getSkillsToolsMock,
  READ_SKILL_TOOL: "read_skill",
  SKILLS_TYPE: "skills",
}));

vi.mock("../sources/image-generation", () => ({
  callImageGenerationTool: callImageGenerationToolMock,
  getImageGenerationTools: getImageGenerationToolsMock,
  IMAGE_GENERATION_TYPE: "image-generation",
}));

vi.mock("../tool-call", () => ({
  readToolCall: (m: { content?: unknown[] }, idx: number) => {
    const part = (m.content as unknown[])?.[idx] as
      | { type?: string }
      | undefined;
    if (!part || part.type !== "tool-call") return null;
    return part as never;
  },
  readToolCallArgs: (m: { content?: unknown[] }, idx: number) => {
    const part = (m.content as unknown[])?.[idx] as
      | { args?: Record<string, unknown> }
      | undefined;
    return part?.args ?? {};
  },
  patchToolCallProgress: (
    m: { content?: unknown[] },
    idx: number,
    progress: unknown[]
  ) => ({
    ...m,
    content: (m.content as unknown[]).map((part, i) =>
      i === idx ? { ...(part as object), artifact: { progress } } : part
    ),
  }),
  resumeChat: resumeChatMock,
}));

const tool = (name: string, description = "d") => ({
  name,
  description,
  inputSchema: { type: "object" },
});

function makeStorage(disabled: Record<string, string[]> = {}) {
  return {
    toolPrefs: { readDisabled: vi.fn().mockResolvedValue(disabled) },
  } as never;
}

describe("mergeToolsByName", () => {
  it("dedupes by name with override winning", () => {
    const base = [tool("a", "base"), tool("b")];
    const override = [tool("a", "override"), tool("c")];
    const merged = mergeToolsByName(base, override);
    expect(merged.map((t) => t.name)).toEqual(["a", "b", "c"]);
    expect(merged[0].description).toBe("override");
  });
});

describe("resolveToolSource", () => {
  const userSet = new Set(["u1"]);
  const adapterSet = new Set(["a1"]);
  it("returns 'unknown' for null name", () => {
    expect(resolveToolSource(null, userSet, adapterSet)).toBe("unknown");
  });
  it("classifies as 'user' when in userToolNames", () => {
    expect(resolveToolSource("u1", userSet, adapterSet)).toBe("user");
  });
  it("classifies as 'adapter' when only in adapter set", () => {
    expect(resolveToolSource("a1", userSet, adapterSet)).toBe("adapter");
  });
  it("classifies as 'unknown' when in neither", () => {
    expect(resolveToolSource("missing", userSet, adapterSet)).toBe("unknown");
  });
});

describe("buildToolContext", () => {
  it("merges adapter, web-search, image-gen and user tools", async () => {
    getWebSearchToolsMock.mockResolvedValue([tool("web_search")]);
    getImageGenerationToolsMock.mockResolvedValue([tool("generate_image")]);
    const adapter: ToolsAdapter = {
      getTools: vi.fn().mockResolvedValue({ custom: [tool("ad_tool")] }),
      callTool: vi.fn(),
    };
    const userTools = [tool("user_tool"), tool("ad_tool", "user-override")];

    const ctx = await buildToolContext(makeStorage(), adapter, userTools);
    const names = ctx.mergedTools.map((t) => t.name);
    expect(names).toContain("user_tool");
    expect(names).toContain("web_search");
    expect(names).toContain("generate_image");
    expect(names).toContain("ad_tool");
    expect(ctx.mergedTools.find((t) => t.name === "ad_tool")?.description).toBe(
      "user-override"
    );
    expect(ctx.userToolNames.has("user_tool")).toBe(true);
    expect(ctx.adapterToolNames.has("web_search")).toBe(true);
  });

  it("stamps adapter and built-in tools with their group's serverType (bug 84009)", async () => {
    getWebSearchToolsMock.mockResolvedValue([tool("web_search")]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const adapter: ToolsAdapter = {
      getTools: vi.fn().mockResolvedValue({
        calculator: [tool("get_time"), { ...tool("own"), serverType: "kept" }],
      }),
      callTool: vi.fn(),
    };

    const ctx = await buildToolContext(makeStorage(), adapter, []);
    const byName = new Map(ctx.mergedTools.map((t) => [t.name, t]));
    expect(byName.get("get_time")?.serverType).toBe("calculator");
    // A source that already attributed its tool wins over the group key.
    expect(byName.get("own")?.serverType).toBe("kept");
    expect(byName.get("web_search")?.serverType).toBe("web-search");
  });

  it("drops caller tools carrying enabled: false (Bug 83162)", async () => {
    getWebSearchToolsMock.mockResolvedValue([]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const userTools = [
      { ...tool("active_tool"), enabled: true },
      { ...tool("disabled_tool"), enabled: false },
      tool("flagless_tool"),
    ];

    const ctx = await buildToolContext(makeStorage(), undefined, userTools);

    const names = ctx.mergedTools.map((t) => t.name);
    expect(names).toContain("active_tool");
    expect(names).toContain("flagless_tool");
    expect(names).not.toContain("disabled_tool");
    // The lookup set must agree, or a call to the disabled tool would still
    // resolve as a user tool and pause the stream on approval.
    expect(ctx.userToolNames.has("disabled_tool")).toBe(false);
    expect(ctx.userTools.map((t) => t.name)).not.toContain("disabled_tool");
  });

  it("drops adapter and built-in tools carrying enabled: false", async () => {
    getWebSearchToolsMock.mockResolvedValue([
      { ...tool("web_search"), enabled: false },
    ]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const adapter: ToolsAdapter = {
      getTools: vi.fn().mockResolvedValue({
        custom: [{ ...tool("ad_off"), enabled: false }, tool("ad_on")],
      }),
      callTool: vi.fn(),
    };

    const ctx = await buildToolContext(makeStorage(), adapter, []);

    const names = ctx.mergedTools.map((t) => t.name);
    expect(names).toContain("ad_on");
    expect(names).not.toContain("ad_off");
    expect(names).not.toContain("web_search");
    expect(ctx.adapterToolNames.has("ad_off")).toBe(false);
  });

  it("omits the built-in generate_image tool when disableBuiltinImageTool is true", async () => {
    getWebSearchToolsMock.mockResolvedValue([tool("web_search")]);
    getImageGenerationToolsMock.mockResolvedValue([tool("generate_image")]);
    // Mocks aren't auto-reset between tests in this file; clear the call
    // log so the "never called" assertion reflects only this invocation.
    getImageGenerationToolsMock.mockClear();

    const ctx = await buildToolContext(
      makeStorage(),
      undefined,
      [],
      undefined,
      undefined,
      [],
      true
    );

    const names = ctx.mergedTools.map((t) => t.name);
    expect(names).not.toContain("generate_image");
    expect(names).toContain("web_search");
    // The opt-out short-circuits before the assignment read.
    expect(getImageGenerationToolsMock).not.toHaveBeenCalled();
  });

  it("marks tools from systemServerTypes groups as systemToolNames", async () => {
    getWebSearchToolsMock.mockResolvedValue([tool("web_search")]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const adapter: ToolsAdapter = {
      getTools: vi.fn().mockResolvedValue({
        sysA: [tool("sys_one")],
        hostB: [tool("host_one")],
      }),
      callTool: vi.fn(),
    };

    const ctx = await buildToolContext(
      makeStorage(),
      adapter,
      [],
      undefined,
      undefined,
      ["sysA"]
    );

    expect(ctx.systemToolNames.has("sys_one")).toBe(true);
    // Other adapter groups and built-ins are NOT system tools.
    expect(ctx.systemToolNames.has("host_one")).toBe(false);
    expect(ctx.systemToolNames.has("web_search")).toBe(false);
    // System tools are still adapter tools.
    expect(ctx.adapterToolNames.has("sys_one")).toBe(true);
  });

  it("filters out tools disabled in storage.toolPrefs", async () => {
    getWebSearchToolsMock.mockResolvedValue([
      tool("web_search"),
      tool("web_crawling"),
    ]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const adapter: ToolsAdapter = {
      getTools: vi.fn().mockResolvedValue({}),
      callTool: vi.fn(),
    };
    const ctx = await buildToolContext(
      makeStorage({ "web-search": ["web_crawling"] }),
      adapter,
      []
    );
    expect(ctx.adapterTools.map((t) => t.name)).toEqual(["web_search"]);
  });

  it("drops caller tools disabled in storage.toolPrefs for their serverType", async () => {
    getWebSearchToolsMock.mockResolvedValue([]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const userTools = [
      { ...tool("kept"), serverType: "mcp" },
      { ...tool("turned_off"), serverType: "mcp" },
      // Same bare name, different server type — must survive.
      { ...tool("turned_off"), serverType: "editor" },
    ];

    const ctx = await buildToolContext(
      makeStorage({ mcp: ["turned_off"] }),
      undefined,
      userTools
    );

    expect(ctx.userTools).toEqual([
      { ...tool("kept"), serverType: "mcp" },
      { ...tool("turned_off"), serverType: "editor" },
    ]);
    // The lookup set must agree, or a call to the disabled tool would still
    // resolve as a user tool and pause the stream on approval.
    expect(ctx.mergedTools.map((t) => t.name)).toEqual(["kept", "turned_off"]);
  });

  it("leaves caller tools without a serverType to the caller's own filtering", async () => {
    getWebSearchToolsMock.mockResolvedValue([]);
    getImageGenerationToolsMock.mockResolvedValue([]);

    const ctx = await buildToolContext(
      makeStorage({ mcp: ["legacy_tool"] }),
      undefined,
      [tool("legacy_tool")]
    );

    // A client older than `TMCPItem.serverType` pre-filters its own list;
    // the engine cannot attribute the tool to a group, so it keeps it
    // rather than guessing.
    expect(ctx.mergedTools.map((t) => t.name)).toEqual(["legacy_tool"]);
  });

  it("sends the merged tools sorted by name, whatever order the sources answer in", async () => {
    getWebSearchToolsMock.mockResolvedValue([tool("web_search")]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const adapter: ToolsAdapter = {
      getTools: vi.fn().mockResolvedValue({
        zeta: [tool("zeta_tool")],
        alpha: [tool("beta_tool"), tool("alpha_tool")],
      }),
      callTool: vi.fn(),
    };

    const ctx = await buildToolContext(makeStorage({}), adapter, [
      { ...tool("mcp_tool"), serverType: "mcp" },
    ]);

    // The tool list heads the cached prompt prefix; a reshuffle between
    // two rounds would invalidate it, history included.
    expect(ctx.mergedTools.map((t) => t.name)).toEqual([
      "alpha_tool",
      "beta_tool",
      "mcp_tool",
      "web_search",
      "zeta_tool",
    ]);
  });

  it("forwards entityId to adapter.getTools", async () => {
    getWebSearchToolsMock.mockResolvedValue([]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const getTools = vi.fn().mockResolvedValue({});
    const adapter: ToolsAdapter = {
      getTools,
      callTool: vi.fn(),
    };
    await buildToolContext(makeStorage(), adapter, [], "room-1");
    expect(getTools).toHaveBeenCalledWith("room-1", undefined);
  });

  it("forwards attachment ids to adapter.getTools", async () => {
    getWebSearchToolsMock.mockResolvedValue([]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const getTools = vi.fn().mockResolvedValue({});
    const adapter: ToolsAdapter = {
      getTools,
      callTool: vi.fn(),
    };
    await buildToolContext(makeStorage(), adapter, [], "room-1", {
      attachmentId: ["a1", "a2"],
    });
    expect(getTools).toHaveBeenCalledWith("room-1", {
      attachmentId: ["a1", "a2"],
    });
  });

  it("works without an adapter", async () => {
    getWebSearchToolsMock.mockResolvedValue([]);
    getImageGenerationToolsMock.mockResolvedValue([]);
    const ctx = await buildToolContext(makeStorage(), undefined, []);
    expect(ctx.adapterTools).toEqual([]);
    expect(ctx.mergedTools).toEqual([]);
  });
});

describe("executeAdapterTool", () => {
  it("returns immediately when message has no tool-call at idx", async () => {
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: { role: "assistant", content: [{ type: "text" }] } as never,
      } as never,
      { profile: {} as never, profileId: "p", tools: [] }
    );
    expect((await gen.next()).done).toBe(true);
  });

  it("dispatches web_search through callWebSearchTool", async () => {
    callWebSearchToolMock.mockResolvedValue("web-result");
    resumeChatMock.mockImplementation(async function* () {
      yield { type: "message-end" };
    });
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: {
          role: "assistant",
          content: [
            { type: "tool-call", toolName: "web_search", args: { q: 1 } },
          ],
        } as never,
      } as never,
      { profile: {} as never, profileId: "p", tools: [] }
    );
    const events = [];
    for await (const e of gen) events.push(e);
    expect(callWebSearchToolMock).toHaveBeenCalledWith(
      expect.anything(),
      "web_search",
      { q: 1 },
      undefined,
      undefined,
      undefined
    );
    expect(resumeChatMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ result: "web-result" })
    );
    expect(events).toEqual([{ type: "message-end" }]);
  });

  it("forwards ctx.webSearchFetch to callWebSearchTool", async () => {
    callWebSearchToolMock.mockResolvedValue("web-result");
    resumeChatMock.mockImplementation(async function* () {
      yield { type: "message-end" };
    });
    const proxyFetch = vi.fn();
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: {
          role: "assistant",
          content: [
            { type: "tool-call", toolName: "web_search", args: { q: 1 } },
          ],
        } as never,
      } as never,
      {
        profile: {} as never,
        profileId: "p",
        tools: [],
        webSearchFetch: proxyFetch as never,
      }
    );
    for await (const _ of gen) void _;
    expect(callWebSearchToolMock).toHaveBeenCalledWith(
      expect.anything(),
      "web_search",
      { q: 1 },
      undefined,
      proxyFetch,
      undefined
    );
  });

  it("dispatches generate_image through callImageGenerationTool, forwarding ctx.pickFetch", async () => {
    callImageGenerationToolMock.mockResolvedValue("image-result");
    resumeChatMock.mockImplementation(async function* () {});
    const pickFetch = vi.fn();
    const controller = new AbortController();
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: {
          role: "assistant",
          content: [
            { type: "tool-call", toolName: "generate_image", args: {} },
          ],
        } as never,
      } as never,
      {
        profile: {} as never,
        profileId: "p",
        tools: [],
        pickFetch: pickFetch as never,
        signal: controller.signal,
      }
    );
    for await (const _ of gen) {
      void _;
    }
    // `pickFetch` reaches the tool so it can resolve `externalFetch` /
    // `fetchProxy` for the image-generation profile (distinct from the
    // chat profile that issued the call), and the chat's abort `signal` is
    // threaded through so a slow provider call can be cancelled (Bug 82861).
    expect(callImageGenerationToolMock).toHaveBeenCalledWith(
      expect.anything(),
      "generate_image",
      {},
      pickFetch,
      controller.signal,
      undefined
    );
    // The base64 → attachment-ref swap is centralized in `resumeChat`
    // (covered by tool-call.test.ts), so `executeAdapterTool` forwards the
    // raw tool result through unchanged.
    expect(resumeChatMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ result: "image-result" })
    );
  });

  it("dispatches custom tool via the adapter when provided", async () => {
    const adapter: ToolsAdapter = {
      callTool: vi.fn().mockResolvedValue("adapter-result"),
      getTools: vi.fn(),
    };
    resumeChatMock.mockImplementation(async function* () {});
    const gen = executeAdapterTool(
      makeStorage(),
      adapter,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: {
          role: "assistant",
          content: [{ type: "tool-call", toolName: "custom_tool", args: {} }],
        } as never,
      } as never,
      { profile: {} as never, profileId: "p", tools: [] }
    );
    for await (const _ of gen) {
      void _;
    }
    expect(adapter.callTool).toHaveBeenCalledWith("custom_tool", {}, undefined);
  });

  it("forwards entityId to adapter.callTool", async () => {
    const adapter: ToolsAdapter = {
      callTool: vi.fn().mockResolvedValue("adapter-result"),
      getTools: vi.fn(),
    };
    resumeChatMock.mockImplementation(async function* () {});
    const gen = executeAdapterTool(
      makeStorage(),
      adapter,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: {
          role: "assistant",
          content: [{ type: "tool-call", toolName: "custom_tool", args: {} }],
        } as never,
      } as never,
      {
        profile: {} as never,
        profileId: "p",
        tools: [],
        entityId: "room-1",
      }
    );
    for await (const _ of gen) {
      void _;
    }
    expect(adapter.callTool).toHaveBeenCalledWith("custom_tool", {}, "room-1");
  });

  it("returns sentinel error when no dispatcher can handle the tool", async () => {
    resumeChatMock.mockImplementation(async function* () {});
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      {
        type: "tool-call-pending",
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: {
          role: "assistant",
          content: [{ type: "tool-call", toolName: "weird", args: {} }],
        } as never,
      } as never,
      { profile: {} as never, profileId: "p", tools: [] }
    );
    for await (const _ of gen) {
      void _;
    }
    const passed = resumeChatMock.mock.calls.at(-1)![1] as { result: unknown };
    expect(JSON.parse(passed.result as string)).toEqual({
      error: "No dispatcher for tool: weird",
    });
  });
});

describe("executeAdapterTool source", () => {
  const SOURCE = { id: "room-9", type: "Room" };
  const pending = (toolName: string) =>
    ({
      type: "tool-call-pending",
      threadId: "t",
      messageId: "m",
      idx: 0,
      message: {
        role: "assistant",
        content: [{ type: "tool-call", toolName, args: {} }],
      } as never,
    }) as never;

  it("forwards the round's source to callWebSearchTool", async () => {
    callWebSearchToolMock.mockResolvedValue("web-result");
    resumeChatMock.mockImplementation(async function* () {});
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      pending("web_search"),
      {
        profile: {} as never,
        profileId: "p",
        tools: [],
        entityMeta: { source: SOURCE },
      }
    );
    for await (const _ of gen) void _;
    expect(callWebSearchToolMock).toHaveBeenCalledWith(
      expect.anything(),
      "web_search",
      {},
      undefined,
      undefined,
      SOURCE
    );
  });

  it("forwards the round's source to callImageGenerationTool", async () => {
    callImageGenerationToolMock.mockResolvedValue("image-result");
    resumeChatMock.mockImplementation(async function* () {});
    const gen = executeAdapterTool(
      makeStorage(),
      undefined,
      pending("generate_image"),
      {
        profile: {} as never,
        profileId: "p",
        tools: [],
        entityMeta: { source: SOURCE },
      }
    );
    for await (const _ of gen) void _;
    expect(callImageGenerationToolMock).toHaveBeenCalledWith(
      expect.anything(),
      "generate_image",
      {},
      undefined,
      undefined,
      SOURCE
    );
  });

  describe("room skills", () => {
    const storage = {
      toolPrefs: { readDisabled: vi.fn().mockResolvedValue({}) },
    } as never;
    const skills = {
      items: [
        {
          id: "s1",
          name: "Summaries",
          description: "",
          cloud: "nct2.onlyoffice.com",
          roomId: "r1",
        },
      ],
    };

    it("groups read_skill under the skills type, from the resolved skills", async () => {
      getSkillsToolsMock.mockReturnValueOnce([
        {
          name: "read_skill",
          serverType: "skills",
          description: "",
          inputSchema: {},
        },
      ]);
      const ctx = await buildToolContext(
        storage,
        undefined,
        [],
        undefined,
        undefined,
        [],
        false,
        skills
      );
      expect(getSkillsToolsMock).toHaveBeenCalledWith(skills);
      const tool = ctx.adapterTools.find((t) => t.name === "read_skill");
      expect(tool?.serverType).toBe("skills");
      expect(ctx.adapterToolNames.has("read_skill")).toBe(true);
    });

    it("offers nothing when no skills were resolved", async () => {
      getSkillsToolsMock.mockReturnValueOnce([]);
      const ctx = await buildToolContext(storage, undefined, []);
      expect(getSkillsToolsMock).toHaveBeenCalledWith(undefined);
      expect(ctx.adapterToolNames.has("read_skill")).toBe(false);
    });

    it("dispatches read_skill to the skills source with the round's skills", async () => {
      callSkillsToolMock.mockResolvedValueOnce("# Summaries");
      resumeChatMock.mockImplementationOnce(async function* () {});
      const event = {
        type: "tool-call-pending" as const,
        threadId: "t1",
        messageId: "m1",
        idx: 0,
        autoAllow: true,
        message: {
          role: "assistant" as const,
          content: [
            {
              type: "tool-call",
              toolCallId: "c1",
              toolName: "read_skill",
              args: { id: "s1", aiChatIntent: "reading" },
            },
          ],
        },
      };
      const gen = executeAdapterTool(storage, undefined, event as never, {
        profile: {} as never,
        profileId: "p1",
        tools: [],
        skills,
      });
      for await (const _ of gen) void _;
      expect(callSkillsToolMock).toHaveBeenCalledWith(storage, skills, {
        id: "s1",
      });
      expect(resumeChatMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ result: "# Summaries" })
      );
    });
  });
});

describe("executeAdapterTool progress", () => {
  const pending = {
    type: "tool-call-pending",
    threadId: "t",
    messageId: "m",
    idx: 0,
    message: {
      role: "assistant",
      content: [{ type: "tool-call", toolName: "long_tool", args: {} }],
    },
  } as never;

  const collect = async (gen: AsyncGenerator<unknown>) => {
    const events: unknown[] = [];
    for await (const event of gen) events.push(event);
    return events;
  };

  it("streams the reported progress on the pending card before the resume", async () => {
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn(async (_name, _args, _entity, options) => {
        options?.onprogress?.({ progress: 1, message: "Open the file" });
        await Promise.resolve();
        options?.onprogress?.({ progress: 1, message: "Open the file" });
        options?.onprogress?.({ progress: 2, total: 3, message: "Chart" });
        await Promise.resolve();
        return "done";
      }),
    };
    resumeChatMock.mockImplementation(async function* () {
      yield { type: "message-end", resumed: true };
    });

    const events = await collect(
      executeAdapterTool(makeStorage(), adapter, pending, {
        profile: {} as never,
        profileId: "p",
        tools: [],
        toolProgress: true,
      })
    );

    const deltas = events.filter(
      (e) => (e as { type: string }).type === "message-delta"
    ) as { message: { content: { artifact?: { progress: unknown[] } }[] } }[];
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.at(-1)!.message.content[0].artifact).toEqual({
      progress: [
        { progress: 1, message: "Open the file" },
        { progress: 2, total: 3, message: "Chart" },
      ],
    });
    expect(events.at(-1)).toEqual({ type: "message-end", resumed: true });
    expect(resumeChatMock.mock.calls.at(-1)![1].result).toBe("done");
  });

  it("passes no callback while progress is off", async () => {
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn().mockResolvedValue("done"),
    };
    resumeChatMock.mockImplementation(async function* () {});

    const events = await collect(
      executeAdapterTool(makeStorage(), adapter, pending, {
        profile: {} as never,
        profileId: "p",
        tools: [],
      })
    );

    expect(events).toEqual([]);
    expect(adapter.callTool).toHaveBeenCalledWith("long_tool", {}, undefined);
  });

  it("rethrows a rejection as it does without progress", async () => {
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn(async (_name, _args, _entity, options) => {
        options?.onprogress?.({ progress: 1, message: "Start" });
        throw new Error("boom");
      }),
    };
    resumeChatMock.mockImplementation(async function* () {});

    await expect(
      collect(
        executeAdapterTool(makeStorage(), adapter, pending, {
          profile: {} as never,
          profileId: "p",
          tools: [],
          toolProgress: true,
        })
      )
    ).rejects.toThrow("boom");
  });
});

describe("executeAdapterTools", () => {
  const collect = async (gen: AsyncGenerator<unknown>) => {
    const events: unknown[] = [];
    for await (const event of gen) events.push(event);
    return events;
  };

  const twoCalls = {
    type: "tool-call-pending",
    threadId: "t",
    messageId: "m",
    idx: 0,
    message: {
      role: "assistant",
      content: [
        { type: "tool-call", toolName: "slow", args: { n: 1 } },
        { type: "text", text: "and" },
        { type: "tool-call", toolName: "fast", args: { n: 2 } },
        { type: "tool-call", toolName: "ghost", args: {} },
      ],
    },
  } as never;

  it("dispatches the batch side by side and resumes once with every result", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const started: string[] = [];
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn(async (name: string) => {
        started.push(name);
        if (name === "slow") await gate;
        return `${name}-done`;
      }),
    };
    resumeChatMock.mockClear();
    resumeChatMock.mockImplementation(async function* () {
      yield { type: "message-end" };
    });

    const run = collect(
      executeAdapterTools(
        makeStorage(),
        adapter,
        twoCalls,
        [{ idx: 0 }, { idx: 2 }, { idx: 3, result: "preset" }],
        {
          profile: {} as never,
          profileId: "p",
          tools: [],
          parallelToolCalls: true,
        }
      )
    );
    // Both dispatches are in flight before the slow one is released.
    await vi.waitFor(() => expect(started).toEqual(["slow", "fast"]));
    release();
    const events = await run;

    expect(events).toEqual([{ type: "message-end" }]);
    // The preset result is recorded without a dispatch.
    expect(adapter.callTool).toHaveBeenCalledTimes(2);
    expect(resumeChatMock).toHaveBeenCalledTimes(1);
    const [ctx, input] = resumeChatMock.mock.calls[0];
    expect(ctx).toMatchObject({ parallelToolCalls: true });
    expect(input).toMatchObject({
      idx: 0,
      result: "slow-done",
      moreResults: [
        { idx: 2, result: "fast-done" },
        { idx: 3, result: "preset" },
      ],
    });
  });

  it("skips parts that are not tool calls and does nothing for an empty batch", async () => {
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn().mockResolvedValue("x"),
    };
    resumeChatMock.mockClear();
    const events = await collect(
      executeAdapterTools(makeStorage(), adapter, twoCalls, [{ idx: 1 }], {
        profile: {} as never,
        profileId: "p",
        tools: [],
      })
    );
    expect(events).toEqual([]);
    expect(adapter.callTool).not.toHaveBeenCalled();
    expect(resumeChatMock).not.toHaveBeenCalled();
  });

  it("redraws every running card from its own log while progress is on", async () => {
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn(async (name: string, _args, _entity, options) => {
        options?.onprogress?.({ progress: 1, message: `${name} start` });
        await Promise.resolve();
        options?.onprogress?.({ progress: 2, message: `${name} end` });
        return `${name}-done`;
      }),
    };
    resumeChatMock.mockImplementation(async function* () {
      yield { type: "message-end" };
    });

    const events = await collect(
      executeAdapterTools(
        makeStorage(),
        adapter,
        twoCalls,
        [{ idx: 0 }, { idx: 2 }],
        {
          profile: {} as never,
          profileId: "p",
          tools: [],
          toolProgress: true,
        }
      )
    );

    const deltas = events.filter(
      (e) => (e as { type: string }).type === "message-delta"
    ) as { message: { content: { artifact?: { progress: unknown[] } }[] } }[];
    expect(deltas.length).toBeGreaterThan(0);
    const last = deltas.at(-1)!.message.content;
    expect(last[0].artifact).toEqual({
      progress: [
        { progress: 1, message: "slow start" },
        { progress: 2, message: "slow end" },
      ],
    });
    expect(last[2].artifact).toEqual({
      progress: [
        { progress: 1, message: "fast start" },
        { progress: 2, message: "fast end" },
      ],
    });
    expect(last[1].artifact).toBeUndefined();
    expect(events.at(-1)).toEqual({ type: "message-end" });
  });

  it("records a thrown dispatch as that call's error and keeps its siblings' results", async () => {
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn(async (name: string) => {
        if (name === "fast") throw new Error("boom");
        return "ok";
      }),
    };
    resumeChatMock.mockReset();
    resumeChatMock.mockImplementation(async function* () {
      yield { type: "message-end" };
    });
    await collect(
      executeAdapterTools(
        makeStorage(),
        adapter,
        twoCalls,
        [{ idx: 0 }, { idx: 2 }],
        {
          profile: {} as never,
          profileId: "p",
          tools: [],
        }
      )
    );
    expect(resumeChatMock).toHaveBeenCalledTimes(1);
    expect(resumeChatMock.mock.calls[0][1]).toMatchObject({
      idx: 0,
      result: "ok",
      moreResults: [{ idx: 2, result: JSON.stringify({ error: "boom" }) }],
    });
  });

  it("ends the batch when a dispatch rejects after the round was aborted", async () => {
    const controller = new AbortController();
    const adapter: ToolsAdapter = {
      getTools: vi.fn(),
      callTool: vi.fn(async (name: string) => {
        if (name === "fast") {
          controller.abort();
          throw new Error("aborted");
        }
        return "ok";
      }),
    };
    resumeChatMock.mockClear();
    await expect(
      collect(
        executeAdapterTools(
          makeStorage(),
          adapter,
          twoCalls,
          [{ idx: 0 }, { idx: 2 }],
          {
            profile: {} as never,
            profileId: "p",
            tools: [],
            signal: controller.signal,
          }
        )
      )
    ).rejects.toThrow("aborted");
    expect(resumeChatMock).not.toHaveBeenCalled();
  });
});
