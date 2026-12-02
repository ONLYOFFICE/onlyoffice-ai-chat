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
import {
  buildCompactionMessage,
  isCompactionMessage,
} from "../../../actions/compaction";
import { AIEngine } from "../engine";
import {
  DEFAULT_COMPACTION,
  resolveCompactionOptions,
  resolveContextWindow,
} from "../compaction";
import type { ChatEvent } from "../types";

const sendMessageMock = vi.fn();
const sendMessageSyncMock = vi.fn();

class StubProvider extends AbstractBaseProvider {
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

const STUB = "engine-compaction-stub";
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

function makeStorage(seed: ThreadMessageLike[]) {
  let messages: ThreadMessageLike[] = seed.map((m, i) => ({
    ...m,
    id: `m${i + 1}`,
  }));
  const storage = {
    profiles: { readById: vi.fn(async () => profile) },
    assignments: {
      readByType: vi.fn(async () => "p1"),
      readAll: vi.fn(async () => ({})),
    },
    threads: {
      create: vi.fn(),
      readById: vi.fn(async () => ({ threadId: "t1", profileId: "p1" })),
      readAll: vi.fn(async () => []),
      update: vi.fn(),
      touch: vi.fn(),
      delete: vi.fn(),
    },
    messages: {
      create: vi.fn(async (_t: string, m: ThreadMessageLike) => {
        const stored = { ...m, id: `m${messages.length + 1}` };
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

beforeEach(() => {
  registerProvider(STUB, StubProvider as unknown as ProviderConstructor);
  sendMessageMock.mockReset();
  sendMessageSyncMock.mockReset();
});

afterEach(() => {
  unregisterProvider(STUB);
});

/** Six turns; the last assistant reported 90 of the 100-token window. */
const longThread = () => [
  user("q1"),
  assistant("a1"),
  user("q2"),
  assistant("a2"),
  user("q3"),
  assistant("a3", { inputTokens: 80, outputTokens: 10 }),
];

describe("resolveCompactionOptions", () => {
  it("applies defaults and rejects out-of-range values", () => {
    expect(resolveCompactionOptions(undefined)).toEqual(DEFAULT_COMPACTION);
    expect(
      resolveCompactionOptions(() => ({
        enabled: true,
        threshold: 2,
        keepRecent: -1,
        defaultContextWindow: 0,
        profileId: "s",
      }))
    ).toEqual({ ...DEFAULT_COMPACTION, enabled: true, profileId: "s" });
  });

  it("resolves the window from the profile, the table, then the default", () => {
    const opts = { defaultContextWindow: 5 };
    expect(resolveContextWindow(profile, opts)).toBe(100);
    expect(
      resolveContextWindow(
        { ...profile, contextWindow: undefined, modelId: "gpt-4o" },
        opts
      )
    ).toBe(128_000);
    expect(
      resolveContextWindow(
        {
          ...profile,
          contextWindow: undefined,
          providerType: "external",
          basedOn: "anthropic",
          modelId: "claude-opus-5",
        },
        opts
      )
    ).toBe(200_000);
    expect(
      resolveContextWindow({ ...profile, contextWindow: undefined }, opts)
    ).toBe(5);
  });
});

describe("AIEngine compaction", () => {
  it("does nothing when switched off", async () => {
    const { storage, messages } = makeStorage(longThread());
    sendMessageMock.mockReturnValueOnce(reply("a4"));
    const engine = new AIEngine({ storage, compaction: { enabled: false } });
    const events = await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q4") })
    );
    expect(events.some((e) => e.type === "context-compacted")).toBe(false);
    expect(sendMessageSyncMock).not.toHaveBeenCalled();
    expect(messages.filter(isCompactionMessage)).toHaveLength(0);
  });

  it("summarises the older turns, stores the summary and sends it in their place", async () => {
    const { storage, messages } = makeStorage(longThread());
    sendMessageSyncMock.mockResolvedValueOnce("RECAP");
    sendMessageMock.mockReturnValueOnce(reply("a4"));
    const engine = new AIEngine({
      storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });

    const events = await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q4") })
    );

    const compacted = events.find((e) => e.type === "context-compacted");
    expect(compacted).toBeDefined();
    const idx = events.findIndex((e) => e.type === "context-compacted");
    expect(
      events.findIndex((e) => e.type === "user-message-stored")
    ).toBeLessThan(idx);
    expect(events.findIndex((e) => e.type === "message-end")).toBeGreaterThan(
      idx
    );

    // The summary request saw only the folded stretch, as text, plus the
    // closing instruction; the chat prompt override was not applied.
    const syncArgs = sendMessageSyncMock.mock.calls[0][0] as SendMessageArgs;
    expect(syncArgs.messages.map((m) => m.content)).toEqual([
      "q1",
      "a1",
      "q2",
      "a2",
      expect.anything(),
    ]);
    expect(syncArgs.systemPrompt).toContain("compacting");

    // Stored after the user message of the round, covering up to a2.
    const summary = messages.find(isCompactionMessage)!;
    expect(summary.id).toBe("m8");
    expect(messages[6].id).toBe("m7");
    expect(messages[6].role).toBe("user");
    expect(summary.metadata?.custom).toMatchObject({
      compaction: {
        coversUntil: "m4",
        coveredCount: 4,
        contextWindow: 100,
        // 90 for the history, 1 for the new question counted on top.
        estimatedTokens: 91,
      },
    });

    // The chat request: summary, the kept turns, the new question.
    // The round's own user message rides as the caller passed it (no id),
    // as on every round.
    const chatArgs = sendMessageMock.mock.calls[0][0] as SendMessageArgs;
    expect(chatArgs.messages.map((m) => m.id)).toEqual([
      "m8",
      "m5",
      "m6",
      undefined,
    ]);
    expect(chatArgs.messages[3].content).toEqual([
      { type: "text", text: "q4" },
    ]);
    expect(isCompactionMessage(chatArgs.messages[0])).toBe(true);
  });

  it("cuts the next round on the stored summary without summarising again", async () => {
    const { storage, messages } = makeStorage(longThread());
    sendMessageSyncMock.mockResolvedValueOnce("RECAP");
    sendMessageMock
      .mockReturnValueOnce(reply("a4"))
      .mockReturnValueOnce(reply("a5"));
    const engine = new AIEngine({
      storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });
    await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q4") })
    );
    const second = await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q5") })
    );

    expect(second.some((e) => e.type === "context-compacted")).toBe(false);
    expect(sendMessageSyncMock).toHaveBeenCalledTimes(1);
    const chatArgs = sendMessageMock.mock.calls[1][0] as SendMessageArgs;
    // m8 summary, m5..m7 kept, m9 the first reply, then the new question.
    expect(chatArgs.messages.map((m) => m.id)).toEqual([
      "m8",
      "m5",
      "m6",
      "m7",
      "m9",
      undefined,
    ]);
    expect(messages.filter(isCompactionMessage)).toHaveLength(1);
  });

  it("goes ahead on the full history when the summary request fails", async () => {
    const { storage, messages } = makeStorage(longThread());
    sendMessageSyncMock.mockRejectedValueOnce(new Error("boom"));
    sendMessageMock.mockReturnValueOnce(reply("a4"));
    const engine = new AIEngine({
      storage,
      compaction: { enabled: true, keepRecent: 2 },
    });
    const events = await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q4") })
    );
    expect(events.some((e) => e.type === "context-compacted")).toBe(false);
    expect(events.some((e) => e.type === "message-end")).toBe(true);
    expect(messages.filter(isCompactionMessage)).toHaveLength(0);
    const chatArgs = sendMessageMock.mock.calls[0][0] as SendMessageArgs;
    expect(chatArgs.messages).toHaveLength(7);
  });

  it("leaves a short thread alone", async () => {
    const { storage } = makeStorage([
      user("q1"),
      assistant("a1", { inputTokens: 10, outputTokens: 2 }),
    ]);
    sendMessageMock.mockReturnValueOnce(reply("a2"));
    const engine = new AIEngine({ storage, compaction: { enabled: true } });
    const events = await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q2") })
    );
    expect(events.some((e) => e.type === "context-compacted")).toBe(false);
    expect(sendMessageSyncMock).not.toHaveBeenCalled();
  });

  it("takes back a regenerate's summary when no new reply follows it", async () => {
    // The usage that triggers compaction sits before the re-rolled turn.
    const store = makeStorage([
      user("q1"),
      assistant("a1"),
      user("q2"),
      assistant("a2", { inputTokens: 80, outputTokens: 10 }),
      user("q3"),
      assistant("a3"),
    ]);
    sendMessageSyncMock.mockResolvedValueOnce("RECAP");
    // Stopped before its first token: the provider's empty shell.
    sendMessageMock.mockReturnValueOnce(
      (async function* () {
        yield {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [],
            status: { type: "incomplete", reason: "cancelled" },
          },
        };
      })()
    );
    const engine = new AIEngine({
      storage: store.storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });

    const events = await drain(
      engine.regenerateStream({ threadId: "t1", messageId: "m5" })
    );

    expect(events.some((e) => e.type === "context-compacted")).toBe(true);
    // The old reply ends the thread again, as before the round.
    expect(store.messages.filter(isCompactionMessage)).toHaveLength(0);
    expect(store.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4", "m5", "m6"]);
  });

  it("drops a summary that ends on the re-rolled question", async () => {
    // A large q2: the next round's tail budget moved the cut past it, so the
    // summary stored with q3 covers until q2 itself.
    const store = makeStorage([
      user("q1"),
      assistant("a1"),
      user("q2"),
      assistant("a2"),
      user("q3"),
      buildCompactionMessage("RECAP", {
        coversUntil: "m3",
        coveredCount: 3,
        estimatedTokens: 90,
        contextWindow: 100,
      }),
      assistant("a3"),
    ]);
    sendMessageMock.mockReturnValueOnce(reply("a2b"));
    const engine = new AIEngine({
      storage: store.storage,
      compaction: { enabled: false },
    });

    await drain(engine.regenerateStream({ threadId: "t1", messageId: "m3" }));

    const chatArgs = sendMessageMock.mock.calls[0][0] as SendMessageArgs;
    // The question is still the request's closing user turn.
    expect(chatArgs.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(store.messages.filter(isCompactionMessage)).toHaveLength(0);
  });

  it("applies the summary on regenerate", async () => {
    const { storage } = makeStorage(longThread());
    sendMessageSyncMock.mockResolvedValueOnce("RECAP");
    sendMessageMock
      .mockReturnValueOnce(reply("a4"))
      .mockReturnValueOnce(reply("a4b"));
    const engine = new AIEngine({
      storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });
    await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("q4") })
    );
    await drain(engine.regenerateStream({ threadId: "t1", messageId: "m7" }));
    const chatArgs = sendMessageMock.mock.calls[1][0] as SendMessageArgs;
    expect(chatArgs.messages.map((m) => m.id)).toEqual([
      "m8",
      "m5",
      "m6",
      "m7",
    ]);
  });
});
