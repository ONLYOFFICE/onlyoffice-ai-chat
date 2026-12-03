import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { Profile } from "../../../types";
import { AbstractBaseProvider } from "../../../providers";
import {
  registerProvider,
  unregisterProvider,
  type ProviderConstructor,
} from "../../../providers";
import type { StorageAdapter } from "../../../storage";
import { AIEngine } from "../engine";
import { EMPTY_TOOL_RESULT } from "../tool-call";

const sendMessageMock = vi.fn();
const sendMessageSyncMock = vi.fn();

class StubProvider extends AbstractBaseProvider {
  async *sendMessage(
    args: Parameters<AbstractBaseProvider["sendMessage"]>[0]
  ): ReturnType<AbstractBaseProvider["sendMessage"]> {
    yield* sendMessageMock(args);
  }
  async sendMessageSync(
    args: Parameters<AbstractBaseProvider["sendMessageSync"]>[0]
  ): Promise<string> {
    return sendMessageSyncMock(args);
  }
  static getName(): string {
    return "Stub";
  }
  static getBaseUrl(): string {
    return "https://stub";
  }
  static async checkProvider(): Promise<boolean> {
    return true;
  }
  static async getProviderModels(): Promise<[]> {
    return [];
  }
}

const STUB = "engine-resume-stub";
const profile: Profile = {
  id: "p1",
  name: "P",
  providerType: STUB,
  baseUrl: "https://stub",
  modelId: "m",
  capabilities: 0xff,
};

function makeStorage() {
  let messages: ThreadMessageLike[] = [];
  let allowAlways: string[] = [];
  const update = vi.fn(async (id: string, msg: ThreadMessageLike) => {
    messages = messages.map((m) =>
      (m as { id?: string }).id === id ? { ...msg, id } : m
    );
  });
  const create = vi.fn(async (_t: string, m: ThreadMessageLike) => {
    const stored = { ...m, id: `m${messages.length + 1}` };
    messages.push(stored);
    return stored;
  });
  const storage = {
    profiles: { readById: vi.fn(async () => profile) },
    assignments: {
      readByType: vi.fn(async () => "p1"),
      readAll: vi.fn(async () => ({})),
      delete: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
    },
    threads: {
      create: vi.fn(),
      readById: vi.fn(async () => null),
      readAll: vi.fn(async () => []),
      update: vi.fn(),
      touch: vi.fn(),
      delete: vi.fn(),
    },
    messages: {
      create,
      readById: vi.fn(
        async (id: string) =>
          messages.find((m) => (m as { id?: string }).id === id) ?? null
      ),
      readByThread: vi.fn(async () => [...messages]),
      update,
      deleteByThread: vi.fn(),
    },
    webSearch: { read: vi.fn(async () => null) },
    toolPrefs: {
      readAllowAlways: vi.fn(async () => [...allowAlways]),
      readDisabled: vi.fn(async () => ({})),
      upsertAllowAlways: vi.fn(async (next: string[]) => {
        allowAlways = next;
      }),
    },
  } as unknown as StorageAdapter;
  return {
    storage,
    get messages() {
      return messages;
    },
    get allowAlways() {
      return allowAlways;
    },
  };
}

async function* arrayToStream(
  items: { isEnd: boolean; responseMessage: ThreadMessageLike }[]
) {
  for (const it of items) yield it;
}

beforeEach(() => {
  registerProvider(STUB, StubProvider as unknown as ProviderConstructor);
  sendMessageMock.mockReset();
  sendMessageSyncMock.mockReset();
});

afterEach(() => {
  unregisterProvider(STUB);
  vi.restoreAllMocks();
});

const toolCallMessage: ThreadMessageLike = {
  role: "assistant",
  content: [
    { type: "tool-call", toolCallId: "c1", toolName: "search", args: { q: 1 } },
  ],
} as ThreadMessageLike;

