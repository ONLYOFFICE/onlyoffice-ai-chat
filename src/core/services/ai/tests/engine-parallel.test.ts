import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import type { Profile } from "../../../types";
import type { ProviderCredentials } from "../../../../shared/provider-credentials";
import { AbstractBaseProvider } from "../../../providers";
import { registerProvider, unregisterProvider } from "../../../providers";
import type { StorageAdapter } from "../../../storage";
import type { ToolsAdapter } from "../../../tools-adapter";
import type { ChatEvent } from "../types";
import { AIEngine } from "../engine";

const sendMessageMock = vi.fn();
const sendMessageSyncMock = vi.fn();

class StubProvider extends AbstractBaseProvider {
  constructor(creds: ProviderCredentials) {
    super(creds);
  }
  async *sendMessage(args: unknown): AsyncGenerator<SendMessageResult> {
    yield* sendMessageMock(args);
  }
  async sendMessageSync(args: unknown): Promise<string> {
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

const STUB = "ai-engine-parallel-stub";

const profile: Profile = {
  id: "p1",
  name: "P",
  providerType: STUB,
  baseUrl: "https://stub",
  modelId: "m",
  capabilities: 0xff,
};

const userMessage: ThreadMessageLike = {
  role: "user",
  content: [{ type: "text", text: "hi" }],
};

function makeStorage() {
  let messages: ThreadMessageLike[] = [];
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
      create: vi.fn(async (title: string, profileId?: string) => ({
        threadId: "t1",
        title,
        profileId,
        lastEditDate: 1000,
      })),
      readAll: vi.fn(async () => []),
      readById: vi.fn(async () => null),
      update: vi.fn(),
      touch: vi.fn(),
      delete: vi.fn(),
    },
    webSearch: { read: vi.fn(async () => null) },
    toolPrefs: {
      readAllowAlways: vi.fn(async () => []),
      readDisabled: vi.fn(async () => ({})),
      upsertAllowAlways: vi.fn(),
    },
    messages: {
      create: vi.fn(async (_t: string, m: ThreadMessageLike) => {
        const stored = { ...m, id: `m${messages.length + 1}` };
        messages.push(stored);
        return stored;
      }),
      readById: vi.fn(
        async (id: string) =>
          messages.find((m) => (m as { id?: string }).id === id) ?? null
      ),
      readByThread: vi.fn(async () => [...messages]),
      update: vi.fn(async (id: string, m: ThreadMessageLike) => {
        messages = messages.map((x) =>
          (x as { id?: string }).id === id ? { ...m, id } : x
        );
      }),
      delete: vi.fn(),
      deleteByThread: vi.fn(),
    },
    attachments: {
      readManyByIds: vi.fn(async () => []),
      create: vi.fn(),
      readById: vi.fn(async () => null),
      updateManyByIds: vi.fn(),
    },
  } as unknown as StorageAdapter;
  return {
    storage,
    get messages() {
      return messages;
    },
  };
}

async function* arrayToStream(items: SendMessageResult[]) {
  for (const it of items) yield it;
}

const call = (id: string, toolName: string) => ({
  type: "tool-call",
  toolCallId: id,
  toolName,
  args: { id },
});

const results = (m: ThreadMessageLike | undefined) =>
  ((m?.content ?? []) as unknown as { type: string; result?: unknown }[])
    .filter((c) => c.type === "tool-call")
    .map((c) => c.result);

const makeAdapter = () => {
  const started: string[] = [];
  const adapter: ToolsAdapter = {
    getTools: vi.fn(async () => ({
      svc: [
        { name: "lookup_a", description: "", inputSchema: {} },
        { name: "lookup_b", description: "", inputSchema: {} },
      ],
    })),
    callTool: vi.fn(async (name: string) => {
      started.push(name);
      // Yield once so both dispatches are observed in flight together.
      await Promise.resolve();
      return `${name}-result`;
    }),
  };
  return { adapter, started };
};

beforeEach(() => {
  registerProvider(STUB, StubProvider);
  sendMessageMock.mockReset();
  sendMessageSyncMock.mockReset();
  sendMessageSyncMock.mockResolvedValue("Title");
});

