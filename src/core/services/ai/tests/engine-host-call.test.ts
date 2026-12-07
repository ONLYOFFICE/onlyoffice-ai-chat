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
import type { SendMessageArgs } from "../../../../shared/send-message-args";
import type { ProviderCredentials } from "../../../../shared/provider-credentials";
import {
  HOST_CALL_TOOL_NAME,
  readHostCall,
} from "../../../../shared/host-call";
import type { TMCPItem } from "../../../../shared/mcp-item";
import { AIEngine } from "../engine";
import {
  MAX_HOST_CALL_RESULT_CHARS,
  toRequestHistory,
} from "../request-history";
import type { ChatEvent } from "../types";

const sendMessageMock = vi.fn();
const sendMessageSyncMock = vi.fn();
const credsMock = vi.fn();

class StubProvider extends AbstractBaseProvider {
  constructor(creds: ProviderCredentials) {
    super(creds);
    credsMock(creds);
  }
  async *sendMessage(
    args: SendMessageArgs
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

const STUB = "engine-host-call-stub";
const profile: Profile = {
  id: "p1",
  name: "P",
  providerType: STUB,
  baseUrl: "https://stub",
  modelId: "m",
  capabilities: 0xff,
  contextWindow: 100,
};

const user = (text: string): ThreadMessageLike => ({
  role: "user",
  content: [{ type: "text", text }],
});
const assistant = (
  text: string,
  usage?: { inputTokens: number; outputTokens: number }
): ThreadMessageLike => ({
  role: "assistant",
  content: [{ type: "text", text }],
  ...(usage ? { metadata: { steps: [{ usage }] } } : {}),
});

const tool: TMCPItem = {
  name: "read_file",
  description: "Read",
  inputSchema: { type: "object", properties: {} },
} as unknown as TMCPItem;

function makeStorage(seed: ThreadMessageLike[] = []) {
  let messages: ThreadMessageLike[] = seed.map((m, i) => ({
    ...m,
    id: `m${i + 1}`,
  }));
  let counter = messages.length;
  const storage = {
    profiles: { readById: vi.fn(async () => profile) },
    assignments: {
      readByType: vi.fn(async () => "p1"),
      readAll: vi.fn(async () => ({})),
    },
    threads: {
      create: vi.fn(async (title: string, profileId?: string) => ({
        threadId: "t1",
        title,
        profileId,
        lastEditDate: 1000,
      })),
      readById: vi.fn(async () => ({ threadId: "t1", profileId: "p1" })),
      readAll: vi.fn(async () => []),
      update: vi.fn(),
      touch: vi.fn(),
      delete: vi.fn(),
    },
    messages: {
      create: vi.fn(async (_t: string, m: ThreadMessageLike) => {
        counter += 1;
        const stored = { ...m, id: `m${counter}` };
        messages.push(stored);
        return stored;
      }),
      readById: vi.fn(
        async (id: string) => messages.find((m) => m.id === id) ?? null
      ),
      readByThread: vi.fn(async () => [...messages]),
      update: vi.fn(async (id: string, msg: ThreadMessageLike) => {
        messages = messages.map((m) => (m.id === id ? { ...msg, id } : m));
      }),
      delete: vi.fn(async (id: string) => {
        messages = messages.filter((m) => m.id !== id);
      }),
      deleteByThread: vi.fn(),
    },
    webSearch: { read: vi.fn(async () => null) },
    toolPrefs: {
      readAllowAlways: vi.fn(async () => []),
      readDisabled: vi.fn(async () => ({})),
    },
    attachments: {
      readManyByIds: vi.fn(async () => []),
      linkToMessage: vi.fn(),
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

async function* reply(text: string) {
  yield { isEnd: true, responseMessage: assistant(text) };
}

async function drain(stream: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const lastRequest = (): SendMessageArgs =>
  sendMessageMock.mock.calls.at(-1)?.[0] as SendMessageArgs;
const lastCreds = (): ProviderCredentials =>
  credsMock.mock.calls.at(-1)?.[0] as ProviderCredentials;

const hasHostCallPart = (messages: ThreadMessageLike[]): boolean =>
  messages.some(
    (m) =>
      Array.isArray(m.content) &&
      m.content.some(
        (p) => p.type === "tool-call" && p.toolName === HOST_CALL_TOOL_NAME
      )
  );

beforeEach(() => {
  registerProvider(STUB, StubProvider as unknown as ProviderConstructor);
  sendMessageMock.mockReset();
  sendMessageSyncMock.mockReset();
  sendMessageSyncMock.mockResolvedValue("Title");
  credsMock.mockReset();
});

afterEach(() => {
  unregisterProvider(STUB);
});

/** The last assistant reported 90 of the 100-token window: due for compaction. */
const longThread = () => [
  user("q1"),
  assistant("a1"),
  user("q2"),
  assistant("a2", { inputTokens: 80, outputTokens: 10 }),
];

const seed = { title: "Translate PDF", args: { file: "a.pdf", to: "de" } };

/** Open a new thread with a host call and return the paused event. */
async function seedThread(engine: AIEngine) {
  const events = await drain(
    engine.sendWithStream({
      userMessage: user("translate it"),
      seedCall: seed,
      bare: true,
    })
  );
  const pending = events.find((e) => e.type === "tool-call-pending");
  if (pending?.type !== "tool-call-pending") throw new Error("no pending");
  return { events, pending };
}

describe("AIEngine bare round", () => {
  it("sends the user message alone: no tools, no session, no history", async () => {
    const { storage, messages } = makeStorage(longThread());
    sendMessageMock.mockReturnValueOnce(reply("Which language?"));
    const engine = new AIEngine({ storage });

    const events = await drain(
      engine.sendWithStream({
        threadId: "t1",
        userMessage: user("translate it"),
        bare: true,
        actionArgs: {
          prompt: { mode: "replace", text: "ASK", context: "ROOM" },
          tools: [tool],
          toolInstructions: { srv: "notes" },
        },
      })
    );

    const request = lastRequest();
    expect(request.systemPrompt).toBe("ASK");
    expect(request.tools).toBeUndefined();
    expect(request.messages).toEqual([user("translate it")]);
    expect(lastCreds().sessionId).toBeUndefined();
    // Neither read for the request nor compacted.
    expect(storage.messages.readByThread).not.toHaveBeenCalled();
    expect(sendMessageSyncMock).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === "context-compacted")).toBe(false);
    // Stored as any other round.
    expect(events.map((e) => e.type)).toEqual([
      "user-message-stored",
      "message-end",
    ]);
    expect(messages.at(-1)?.content).toEqual([
      { type: "text", text: "Which language?" },
    ]);
  });

  it("names attachments instead of reading them", async () => {
    const { storage } = makeStorage();
    sendMessageMock.mockReturnValueOnce(reply("ok"));
    const engine = new AIEngine({ storage });

    await drain(
      engine.sendWithStream({
        threadId: "t1",
        userMessage: {
          role: "user",
          content: [
            { type: "text", text: "translate" },
            {
              type: "file",
              data: "QUJD",
              mimeType: "application/pdf",
              filename: "a.pdf",
            },
          ],
        } as ThreadMessageLike,
        bare: true,
      })
    );

    const [message] = lastRequest().messages;
    expect(message.content).toHaveLength(1);
    expect(JSON.stringify(message.content)).not.toContain("QUJD");
    expect(JSON.stringify(message.content)).toContain("[attached file:");
  });

  it("does not let the usage of a bare reply stand for the thread's size", async () => {
    const { storage, messages } = makeStorage(longThread());
    // The bare request was a small one: 5 tokens of a 100-token window.
    sendMessageMock.mockReturnValueOnce(
      (async function* () {
        yield {
          isEnd: true,
          responseMessage: assistant("Which language?", {
            inputTokens: 4,
            outputTokens: 1,
          }),
        };
      })()
    );
    const engine = new AIEngine({ storage });
    await drain(
      engine.sendWithStream({
        threadId: "t1",
        userMessage: user("translate it"),
        bare: true,
        actionArgs: { prompt: { mode: "replace", text: "ASK" } },
      })
    );
    expect(messages.at(-1)?.metadata?.custom).toMatchObject({
      bareRound: true,
    });

    // The agent's next round still measures the thread at 90 of 100.
    sendMessageSyncMock.mockResolvedValue("Summary");
    sendMessageMock.mockReturnValueOnce(reply("German it is"));
    const events = await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("German") })
    );

    expect(events.some((e) => e.type === "context-compacted")).toBe(true);
  });

  it("keeps the session on an ordinary round", async () => {
    const { storage } = makeStorage();
    sendMessageMock.mockReturnValueOnce(reply("a"));
    const engine = new AIEngine({ storage });

    await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q") })
    );

    expect(lastCreds().sessionId).toBe("t1");
  });
});