describe("AIEngine.approveToolCall", () => {
  it("persists the tool result and yields message-end after resume", async () => {
    const final: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "after-tool" }],
    };
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([{ isEnd: true, responseMessage: final }])
    );
    const { storage } = makeStorage();
    // Pre-populate storage with the assistant tool-call message so
    // approveToolCall has something to update.
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });

    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "tool-result",
    })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual(["message-end"]);
    expect(storage.messages.update).toHaveBeenCalled();
  });

  it("adds the resumed round's usage step after the first round's", async () => {
    const final = {
      role: "assistant",
      content: [{ type: "text", text: "after-tool" }],
      metadata: {
        steps: [{ usage: { inputTokens: 30, outputTokens: 4 } }],
      },
    } as ThreadMessageLike;
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([{ isEnd: true, responseMessage: final }])
    );
    const store = makeStorage();
    const { storage } = store;
    const firstRound = {
      ...toolCallMessage,
      metadata: {
        steps: [{ usage: { inputTokens: 10, outputTokens: 5 } }],
      },
    } as ThreadMessageLike;
    await storage.messages.create("t1", firstRound);
    const engine = new AIEngine({ storage });

    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: firstRound,
      result: "tool-result",
    })) {
      events.push(e);
    }
    const end = events[events.length - 1] as { message: ThreadMessageLike };
    // `toMatchObject`: the resumed round's step also carries its timing.
    expect(end.message.metadata?.steps).toMatchObject([
      { usage: { inputTokens: 10, outputTokens: 5 } },
      { usage: { inputTokens: 30, outputTokens: 4 } },
    ]);
    expect(end.message.metadata?.steps).toHaveLength(2);
    // `store.messages` is a getter: `update` swaps the backing array, so
    // the lookup must run after the round, not on a reference taken before.
    const stored = store.messages.find(
      (m) => (m as { id?: string }).id === "m1"
    );
    expect(stored?.metadata?.steps).toEqual(end.message.metadata?.steps);
  });

  it("keeps the MCP server instructions in the resumed round", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "x" }],
          },
        },
      ])
    );
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });

    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "ok",
      actionArgs: {
        toolInstructions: { docspace: "SERVER NOTE" },
        // Notes are kept only for servers represented in the round, and every
        // tool in the merged list now carries its group.
        tools: [
          {
            name: "search",
            description: "",
            inputSchema: {},
            serverType: "docspace",
          },
        ],
      },
    })) {
      void _;
    }

    // A resume round is a fresh provider request: the notes have to be
    // re-assembled into its system prompt or the model forgets them the
    // moment the first tool runs.
    expect(sendMessageMock.mock.calls[0][0].systemPrompt).toContain(
      "SERVER NOTE"
    );
  });

  it("records the tool name in allowAlways when allowAlways is set", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "x" }],
          },
        },
      ])
    );
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "ok",
      allowAlways: true,
    })) {
      void _;
    }
    // A caller tool carries no serverType: it is a host tool and pins under
    // the `host_` prefix the settings routes address it by (bug 84293).
    expect(storage.toolPrefs.upsertAllowAlways).toHaveBeenCalledWith(
      ["host_search"],
      undefined
    );
  });

  it("pins an MCP tool under its server's token, not its bare name (bug 84009)", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "x" }],
          },
        },
      ])
    );
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "ok",
      allowAlways: true,
      actionArgs: {
        tools: [
          {
            name: "search",
            description: "",
            inputSchema: {},
            serverType: "calculator",
          },
        ],
      },
    })) {
      void _;
    }
    expect(storage.toolPrefs.upsertAllowAlways).toHaveBeenCalledWith(
      ["calculator_search"],
      undefined
    );
  });

  it("does not duplicate already-allowed tool", async () => {
    sendMessageMock.mockReturnValueOnce(arrayToStream([]));
    const { storage } = makeStorage();
    storage.toolPrefs.readAllowAlways = vi.fn(async () => ["search"]);
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "ok",
      allowAlways: true,
    })) {
      void _;
    }
    expect(storage.toolPrefs.upsertAllowAlways).not.toHaveBeenCalled();
  });

  it("executes a system tool server-side on approve, ignoring the client result", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "done" }],
          },
        },
      ])
    );
    const sysToolCallMessage: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "sys_search",
          args: { q: 1 },
        },
      ],
    } as ThreadMessageLike;

    const callTool = vi.fn().mockResolvedValue(JSON.stringify({ ok: true }));
    const toolsAdapter = {
      getTools: vi.fn().mockResolvedValue({
        sysSrv: [{ name: "sys_search", description: "", inputSchema: {} }],
      }),
      callTool,
    };

    const { storage } = makeStorage();
    await storage.messages.create("t1", sysToolCallMessage);
    const engine = new AIEngine({
      storage,
      toolsAdapter,
      systemServerTypes: ["sysSrv"],
    });

    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: sysToolCallMessage,
      result: "IGNORED-client-result",
    })) {
      events.push(e);
    }

    // Engine executed the tool server-side rather than trusting the client.
    expect(callTool).toHaveBeenCalledWith("sys_search", { q: 1 }, undefined);
    expect(events.map((e) => e.type)).toContain("message-end");
  });

  it("runs a system tool with the args the consumer's middleware rewrote", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "done" }],
          },
        },
      ])
    );
    const sysToolCallMessage: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "sys_search",
          args: { q: "raw" },
        },
      ],
    } as ThreadMessageLike;
    const callTool = vi.fn().mockResolvedValue(JSON.stringify({ ok: true }));
    const toolsAdapter = {
      getTools: vi.fn().mockResolvedValue({
        sysSrv: [{ name: "sys_search", description: "", inputSchema: {} }],
      }),
      callTool,
    };
    const store = makeStorage();
    await store.storage.messages.create("t1", sysToolCallMessage);
    const engine = new AIEngine({
      storage: store.storage,
      toolsAdapter,
      systemServerTypes: ["sysSrv"],
    });

    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      result: undefined,
      args: { q: "patched" },
    })) {
      void _;
    }

    expect(callTool).toHaveBeenCalledWith(
      "sys_search",
      { q: "patched" },
      undefined
    );
    // The stored call shows the args it ran with.
    const part = (
      store.messages[0].content as unknown as { args?: unknown }[]
    )[0];
    expect(part.args).toEqual({ q: "patched" });
  });

  it("stores a local tool's rewritten args alongside the client result", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "done" }],
          },
        },
      ])
    );
    const store = makeStorage();
    await store.storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage: store.storage });
    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      result: "client-result",
      args: { q: "patched" },
    })) {
      void _;
    }
    const part = (
      store.messages[0].content as unknown as {
        args?: unknown;
        result?: unknown;
      }[]
    )[0];
    expect(part.args).toEqual({ q: "patched" });
    expect(part.result).toBe("client-result");
  });

  it("uses the client result for non-system tools (no server-side exec)", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "done" }],
          },
        },
      ])
    );
    const callTool = vi.fn();
    const toolsAdapter = {
      getTools: vi.fn().mockResolvedValue({}),
      callTool,
    };
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({
      storage,
      toolsAdapter,
      systemServerTypes: ["sysSrv"],
    });
    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "client-result",
    })) {
      void _;
    }
    expect(callTool).not.toHaveBeenCalled();
  });

  it("resumes on the thread's own profile when the caller omits profileId", async () => {
    // Core-side guard for the "model resets after tool approve" bug: a resume
    // without an explicit profileId must recover the profile the thread is
    // bound to (persisted by sendWithStream) instead of dropping to the global
    // default assignment. Holds for ANY client of the engine — the UI sending
    // profileId is defense-in-depth, not the sole guard.
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "x" }],
          },
        },
      ])
    );
    const threadProfile: Profile = { ...profile, id: "p2", modelId: "m2" };
    const { storage } = makeStorage();
    // Thread is bound to p2; the global Chat assignment still resolves p1.
    storage.threads.readById = vi.fn(async () => ({
      threadId: "t1",
      title: "T",
      profileId: "p2",
    }));
    storage.profiles.readById = vi.fn(async (id: string) =>
      id === "p2" ? threadProfile : profile
    );
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    for await (const _ of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
      result: "ok",
      // no profileId — the bug scenario
    })) {
      void _;
    }
    // Resolved the thread's profile (p2 / m2), not the default assignment (p1).
    expect(storage.profiles.readById).toHaveBeenCalledWith("p2");
    expect(sendMessageMock.mock.calls[0][0].model).toBe("m2");
  });
});

