import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { Profile } from "../../../types";
import { AbstractBaseProvider } from "../../../providers";
import {
  registerProvider,
  unregisterProvider,
  type ProviderConstructor,
} from "../../../providers";
import type { MessagesCursor, StorageAdapter } from "../../../storage";
import type { SendMessageArgs } from "../../../../shared/send-message-args";
import {
  buildCompactionMessage,
  isCompactionMessage,
} from "../../../actions/compaction";
import { AIEngine } from "../engine";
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

const STUB = "engine-review-stub";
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
  usage?: { promptTokens: number; completionTokens: number }
): ThreadMessageLike => ({
  role: "assistant",
  content: [{ type: "text", text }],
  ...(usage ? { metadata: { steps: [{ usage }] } } : {}),
});

/**
 * In-memory storage. With `paged`, `readByThread(count, cursor)` honours
 * the keyset contract (strictly after `cursor.id`, at most `count`), so
 * `drainPages` really walks several pages.
 */
function makeStorage(seed: ThreadMessageLike[], paged = false) {
  let messages: ThreadMessageLike[] = seed.map((m, i) => ({
    ...m,
    id: m.id ?? `m${i + 1}`,
  }));
  let next = messages.length;
  const pageCalls: number[] = [];
  const readByThread = vi.fn(
    async (
      _t: string,
      count?: number,
      cursor?: MessagesCursor,
      direction?: "asc" | "desc"
    ) => {
      if (!paged || count === undefined) return [...messages];
      const ordered = direction === "desc" ? [...messages].reverse() : messages;
      const start = cursor
        ? ordered.findIndex((m) => m.id === cursor.id) + 1
        : 0;
      pageCalls.push(start);
      return ordered.slice(start, start + count);
    }
  );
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
        next += 1;
        const stored = { ...m, id: `m${next}` };
        messages.push(stored);
        return stored;
      }),
      readById: vi.fn(
        async (id: string) => messages.find((m) => m.id === id) ?? null
      ),
      readByThread,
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
      upsertAllowAlways: vi.fn(),
    },
    attachments: {
      readManyByIds: vi.fn(async () => []),
      linkToMessage: vi.fn(),
      updateManyByIds: vi.fn(),
    },
  } as unknown as StorageAdapter;
  return {
    storage,
    pageCalls,
    get messages() {
      return messages;
    },
  };
}

async function* reply(text: string) {
  yield assistant(text.slice(0, 1));
  yield { isEnd: true, responseMessage: assistant(text) };
}

async function drain(stream: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const idsOf = (call: number) =>
  (sendMessageMock.mock.calls[call][0] as SendMessageArgs).messages.map(
    (m) => m.id
  );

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
  assistant("a3", { promptTokens: 80, completionTokens: 10 }),
];

/**
 * The thread after one compacted round: m7 = q4, m8 = summary covering
 * m1..m4, m9 = a4.
 */
const compactedThread = () => [
  ...longThread(),
  user("q4"),
  {
    ...buildCompactionMessage("RECAP", {
      coversUntil: "m4",
      coveredCount: 4,
      estimatedTokens: 90,
      contextWindow: 100,
      compactedAt: 1,
    }),
  },
  assistant("a4"),
];

describe("engine review: sendWithStream", () => {
  it("yields context-compacted after user-message-stored and before message-start", async () => {
    const { storage } = makeStorage(longThread());
    sendMessageSyncMock.mockResolvedValueOnce("RECAP");
    sendMessageMock.mockReturnValueOnce(reply("a4"));
    const engine = new AIEngine({
      storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });
    const types = (
      await drain(
        engine.sendWithStream({ threadId: "t1", userMessage: user("q4") })
      )
    ).map((e) => e.type);
    const stored = types.indexOf("user-message-stored");
    const compacted = types.indexOf("context-compacted");
    const start = types.indexOf("message-start");
    expect(stored).toBeGreaterThanOrEqual(0);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(stored).toBeLessThan(compacted);
    expect(compacted).toBeLessThan(start);
    // The summary request ran before the chat request.
    expect(sendMessageSyncMock.mock.invocationCallOrder[0]).toBeLessThan(
      sendMessageMock.mock.invocationCallOrder[0]
    );
  });

  it("reads history through pages and cuts at a summary on the second page", async () => {
    // 110 filler messages push the compacted stretch past the first page
    // (PAGE_SIZE = 100).
    const filler: ThreadMessageLike[] = [];
    for (let i = 0; i < 55; i++) filler.push(user(`f${i}`), assistant(`g${i}`));
    const seed = [
      ...filler,
      user("q"),
      buildCompactionMessage("RECAP", {
        coversUntil: "m110",
        coveredCount: 110,
        estimatedTokens: 9,
        contextWindow: 100,
        compactedAt: 1,
      }),
      assistant("a"),
    ];
    const store = makeStorage(seed, true);
    sendMessageMock.mockReturnValueOnce(reply("b"));
    const engine = new AIEngine({
      storage: store.storage,
      pagination: true,
      compaction: { enabled: true, keepRecent: 2 },
    });
    await drain(
      engine.sendWithStream({ threadId: "t1", userMessage: user("next") })
    );
    expect(store.pageCalls.length).toBeGreaterThanOrEqual(2);
    expect(idsOf(0)).toEqual(["m112", "m111", "m113", undefined]);
    expect(sendMessageSyncMock).not.toHaveBeenCalled();
  });
});