afterEach(() => {
  unregisterProvider(STUB);
  vi.restoreAllMocks();
});

describe("AIEngine parallelToolCalls", () => {
  it("runs a turn's adapter tools together and resumes the model once with every result", async () => {
    const turn: ThreadMessageLike = {
      role: "assistant",
      content: [call("a", "lookup_a"), call("b", "lookup_b")],
    } as ThreadMessageLike;
    const reply: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "done" }],
    };
    sendMessageMock
      .mockReturnValueOnce(
        arrayToStream([{ isEnd: true, responseMessage: turn }])
      )
      .mockReturnValueOnce(
        arrayToStream([{ isEnd: true, responseMessage: reply }])
      );
    const { adapter } = makeAdapter();
    const store = makeStorage();
    const engine = new AIEngine({
      storage: store.storage,
      toolsAdapter: adapter,
      parallelToolCalls: () => true,
    });

    const events: ChatEvent[] = [];
    for await (const e of engine.sendWithStream({ userMessage })) {
      events.push(e);
    }

    expect(events.map((e) => e.type)).not.toContain("tool-call-pending");
    expect(events.map((e) => e.type)).toContain("message-end");
    expect(adapter.callTool).toHaveBeenCalledTimes(2);
    // Two provider rounds: the tool turn, then one resume with both results.
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
    expect(sendMessageMock.mock.calls[0][0]).toMatchObject({
      parallelToolCalls: true,
    });
    const history = sendMessageMock.mock.calls[1][0]
      .messages as ThreadMessageLike[];
    const assistant = history.find((m) => m.role === "assistant");
    expect(results(assistant)).toEqual(["lookup_a-result", "lookup_b-result"]);
    // One storage write carried both results.
    const writes = (
      store.storage.messages.update as ReturnType<typeof vi.fn>
    ).mock.calls.map((c) => results(c[1] as ThreadMessageLike));
    expect(writes).toContainEqual(["lookup_a-result", "lookup_b-result"]);
    expect(writes).not.toContainEqual(["lookup_a-result", undefined]);
  });

  it("asks before a read-only system tool when the host's default mode is ask", async () => {
    const turn: ThreadMessageLike = {
      role: "assistant",
      content: [call("a", "sys_tool"), call("b", "lookup_b")],
    } as ThreadMessageLike;
    sendMessageMock.mockReturnValueOnce(
      arrayToStream([{ isEnd: true, responseMessage: turn }])
    );
    const callTool = vi.fn(async (name: string) => `${name}-result`);
    const adapter: ToolsAdapter = {
      getTools: vi.fn(async () => ({
        sys: [
          {
            name: "sys_tool",
            description: "",
            inputSchema: {},
            annotations: { readOnlyHint: true },
          },
        ],
        svc: [{ name: "lookup_b", description: "", inputSchema: {} }],
      })),
      callTool,
    };
    const store = makeStorage();
    const engine = new AIEngine({
      storage: store.storage,
      toolsAdapter: adapter,
      parallelToolCalls: () => true,
      systemServerTypes: ["sys"],
      defaultToolPermissionMode: "ask",
    });

    const events: ChatEvent[] = [];
    for await (const e of engine.sendWithStream({ userMessage })) {
      events.push(e);
    }

    expect(callTool.mock.calls.map((c) => c[0])).not.toContain("sys_tool");
    const pending = events.find((e) => e.type === "tool-call-pending");
    expect(pending).toMatchObject({ idx: 0, autoAllow: false });
    expect(events.map((e) => e.type)).not.toContain("message-end");
  });

  it("settles adapter and unavailable calls, then surfaces the host tool and resumes after approval", async () => {
    const turn: ThreadMessageLike = {
      role: "assistant",
      content: [
        call("h", "host_tool"),
        call("a", "lookup_a"),
        call("g", "ghost_tool"),
      ],
    } as ThreadMessageLike;
    const reply: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "done" }],
    };
    sendMessageMock
      .mockReturnValueOnce(
        arrayToStream([{ isEnd: true, responseMessage: turn }])
      )
      .mockReturnValueOnce(
        arrayToStream([{ isEnd: true, responseMessage: reply }])
      );
    const { adapter } = makeAdapter();
    const store = makeStorage();
    const engine = new AIEngine({
      storage: store.storage,
      toolsAdapter: adapter,
      parallelToolCalls: true,
    });
    const actionArgs = {
      tools: [{ name: "host_tool", description: "", inputSchema: {} }],
    };

    const events: ChatEvent[] = [];
    for await (const e of engine.sendWithStream({ userMessage, actionArgs })) {
      events.push(e);
    }

    // The model has not been resumed: the host tool is still unanswered.
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(adapter.callTool).toHaveBeenCalledTimes(1);
    const pending = events.find((e) => e.type === "tool-call-pending") as
      | Extract<ChatEvent, { type: "tool-call-pending" }>
      | undefined;
    expect(pending).toBeDefined();
    expect(pending!.idx).toBe(0);
    // The surfaced snapshot already carries the settled results.
    expect(results(pending!.message)).toEqual([
      undefined,
      "lookup_a-result",
      JSON.stringify({ error: 'Tool "ghost_tool" is not available.' }),
    ]);

    const resumed: ChatEvent[] = [];
    for await (const e of engine.approveToolCall({
      threadId: pending!.threadId,
      messageId: pending!.messageId,
      idx: pending!.idx,
      message: pending!.message,
      result: "host-result",
      actionArgs,
    })) {
      resumed.push(e);
    }

    expect(resumed.map((e) => e.type)).toEqual(["message-end"]);
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
    const history = sendMessageMock.mock.calls[1][0]
      .messages as ThreadMessageLike[];
    const assistant = history.find((m) => m.role === "assistant");
    expect(results(assistant)).toEqual([
      "host-result",
      "lookup_a-result",
      JSON.stringify({ error: 'Tool "ghost_tool" is not available.' }),
    ]);
  });

  it("runs each distinct call in order, even when its arguments repeat", async () => {
    const turn: ThreadMessageLike = {
      role: "assistant",
      content: [
        { ...call("read-before", "read_document"), args: {} },
        { ...call("switch", "switch_document"), args: {} },
        { ...call("read-after", "read_document"), args: {} },
        { ...call("append-a", "append_line"), args: {} },
        { ...call("append-b", "append_line"), args: {} },
        { ...call("append-b", "append_line"), args: {} },
      ],
    } as ThreadMessageLike;
    const reply: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "done" }],
    };
    sendMessageMock
      .mockReturnValueOnce(
        arrayToStream([{ isEnd: true, responseMessage: turn }])
      )
      .mockReturnValue(
        arrayToStream([{ isEnd: true, responseMessage: reply }])
      );
    let activeDocument = "before";
    const inserted: string[] = [];
    const adapter: ToolsAdapter = {
      getTools: vi.fn(async () => ({
        office: ["read_document", "switch_document", "append_line"].map(
          (name) => ({ name, description: "", inputSchema: {} })
        ),
      })),
      callTool: vi.fn(async (name: string) => {
        if (name === "switch_document") {
          activeDocument = "after";
          return "switched";
        }
        if (name === "append_line") {
          inserted.push(activeDocument);
          return "inserted";
        }
        return activeDocument;
      }),
    };
    const store = makeStorage();
    const engine = new AIEngine({
      storage: store.storage,
      toolsAdapter: adapter,
    });

    for await (const _ of engine.sendWithStream({ userMessage })) {
      // drain
    }

    expect(sendMessageMock.mock.calls[0][0]).toMatchObject({
      parallelToolCalls: false,
    });
    const history = sendMessageMock.mock.calls[1][0]
      .messages as ThreadMessageLike[];
    const assistant = history.find((m) => m.role === "assistant");
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
    expect(results(assistant)).toEqual([
      "before",
      "switched",
      "after",
      "inserted",
      "inserted",
    ]);
    expect(inserted).toEqual(["after", "after"]);
  });
});