describe("AIEngine tool-call finality (bugs 84283, 84285, 84287, 84288, 84291)", () => {
  const resolvedMessage: ThreadMessageLike = {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "search",
        args: { q: 1 },
        result: "done",
      },
    ],
  } as ThreadMessageLike;

  async function drain(gen: AsyncGenerator<unknown>) {
    for await (const _ of gen) void _;
  }

  it("rejects an approve for a call that already has a result", async () => {
    const { storage } = makeStorage();
    await storage.messages.create("t1", resolvedMessage);
    const engine = new AIEngine({ storage });
    await expect(
      drain(
        engine.approveToolCall({
          threadId: "t1",
          messageId: "m1",
          idx: 0,
          message: toolCallMessage,
          result: "overwrite",
        })
      )
    ).rejects.toMatchObject({ status: 409, expose: true });
    expect(storage.messages.update).not.toHaveBeenCalled();
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("rejects a deny for a call that already has a result", async () => {
    const { storage } = makeStorage();
    await storage.messages.create("t1", resolvedMessage);
    const engine = new AIEngine({ storage });
    await expect(
      drain(
        engine.denyToolCall({
          threadId: "t1",
          messageId: "m1",
          idx: 0,
          message: toolCallMessage,
        })
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(storage.messages.update).not.toHaveBeenCalled();
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("decides on the stored message, not the one the caller sends", async () => {
    const { storage } = makeStorage();
    await storage.messages.create("t1", resolvedMessage);
    const engine = new AIEngine({ storage });
    // The caller claims the call is still pending; storage says otherwise.
    await expect(
      drain(
        engine.approveToolCall({
          threadId: "t1",
          messageId: "m1",
          idx: 0,
          message: toolCallMessage,
          result: "x",
        })
      )
    ).rejects.toMatchObject({ status: 409 });
  });

  it("rejects an approve for a pending call that is no longer the thread tail", async () => {
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    await storage.messages.create("t1", {
      role: "user",
      content: [{ type: "text", text: "moved on" }],
    } as ThreadMessageLike);
    const engine = new AIEngine({ storage });
    await expect(
      drain(
        engine.approveToolCall({
          threadId: "t1",
          messageId: "m1",
          idx: 0,
          message: toolCallMessage,
          result: "late",
        })
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(storage.messages.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown message id", async () => {
    const { storage } = makeStorage();
    const engine = new AIEngine({ storage });
    await expect(
      drain(
        engine.denyToolCall({
          threadId: "t1",
          messageId: "nope",
          idx: 0,
          message: toolCallMessage,
        })
      )
    ).rejects.toMatchObject({ status: 409 });
  });

  it("does not pin allowAlways for a rejected approve", async () => {
    const { storage } = makeStorage();
    await storage.messages.create("t1", resolvedMessage);
    const engine = new AIEngine({ storage });
    await expect(
      drain(
        engine.approveToolCall({
          threadId: "t1",
          messageId: "m1",
          idx: 0,
          message: toolCallMessage,
          result: "x",
          allowAlways: true,
        })
      )
    ).rejects.toBeInstanceOf(Error);
    expect(storage.toolPrefs.upsertAllowAlways).not.toHaveBeenCalled();
  });
});

describe("AIEngine approve / deny without a message snapshot (bug 84608)", () => {
  const finalReply = () =>
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "ok" }],
          },
        },
      ])
    );

  it("approves from the stored message when the caller sends none", async () => {
    finalReply();
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      result: "tool-result",
    })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual(["message-end"]);
    const persisted = (storage.messages.update as ReturnType<typeof vi.fn>).mock
      .calls[0][1] as ThreadMessageLike;
    expect(
      (persisted.content as unknown as Array<{ result?: unknown }>)[0].result
    ).toBe("tool-result");
  });

  it("denies from the stored message when the caller sends none", async () => {
    finalReply();
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    const events = [];
    for await (const e of engine.denyToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
    })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual(["message-end"]);
  });
});

