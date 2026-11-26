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
import {
  ASK_USER_TOOL,
  ASK_USER_TOOL_DEFINITION,
} from "../../../../shared/ask-user";
import { ASK_USER_PROMPT_SECTION } from "../../../actions/chat/ask-user-prompt";
import { ActionType } from "../../../../shared/action-type";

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

const STUB = "ai-engine-ask-user-stub";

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

const reply: ThreadMessageLike = {
  role: "assistant",
  content: [{ type: "text", text: "done" }],
};

const hostTool: TMCPItem = {
  name: "host_tool",
  description: "",
  inputSchema: {},
};

/** Tool names and system prompt the provider got on its first round. */
const sentToProvider = () => {
  const args = sendMessageMock.mock.calls[0][0] as {
    tools?: TMCPItem[];
    systemPrompt: string;
  };
  return {
    names: (args.tools ?? []).map((t) => t.name),
    systemPrompt: args.systemPrompt,
  };
};

const send = async (engine: AIEngine) => {
  for await (const e of engine.sendWithStream({
    userMessage,
    actionArgs: { tools: [hostTool, ASK_USER_TOOL_DEFINITION] },
  })) {
    void e;
  }
};

beforeEach(() => {
  registerProvider(STUB, StubProvider);
  sendMessageMock.mockReset();
  sendMessageSyncMock.mockReset();
  sendMessageSyncMock.mockResolvedValue("Title");
  sendMessageMock.mockReturnValue(
    arrayToStream([{ isEnd: true, responseMessage: reply }])
  );
});

afterEach(() => {
  unregisterProvider(STUB);
  vi.restoreAllMocks();
});

describe("AIEngine disableAskUserTool", () => {
  it("offers a caller-supplied ask_user_question tool by default", async () => {
    await send(new AIEngine({ storage: makeStorage().storage }));

    const { names, systemPrompt } = sentToProvider();
    expect(names).toContain(ASK_USER_TOOL);
    expect(systemPrompt).toContain(ASK_USER_PROMPT_SECTION);
  });

  it("strips the tool and its prompt rule when switched off", async () => {
    await send(
      new AIEngine({
        storage: makeStorage().storage,
        disableAskUserTool: () => true,
      })
    );

    const { names, systemPrompt } = sentToProvider();
    expect(names).not.toContain(ASK_USER_TOOL);
    expect(names).toContain("host_tool");
    expect(systemPrompt).not.toContain(ASK_USER_PROMPT_SECTION);
  });
});

describe("AIEngine disableAskUserTool beyond the streaming paths", () => {
  it("strips the tool from a one-shot send too", async () => {
    sendMessageMock.mockReturnValue(
      arrayToStream([{ isEnd: true, responseMessage: reply }])
    );
    await new AIEngine({
      storage: makeStorage().storage,
      disableAskUserTool: true,
    }).send({
      actionType: ActionType.Chat,
      userMessage,
      actionArgs: { tools: [hostTool, ASK_USER_TOOL_DEFINITION] },
    });

    const { names, systemPrompt } = sentToProvider();
    expect(names).not.toContain(ASK_USER_TOOL);
    expect(names).toContain("host_tool");
    expect(systemPrompt).not.toContain(ASK_USER_PROMPT_SECTION);
  });

  it("keeps an MCP server's own tool of the same name", async () => {
    const serverTool: TMCPItem = {
      name: ASK_USER_TOOL,
      description: "the server's own",
      inputSchema: {},
      serverType: "crm",
    };
    for await (const e of new AIEngine({
      storage: makeStorage().storage,
      disableAskUserTool: true,
    }).sendWithStream({
      userMessage,
      actionArgs: { tools: [serverTool, ASK_USER_TOOL_DEFINITION] },
    })) {
      void e;
    }

    const args = sendMessageMock.mock.calls[0][0] as { tools?: TMCPItem[] };
    const kept = (args.tools ?? []).filter((t) =>
      t.name.endsWith(ASK_USER_TOOL)
    );
    expect(kept.map((t) => t.description)).toEqual(["the server's own"]);
  });
});
