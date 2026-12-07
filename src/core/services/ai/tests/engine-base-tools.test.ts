import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import type { Profile } from "../../../types";
import type { ProviderCredentials } from "../../../../shared/provider-credentials";
import { AbstractBaseProvider } from "../../../providers";
import { registerProvider, unregisterProvider } from "../../../providers";
import type { StorageAdapter } from "../../../storage";
import { AIEngine } from "../engine";
import type { TMCPItem } from "../../../../shared/mcp-item";
import { BASE_TOOLS_KEY } from "../base-tools";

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

// The stub answers for a provider with tool search, so marks survive.
const STUB = "anthropic";

const profile: Profile = {
  id: "p1",
  name: "P",
  providerType: STUB,
  baseUrl: "https://stub",
  modelId: "claude-opus-5-5",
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

const reply: ThreadMessageLike = {
  role: "assistant",
  content: [{ type: "text", text: "done" }],
};

const tool = (name: string, serverType: string): TMCPItem => ({
  name,
  description: name,
  serverType,
  inputSchema: { type: "object", properties: {} },
});

const host: TMCPItem = {
  ...tool("editor_insert", "editor"),
  requireApproval: false,
};

/** Names of the deferred tools of the provider's n-th round. */
const deferredIn = (round: number) =>
  ((sendMessageMock.mock.calls[round][0] as { tools?: TMCPItem[] }).tools ?? [])
    .filter((t) => t.deferLoading)
    .map((t) => t.name);

const send = async (engine: AIEngine, tools: TMCPItem[], threadId?: string) => {
  for await (const e of engine.sendWithStream({
    userMessage,
    threadId,
    actionArgs: { tools },
  })) {
    void e;
  }
};

beforeEach(() => {
  registerProvider(STUB, StubProvider);
  sendMessageMock.mockReset();
  sendMessageSyncMock.mockReset();
  sendMessageSyncMock.mockResolvedValue("Title");
  sendMessageMock.mockImplementation(() =>
    arrayToStream([{ isEnd: true, responseMessage: reply }])
  );
});

afterEach(() => {
  unregisterProvider(STUB);
  vi.restoreAllMocks();
});

describe("AIEngine baseToolServers", () => {
  const start = [
    host,
    tool("open_document", "ONLYOFFICE"),
    tool("create_issue", "github"),
  ];

  it("defers every MCP tool when no server is named", async () => {
    await send(new AIEngine({ storage: makeStorage().storage }), start);
    expect(deferredIn(0)).toEqual(["create_issue", "open_document"]);
  });

  it("keeps the tools a named server starts with loaded and stores them", async () => {
    const env = makeStorage();
    await send(
      new AIEngine({ storage: env.storage, baseToolServers: ["ONLYOFFICE"] }),
      start
    );
    expect(deferredIn(0)).toEqual(["create_issue"]);
    expect(env.messages[0].metadata?.custom?.[BASE_TOOLS_KEY]).toEqual({
      ONLYOFFICE: ["open_document"],
    });
  });

  it("defers what the server lists later in the thread", async () => {
    const env = makeStorage();
    const engine = new AIEngine({
      storage: env.storage,
      baseToolServers: () => ["ONLYOFFICE"],
    });
    await send(engine, start);
    await send(engine, [...start, tool("add_chart", "ONLYOFFICE")], "t1");
    expect(deferredIn(1)).toEqual(["add_chart", "create_issue"]);
    // The set of the first round stands; the second message stores none.
    const second = env.messages.filter((m) => m.role === "user")[1];
    expect(second.metadata?.custom?.[BASE_TOOLS_KEY]).toBeUndefined();
  });
});