describe("AIEngine several tool calls in one answer", () => {
  // OpenRouter routes ignore `parallel_tool_calls: false`: one answer can
  // carry several calls. Asking the model after each one hid the rest from
  // it while they stayed queued, and the round never ended.
  const batch: ThreadMessageLike = {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "search",
        args: { q: 1 },
      },
      {
        type: "tool-call",
        toolCallId: "c2",
        toolName: "read",
        args: { id: 2 },
      },
      { type: "tool-call", toolCallId: "c3", toolName: "save", args: {} },
    ],
  } as ThreadMessageLike;
  const tools = ["search", "read", "save"].map((name) => ({
    name,
    description: "",
    inputSchema: {},
  }));
  const results = (m: ThreadMessageLike) =>
    (m.content as unknown as Array<{ result?: unknown }>).map((p) => p.result);

  async function approve(engine: AIEngine, idx: number, result: unknown) {
    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx,
      result,
      actionArgs: { tools },
    })) {
      events.push(e);
    }
    return events;
  }

  it("runs every call of the answer before the model is asked again", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "done" }],
          },
        },
      ])
    );
    const store = makeStorage();
    await store.storage.messages.create("t1", batch);
    const engine = new AIEngine({ storage: store.storage });

    const first = await approve(engine, 0, "r1");
    expect(first).toEqual([
      expect.objectContaining({
        type: "tool-call-pending",
        idx: 1,
        messageId: "m1",
      }),
    ]);
    expect(sendMessageMock).not.toHaveBeenCalled();

    const second = await approve(engine, 1, "");
    expect(second).toEqual([
      expect.objectContaining({ type: "tool-call-pending", idx: 2 }),
    ]);
    expect(sendMessageMock).not.toHaveBeenCalled();

    const last = await approve(engine, 2, "r3");
    expect(last.map((e) => e.type)).toEqual(["message-end"]);
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    // The one request that follows carries all three calls with their results.
    const sent = sendMessageMock.mock.calls[0][0]
      .messages as ThreadMessageLike[];
    const asked = sent.find((m) => m.role === "assistant") as ThreadMessageLike;
    expect(results(asked).slice(0, 3)).toEqual(["r1", EMPTY_TOOL_RESULT, "r3"]);
  });

  it("answers calls to tools not offered this turn and asks the model once", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "done" }],
          },
        },
      ])
    );
    const store = makeStorage();
    await store.storage.messages.create("t1", batch);
    const engine = new AIEngine({ storage: store.storage });
    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      result: "r1",
      actionArgs: { tools: [tools[0]] },
    })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual(["message-end"]);
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const stored = store.messages.find(
      (m) => m.id === "m1"
    ) as ThreadMessageLike;
    expect(results(stored).slice(0, 3)).toEqual([
      "r1",
      JSON.stringify({ error: 'Tool "read" is not available.' }),
      JSON.stringify({ error: 'Tool "save" is not available.' }),
    ]);
  });

  it("surfaces no further call of the answer after Stop", async () => {
    sendMessageMock.mockReturnValueOnce(arrayToStream([]));
    const store = makeStorage();
    await store.storage.messages.create("t1", batch);
    const engine = new AIEngine({ storage: store.storage });
    const stop = new AbortController();
    stop.abort();

    const events = [];
    for await (const e of engine.approveToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      result: "r1",
      actionArgs: { tools, signal: stop.signal },
    })) {
      events.push(e);
    }

    // `read` and `save` would have run next; neither is offered.
    expect(events.map((e) => e.type)).not.toContain("tool-call-pending");
    const stored = store.messages.find(
      (m) => m.id === "m1"
    ) as ThreadMessageLike;
    expect(results(stored).slice(0, 3)).toEqual(["r1", undefined, undefined]);
  });
});

describe("AIEngine.denyToolCall", () => {
  it("resumes the chat with a deny payload", async () => {
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [{ type: "text", text: "ok" }],
          },
        },
      ])
    );
    const { storage } = makeStorage();
    await storage.messages.create("t1", toolCallMessage);
    const engine = new AIEngine({ storage });
    const events = [];
    for await (const e of engine.denyToolCall({
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: toolCallMessage,
    })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual(["message-end"]);
  });
});