describe("AIEngine seedCall", () => {
  it("stores the call and pauses on it without asking the provider", async () => {
    const { storage, messages } = makeStorage();
    const engine = new AIEngine({ storage });

    const { events, pending } = await seedThread(engine);

    expect(sendMessageMock).not.toHaveBeenCalled();
    const types = events.map((e) => e.type);
    expect(types.slice(0, 4)).toEqual([
      "thread-title",
      "user-message-stored",
      "message-start",
      "tool-call-pending",
    ]);
    expect(pending).toMatchObject({
      idx: 0,
      threadId: "t1",
      autoAllow: true,
      hostCall: true,
    });
    // The title of a new thread still arrives on the paused round.
    expect(events.at(-1)).toMatchObject({
      type: "thread-title",
      title: "Title",
    });

    const stored = messages.at(-1)!;
    expect(stored.id).toBe(pending.messageId);
    expect(readHostCall(stored)).toEqual({ title: "Translate PDF" });
    expect(stored.content).toEqual([
      expect.objectContaining({
        type: "tool-call",
        toolName: HOST_CALL_TOOL_NAME,
        args: seed.args,
        argsText: JSON.stringify(seed.args),
      }),
    ]);
  });

  it("resumes with a bare round that writes into the same message", async () => {
    const made = makeStorage();
    const engine = new AIEngine({ storage: made.storage });
    const { pending } = await seedThread(engine);
    sendMessageMock.mockReturnValueOnce(reply("Done: a.de.pdf"));

    const events = await drain(
      engine.approveToolCall({
        threadId: "t1",
        messageId: pending.messageId,
        idx: 0,
        result: { path: "a.de.pdf" },
        bare: true,
        actionArgs: {
          prompt: { mode: "replace", text: "SUM" },
          tools: [tool],
        },
      })
    );

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const request = lastRequest();
    expect(request.systemPrompt).toBe("SUM");
    expect(request.tools).toBeUndefined();
    expect(request.messages).toEqual([
      expect.objectContaining({
        role: "user",
        content: [{ type: "text", text: "translate it" }],
      }),
    ]);
    expect(lastCreds().sessionId).toBeUndefined();

    expect(events.map((e) => e.type)).toEqual(["message-end"]);
    expect(made.messages).toHaveLength(2);
    const stored = made.messages.at(-1)!;
    expect(stored.id).toBe(pending.messageId);
    expect(readHostCall(stored)).toEqual({ title: "Translate PDF" });
    expect(stored.content).toEqual([
      expect.objectContaining({
        type: "tool-call",
        toolName: HOST_CALL_TOOL_NAME,
        result: JSON.stringify({ path: "a.de.pdf" }),
      }),
      { type: "text", text: "Done: a.de.pdf" },
    ]);
  });

  /** A thread whose first turn was answered by a host call. */
  async function scenarioThread() {
    const made = makeStorage();
    const engine = new AIEngine({ storage: made.storage });
    const { pending } = await seedThread(engine);
    sendMessageMock.mockReturnValueOnce(reply("Done"));
    await drain(
      engine.approveToolCall({
        threadId: "t1",
        messageId: pending.messageId,
        idx: 0,
        result: "a.de.pdf",
        bare: true,
        actionArgs: { prompt: { mode: "replace", text: "SUM" } },
      })
    );
    return { made, engine };
  }

  it("hands the agent the call as text, never as a tool call", async () => {
    const { engine } = await scenarioThread();
    sendMessageMock.mockReturnValueOnce(reply("Sure"));

    await drain(
      engine.sendWithStream({
        threadId: "t1",
        userMessage: user("now summarize it"),
        actionArgs: { tools: [tool] },
      })
    );

    const request = lastRequest();
    expect(hasHostCallPart(request.messages)).toBe(false);
    expect(request.messages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(request.messages[1].content).toEqual([
      {
        type: "text",
        text: `[Tool "Translate PDF" ran. Arguments: ${JSON.stringify(seed.args)}. Result: a.de.pdf]`,
      },
      { type: "text", text: "Done" },
    ]);
    expect(lastCreds().sessionId).toBe("t1");
  });

  it("regenerates a scenario reply with the ordinary agent", async () => {
    const { made, engine } = await scenarioThread();
    sendMessageMock.mockReturnValueOnce(reply("Agent answer"));

    await drain(
      engine.regenerateStream({
        threadId: "t1",
        actionArgs: { tools: [tool] },
      })
    );

    const request = lastRequest();
    expect(hasHostCallPart(request.messages)).toBe(false);
    expect(request.messages).toEqual([
      expect.objectContaining({
        role: "user",
        content: [{ type: "text", text: "translate it" }],
      }),
    ]);
    expect(request.tools?.map((t) => t.name)).toContain("read_file");
    expect(made.messages.at(-1)?.content).toEqual([
      { type: "text", text: "Agent answer" },
    ]);
  });
});

describe("toRequestHistory", () => {
  it("returns messages without a host call untouched", () => {
    const stored = [user("q"), assistant("a")];
    const history = toRequestHistory(stored);
    expect(history).toEqual(stored);
    expect(history[0]).toBe(stored[0]);
    expect(history[1]).toBe(stored[1]);
  });

  it("drops a host call that never got a result and clips a long one", () => {
    const call = (result?: string): ThreadMessageLike => ({
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: HOST_CALL_TOOL_NAME,
          args: {},
          ...(result === undefined ? {} : { result }),
        },
      ],
      metadata: { custom: { hostCall: { title: "T" } } },
    });

    expect(toRequestHistory([user("q"), call()])).toEqual([user("q")]);

    // A tool that merely shares the name stays a tool call.
    const { metadata, ...namesake } = call("ok");
    void metadata;
    expect(toRequestHistory([user("q"), namesake])[1]).toBe(namesake);

    const [, clipped] = toRequestHistory([
      user("q"),
      call("x".repeat(MAX_HOST_CALL_RESULT_CHARS + 500)),
    ]);
    const text = (clipped.content as unknown as { text: string }[])[0].text;
    expect(text).toContain("[truncated]");
    expect(text.length).toBeLessThan(MAX_HOST_CALL_RESULT_CHARS + 200);
  });
});
