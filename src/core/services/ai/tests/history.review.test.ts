import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AbstractBaseProvider,
  getContextWindow,
  registerProvider,
  unregisterProvider,
  type ProviderConstructor,
} from "../../../providers";
import type { Profile } from "../../../types";
import type { StorageAdapter } from "../../../storage";
import type { SendMessageArgs } from "../../../../shared/send-message-args";
import logger from "../../../../shared/logger";
import { isCompactionMessage } from "../../../actions/compaction";
import { systemPrompt as COMPACTION_SYSTEM_PROMPT } from "../../../actions/compaction/prompt";
import {
  DEFAULT_COMPACTION,
  compactThread,
  resolveCompactionOptions,
  resolveContextWindow,
} from "../compaction";
import { toOpenAIChatCompletionStream } from "../openai-format";
import type { ChatEvent } from "../types";

const syncMock = vi.fn();

class StubProvider extends AbstractBaseProvider {
  // eslint-disable-next-line require-yield
  async *sendMessage(
    _args: SendMessageArgs
  ): ReturnType<AbstractBaseProvider["sendMessage"]> {
    void _args;
    throw new Error("not used");
  }
  async sendMessageSync(
    args: Parameters<AbstractBaseProvider["sendMessageSync"]>[0]
  ): Promise<string> {
    return syncMock(args, this.creds);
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

class WindowedStub extends StubProvider {
  static getContextWindow(model: string): number | undefined {
    return model === "tiny" ? 4_096 : undefined;
  }
}

const STUB = "history-review-svc-stub";
const WINDOWED = "history-review-windowed";

const profile: Profile = {
  id: "p1",
  name: "P",
  providerType: STUB,
  baseUrl: "https://stub",
  modelId: "m",
  capabilities: 0xff,
  contextWindow: 100,
};

const user = (id: string, text = "q"): ThreadMessageLike => ({
  id,
  role: "user",
  content: [{ type: "text", text }],
});
const assistant = (
  id: string,
  usage?: { promptTokens: number; completionTokens: number }
): ThreadMessageLike => ({
  id,
  role: "assistant",
  content: [{ type: "text", text: "a" }],
  ...(usage ? { metadata: { steps: [{ usage }] } } : {}),
});

const thread = () => [
  user("u1"),
  assistant("a1"),
  user("u2"),
  assistant("a2"),
  user("u3"),
  assistant("a3", { promptTokens: 80, completionTokens: 10 }),
];

function makeStorage(profiles: Record<string, Profile> = {}) {
  const create = vi.fn(async (_t: string, m: ThreadMessageLike) => ({
    ...m,
    id: "stored-summary",
  }));
  const storage = {
    profiles: { readById: vi.fn(async (id: string) => profiles[id] ?? null) },
    messages: { create },
  } as unknown as StorageAdapter;
  return { storage, create };
}

beforeEach(() => {
  registerProvider(STUB, StubProvider as unknown as ProviderConstructor);
  registerProvider(WINDOWED, WindowedStub as unknown as ProviderConstructor);
  syncMock.mockReset();
});
afterEach(() => {
  unregisterProvider(STUB);
  unregisterProvider(WINDOWED);
  vi.restoreAllMocks();
});

describe("review: resolveCompactionOptions", () => {
  it.each([0, 1.5, -0.2, Number.NaN])(
    "falls back to the default threshold for %s",
    (threshold) => {
      expect(
        resolveCompactionOptions({ enabled: true, threshold }).threshold
      ).toBe(DEFAULT_COMPACTION.threshold);
    }
  );

  it("accepts a threshold of exactly 1", () => {
    expect(resolveCompactionOptions({ threshold: 1 }).threshold).toBe(1);
  });

  it("falls back on a negative keepRecent and floors a fractional one", () => {
    expect(resolveCompactionOptions({ keepRecent: -1 }).keepRecent).toBe(
      DEFAULT_COMPACTION.keepRecent
    );
    expect(resolveCompactionOptions({ keepRecent: 2.7 }).keepRecent).toBe(2);
    expect(resolveCompactionOptions({ keepRecent: 0 }).keepRecent).toBe(0);
  });

  it("falls back on a defaultContextWindow of 0", () => {
    expect(
      resolveCompactionOptions({ defaultContextWindow: 0 }).defaultContextWindow
    ).toBe(DEFAULT_COMPACTION.defaultContextWindow);
  });

  it("is on by default and only a literal false turns it off", () => {
    expect(resolveCompactionOptions(undefined).enabled).toBe(true);
    expect(resolveCompactionOptions({}).enabled).toBe(true);
    expect(resolveCompactionOptions({ enabled: false }).enabled).toBe(false);
    expect(
      resolveCompactionOptions({
        enabled: "no" as unknown as boolean,
      }).enabled
    ).toBe(true);
  });

  it("resolves a function lazily, on each call", () => {
    let calls = 0;
    const fn = () => {
      calls += 1;
      return { enabled: calls > 1, threshold: 0.3 };
    };
    expect(resolveCompactionOptions(fn).enabled).toBe(false);
    expect(resolveCompactionOptions(fn)).toEqual({
      ...DEFAULT_COMPACTION,
      enabled: true,
      threshold: 0.3,
    });
  });
});

describe("review: resolveContextWindow", () => {
  const opts = { defaultContextWindow: 7 };

  it("prefers the profile's own window over the table", () => {
    expect(
      resolveContextWindow(
        { ...profile, modelId: "gpt-4o", contextWindow: 50 },
        opts
      )
    ).toBe(50);
  });

  it("ignores a non-positive profile window", () => {
    expect(
      resolveContextWindow(
        { ...profile, modelId: "gpt-4o", contextWindow: 0 },
        opts
      )
    ).toBe(128_000);
  });

  it("looks an external profile up through basedOn", () => {
    expect(
      resolveContextWindow(
        {
          ...profile,
          contextWindow: undefined,
          providerType: "external",
          basedOn: WINDOWED as unknown as Profile["basedOn"],
          modelId: "tiny",
        },
        opts
      )
    ).toBe(4_096);
  });

  it("falls to the default for an unknown id", () => {
    expect(
      resolveContextWindow(
        { ...profile, contextWindow: undefined, modelId: "who-knows" },
        opts
      )
    ).toBe(7);
  });

  it("asks a custom provider's static getContextWindow", () => {
    expect(getContextWindow(WINDOWED, "tiny")).toBe(4_096);
    expect(
      resolveContextWindow(
        {
          ...profile,
          providerType: WINDOWED,
          contextWindow: undefined,
          modelId: "tiny",
        },
        opts
      )
    ).toBe(4_096);
    // The provider does not know it → the default, not the shared table.
    expect(
      resolveContextWindow(
        {
          ...profile,
          providerType: WINDOWED,
          contextWindow: undefined,
          modelId: "other",
        },
        opts
      )
    ).toBe(7);
  });
});

describe("review: compactThread", () => {
  const options = (o: Parameters<typeof resolveCompactionOptions>[0]) =>
    resolveCompactionOptions(o);

  it("logs and goes ahead on the full history when the provider throws, storing nothing", async () => {
    const { storage, create } = makeStorage();
    const err = vi.spyOn(logger, "error").mockImplementation(() => {});
    syncMock.mockRejectedValueOnce(new Error("boom"));
    const msgs = thread();
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: msgs,
      options: options({ enabled: true, keepRecent: 2 }),
    });
    expect(r.event).toBeUndefined();
    expect(r.messages).toBe(msgs);
    expect(create).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
  });

  it("goes ahead without storing on an empty summary", async () => {
    const { storage, create } = makeStorage();
    syncMock.mockResolvedValueOnce("   ");
    const msgs = thread();
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: msgs,
      options: options({ enabled: true, keepRecent: 2 }),
    });
    expect(r.event).toBeUndefined();
    expect(r.messages).toBe(msgs);
    expect(create).not.toHaveBeenCalled();
  });

  it("strips the host prompt override and tools from the summary request", async () => {
    const { storage } = makeStorage();
    syncMock.mockResolvedValueOnce("recap");
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: {
        profile,
        prompt: { mode: "replace", text: "HOST PROMPT" },
        tools: [{ name: "t" } as unknown as never],
      },
      messages: thread(),
      options: options({ enabled: true, keepRecent: 2 }),
    });
    expect(r.event?.type).toBe("context-compacted");
    const call = syncMock.mock.calls[0][0] as Record<string, unknown>;
    expect(call.systemPrompt).toBe(COMPACTION_SYSTEM_PROMPT);
    expect(call.tools).toBeUndefined();
    expect(JSON.stringify(call)).not.toContain("HOST PROMPT");
  });

  it("stores the summary and returns it first, with the stored id", async () => {
    const { storage, create } = makeStorage();
    syncMock.mockResolvedValueOnce("recap");
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: thread(),
      options: options({ enabled: true, keepRecent: 2 }),
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(isCompactionMessage(r.messages[0])).toBe(true);
    expect(r.messages.map((m) => m.id)).toEqual(["stored-summary", "u3", "a3"]);
    expect(r.event).toMatchObject({
      type: "context-compacted",
      threadId: "t",
      messageId: "stored-summary",
    });
  });

  it("falls back to the thread's profile with a warning when profileId is missing", async () => {
    const { storage } = makeStorage();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    syncMock.mockResolvedValueOnce("recap");
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: thread(),
      options: options({ enabled: true, keepRecent: 2, profileId: "nope" }),
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("nope"));
    expect(r.event?.type).toBe("context-compacted");
    expect(syncMock.mock.calls[0][0].model).toBe("m");
  });

  it("uses the summary profile's model when profileId resolves", async () => {
    const summaryProfile: Profile = {
      ...profile,
      id: "cheap",
      modelId: "cheap-model",
    };
    const { storage } = makeStorage({ cheap: summaryProfile });
    syncMock.mockResolvedValueOnce("recap");
    await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: thread(),
      options: options({ enabled: true, keepRecent: 2, profileId: "cheap" }),
    });
    expect(syncMock.mock.calls[0][0].model).toBe("cheap-model");
  });

  it("sends the summary over the summary profile's transport and fits it to its window", async () => {
    const summaryProfile: Profile = {
      ...profile,
      id: "ext",
      modelId: "cheap-model",
      contextWindow: 50,
    };
    const { storage } = makeStorage({ ext: summaryProfile });
    const threadFetch = vi.fn() as unknown as typeof fetch;
    const summaryFetch = vi.fn() as unknown as typeof fetch;
    const pickFetch = vi.fn((p: { modelId: string }) =>
      p.modelId === "cheap-model" ? summaryFetch : threadFetch
    );
    syncMock.mockResolvedValueOnce("recap");
    await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile, fetch: threadFetch },
      messages: [user("u1", "z".repeat(2_000)), ...thread().slice(1)],
      pickFetch,
      options: options({ enabled: true, keepRecent: 2, profileId: "ext" }),
    });
    expect(pickFetch).toHaveBeenCalledWith(summaryProfile);
    const [args, creds] = syncMock.mock.calls[0];
    expect((creds as { fetch?: unknown }).fetch).toBe(summaryFetch);
    // 70% of the summary model's 50-token window, at four characters a token.
    const chars = (args.messages as ThreadMessageLike[]).reduce(
      (n, m) => n + (typeof m.content === "string" ? m.content.length : 0),
      0
    );
    expect(chars).toBeLessThanOrEqual(140);
  });

  it("measures against the chat profile's window, not the summary profile's", async () => {
    // Chat model: 100-token window, last round used 90 → must compact.
    // Summary model: a 1M window. The request goes to the chat model, so
    // the threshold must be measured against its window.
    const summaryProfile: Profile = {
      ...profile,
      id: "big",
      modelId: "big-model",
      contextWindow: 1_000_000,
    };
    const { storage } = makeStorage({ big: summaryProfile });
    syncMock.mockResolvedValueOnce("recap");
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: thread(),
      options: options({ enabled: true, keepRecent: 2, profileId: "big" }),
    });
    expect(r.event?.type).toBe("context-compacted");
    expect(syncMock).toHaveBeenCalledTimes(1);
  });

  it("does nothing while disabled, even past the threshold", async () => {
    const { storage, create } = makeStorage();
    const r = await compactThread({
      storage,
      threadId: "t",
      actionArgs: { profile },
      messages: thread(),
      options: options({ enabled: false }),
    });
    expect(r.event).toBeUndefined();
    expect(syncMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("review: toOpenAIChatCompletionStream", () => {
  async function collect(events: ChatEvent[]) {
    async function* gen() {
      for (const e of events) yield e;
    }
    const out = [];
    for await (const c of toOpenAIChatCompletionStream(gen(), {
      model: "gpt-test",
    })) {
      out.push(c);
    }
    return out;
  }

  it("skips context-compacted before message-start and takes the id from the assistant message", async () => {
    const chunks = await collect([
      {
        type: "user-message-stored",
        message: { role: "user", content: "q" },
        messageId: "u1",
      },
      {
        type: "context-compacted",
        threadId: "t",
        message: {
          role: "user",
          content: [{ type: "text", text: "SECRET RECAP" }],
        },
        messageId: "s1",
      },
      {
        type: "message-start",
        messageId: "a1",
        message: { role: "assistant", content: [{ type: "text", text: "He" }] },
      },
      {
        type: "message-end",
        messageId: "a1",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Hello" }],
        },
      },
    ] as ChatEvent[]);
    expect(chunks.length).toBeGreaterThan(0);
    for (const c of chunks)
      expect((c as { id?: string }).id).toBe("chatcmpl-a1");
    expect(JSON.stringify(chunks)).not.toContain("SECRET RECAP");
    const text = chunks
      .map(
        (c) =>
          (c as { choices: { delta: { content?: string } }[] }).choices[0].delta
            .content ?? ""
      )
      .join("");
    expect(text).toBe("Hello");
  });
});