describe("engine review: regenerateStream", () => {
  it("keeps a summary that covers only turns before the re-rolled last user message", async () => {
    const store = makeStorage(compactedThread());
    sendMessageMock.mockReturnValueOnce(reply("a4b"));
    const engine = new AIEngine({
      storage: store.storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });
    await drain(engine.regenerateStream({ threadId: "t1" }));
    expect(store.messages.find(isCompactionMessage)?.id).toBe("m8");
    expect(store.storage.messages.delete).toHaveBeenCalledWith("m9");
    expect(store.storage.messages.delete).not.toHaveBeenCalledWith("m8");
    expect(idsOf(0)).toEqual(["m8", "m5", "m6", "m7"]);
  });

  it("keeps the summary on a rewind to a user turn after its covered stretch", async () => {
    const store = makeStorage(compactedThread());
    sendMessageMock.mockReturnValueOnce(reply("a3b"));
    const engine = new AIEngine({ storage: store.storage });
    await drain(engine.regenerateStream({ threadId: "t1", messageId: "m5" }));
    expect(store.messages.map((m) => m.id)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
      "m5",
      "m8",
      expect.any(String),
    ]);
    expect(idsOf(0)).toEqual(["m8", "m5"]);
  });

  it("deletes a summary that covers the re-rolled turn (rewind past it)", async () => {
    const store = makeStorage(compactedThread());
    sendMessageMock.mockReturnValueOnce(reply("a2b"));
    const engine = new AIEngine({ storage: store.storage });
    await drain(engine.regenerateStream({ threadId: "t1", messageId: "m3" }));
    expect(store.storage.messages.delete).toHaveBeenCalledWith("m8");
    expect(store.messages.some(isCompactionMessage)).toBe(false);
    expect(idsOf(0)).toEqual(["m1", "m2", "m3"]);
  });

  it("with two summaries, a rewind keeps the older and drops the newer one", async () => {
    // m10 q5, m11 summary #2 covering through m9 (a4), m12 a5.
    const seed = [
      ...compactedThread(),
      user("q5"),
      buildCompactionMessage("RECAP2", {
        coversUntil: "m9",
        coveredCount: 6,
        estimatedTokens: 90,
        contextWindow: 100,
        compactedAt: 2,
      }),
      assistant("a5"),
    ];
    const store = makeStorage(seed);
    sendMessageMock.mockReturnValueOnce(reply("a4b"));
    const engine = new AIEngine({ storage: store.storage });
    await drain(engine.regenerateStream({ threadId: "t1", messageId: "m7" }));
    expect(store.messages.filter(isCompactionMessage).map((m) => m.id)).toEqual(
      ["m8"]
    );
    expect(idsOf(0)).toEqual(["m8", "m5", "m6", "m7"]);
  });

  it("never folds the re-rolled user message into a new summary (keepRecent: 0)", async () => {
    const store = makeStorage([...longThread(), user("q4"), assistant("a4")]);
    sendMessageSyncMock.mockResolvedValueOnce("RECAP");
    sendMessageMock.mockReturnValueOnce(reply("a4b"));
    const engine = new AIEngine({
      storage: store.storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 0 },
    });
    const events = await drain(engine.regenerateStream({ threadId: "t1" }));
    expect(events.some((e) => e.type === "context-compacted")).toBe(true);

    // The question being re-rolled is not part of the summarised stretch…
    const syncArgs = sendMessageSyncMock.mock.calls[0][0] as SendMessageArgs;
    const folded = syncArgs.messages.slice(0, -1).map((m) => m.content);
    expect(folded).not.toContain("q4");
    const summary = store.messages.find(isCompactionMessage)!;
    expect(summary.metadata?.custom).toMatchObject({
      compaction: { coversUntil: "m6" },
    });
    // …and it still closes the chat request, verbatim.
    const chatArgs = sendMessageMock.mock.calls[0][0] as SendMessageArgs;
    expect(chatArgs.messages.map((m) => m.id)).toEqual([summary.id, "m7"]);
  });

  it("does not compact again on regenerate right after a compacted round", async () => {
    const store = makeStorage(compactedThread());
    sendMessageMock.mockReturnValueOnce(reply("a4b"));
    const engine = new AIEngine({
      storage: store.storage,
      compaction: { enabled: true, threshold: 0.8, keepRecent: 2 },
    });
    const events = await drain(engine.regenerateStream({ threadId: "t1" }));
    expect(events.some((e) => e.type === "context-compacted")).toBe(false);
    expect(sendMessageSyncMock).not.toHaveBeenCalled();
  });
});

describe("engine review: tool-call resume", () => {
  const toolCall = (): ThreadMessageLike =>
    ({
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "search",
          args: { q: 1 },
        },
      ],
    }) as ThreadMessageLike;

  const resumeThread = () => {
    const seed = compactedThread();
    seed[8] = toolCall(); // m9 is the pending tool call instead of a4.
    return seed;
  };

  for (const pagination of [false, true]) {
    it(`approveToolCall sends the summary and the uncovered tail (pagination: ${pagination})`, async () => {
      const store = makeStorage(resumeThread(), pagination);
      sendMessageMock.mockReturnValueOnce(reply("done"));
      const engine = new AIEngine({ storage: store.storage, pagination });
      await drain(
        engine.approveToolCall({
          threadId: "t1",
          messageId: "m9",
          idx: 0,
          message: toolCall(),
          result: "ok",
        })
      );
      expect(idsOf(0)).toEqual(["m8", "m5", "m6", "m7", "m9"]);
      const last = (sendMessageMock.mock.calls[0][0] as SendMessageArgs)
        .messages[4];
      expect(
        (last.content as unknown as { result?: unknown }[])[0].result
      ).toBe("ok");
      if (pagination) expect(store.pageCalls.length).toBeGreaterThan(0);
    });
  }
});
