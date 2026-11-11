import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AbstractBaseProvider,
  registerProvider,
  unregisterProvider,
  type ProviderConstructor,
} from "../../../providers";
import type { SendMessageArgs } from "../../../../shared/send-message-args";
import type { ActionArgs } from "../../types";
import {
  buildCompactionMessage,
  compactHistory,
  compactionMetaOf,
  estimateNextRequestTokens,
  estimateTokens,
  lastReportedUsage,
  pickCompactable,
  splitAtCompaction,
} from "..";
import { systemPrompt as COMPACTION_SYSTEM_PROMPT } from "../prompt";

const user = (id: string, text = "q"): ThreadMessageLike => ({
  id,
  role: "user",
  content: [{ type: "text", text }],
});

const assistant = (
  id: string,
  text = "a",
  usage?: { promptTokens: number; completionTokens: number },
  createdAt?: unknown
): ThreadMessageLike =>
  ({
    id,
    role: "assistant",
    content: [{ type: "text", text }],
    ...(usage ? { metadata: { steps: [{ usage }] } } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
  }) as unknown as ThreadMessageLike;

const summary = (
  id: string,
  coversUntil: string,
  compactedAt = 1_000
): ThreadMessageLike => ({
  id,
  ...buildCompactionMessage("recap", {
    coversUntil,
    coveredCount: 2,
    estimatedTokens: 100,
    contextWindow: 200,
    compactedAt,
  }),
});

const ids = (msgs: ThreadMessageLike[]) => msgs.map((m) => m.id);

describe("review: splitAtCompaction", () => {
  it("keeps the round's user message stored before the summary that covers the earlier turns", () => {
    // Engine storage order: the round's user message u3 is stored, then the
    // summary (coversUntil = a2, before u3), then the reply a3.
    const thread = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      assistant("a2"),
      user("u3"),
      summary("s", "a2"),
      assistant("a3"),
    ];
    expect(ids(splitAtCompaction(thread))).toEqual(["s", "u3", "a3"]);
  });

  it("keeps the kept tail that sits before the summary in storage", () => {
    // keepRecent kept u2/a2; they precede the summary in storage.
    const thread = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      assistant("a2"),
      user("u3"),
      summary("s", "a1"),
      assistant("a3"),
    ];
    expect(ids(splitAtCompaction(thread))).toEqual([
      "s",
      "u2",
      "a2",
      "u3",
      "a3",
    ]);
  });

  it("drops the older summary when the newer one covers past it", () => {
    const thread = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      summary("s1", "a1"),
      assistant("a2"),
      user("u3"),
      summary("s2", "a2"),
      assistant("a3"),
    ];
    expect(ids(splitAtCompaction(thread))).toEqual(["s2", "u3", "a3"]);
  });

  it("drops an older summary that lies inside the newer summary's kept stretch", () => {
    // The newer summary covers only u1..a1; s1 sits after its coversUntil.
    const thread = [
      user("u1"),
      assistant("a1"),
      summary("s1", "u1"),
      user("u2"),
      summary("s2", "a1"),
      assistant("a2"),
    ];
    expect(ids(splitAtCompaction(thread))).toEqual(["s2", "u2", "a2"]);
  });

  it("keeps the round's question when coversUntil is deleted", () => {
    // The engine stores the summary after the user message of the round
    // that made it, so that message is the question a2 answers.
    const thread = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      summary("s", "gone"),
      assistant("a2"),
    ];
    expect(ids(splitAtCompaction(thread))).toEqual(["s", "u2", "a2"]);
  });

  it("treats an empty coversUntil (head without ids) as before-the-summary", () => {
    const thread = [user("u1"), assistant("a1"), summary("s", ""), user("u2")];
    expect(ids(splitAtCompaction(thread))).toEqual(["s", "u2"]);
  });

  it("handles a summary that is the very first message", () => {
    const thread = [summary("s", "gone"), user("u2"), assistant("a2")];
    expect(ids(splitAtCompaction(thread))).toEqual(["s", "u2", "a2"]);
  });

  it("handles a thread holding only a summary", () => {
    const thread = [summary("s", "gone")];
    expect(ids(splitAtCompaction(thread))).toEqual(["s"]);
  });

  it("returns an empty thread as is", () => {
    expect(splitAtCompaction([])).toEqual([]);
  });
});

describe("review: pickCompactable", () => {
  const six = () => [
    user("u1"),
    assistant("a1"),
    user("u2"),
    assistant("a2"),
    user("u3"),
    assistant("a3"),
  ];

  it("folds nothing when keepRecent exceeds the history", () => {
    const msgs = six();
    const r = pickCompactable(msgs, 50);
    expect(r.head).toEqual([]);
    expect(r.tail).toBe(msgs);
  });

  it("folds everything with keepRecent 0", () => {
    const r = pickCompactable(six(), 0);
    expect(ids(r.head)).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
    expect(r.tail).toEqual([]);
  });

  it("treats a negative or fractional keepRecent as floored and clamped", () => {
    expect(pickCompactable(six(), -3).tail).toEqual([]);
    // 2.9 → 2 → cut at index 4 (u3).
    expect(ids(pickCompactable(six(), 2.9).tail)).toEqual(["u3", "a3"]);
  });

  it("document-agent shape: one user message plus assistant-only rounds", () => {
    const msgs = [
      user("task"),
      assistant("r1"),
      assistant("r2"),
      assistant("r3"),
      assistant("r4"),
    ];
    const r = pickCompactable(msgs, 2);
    expect(ids(r.head)).toEqual(["task", "r1", "r2"]);
    expect(ids(r.tail)).toEqual(["r3", "r4"]);
  });

  it("document-agent shape after a first compaction (summary + assistant rounds)", () => {
    // The summary is user-role; the walk back must not stop on it and
    // answer an empty head forever.
    const msgs = [
      summary("s", "x"),
      assistant("r5"),
      assistant("r6"),
      assistant("r7"),
    ];
    const r = pickCompactable(msgs, 1);
    expect(ids(r.head)).toEqual(["s", "r5", "r6"]);
    expect(ids(r.tail)).toEqual(["r7"]);
  });

  it("does not walk back to a user turn that would keep more than the tail budget", () => {
    // One question, then a long agent loop: walking back to u2 would fold
    // only the summary and send the loop as before.
    const loop = (id: string) => assistant(id, "x".repeat(4_000));
    const msgs = [
      summary("s", "gone"),
      user("u2"),
      loop("a2"),
      loop("a3"),
      loop("a4"),
      loop("a5"),
      loop("a6"),
    ];
    const { head, tail } = pickCompactable(msgs, 4, 5_000);
    expect(ids(head)).toEqual(["s", "u2", "a2"]);
    expect(ids(tail)).toEqual(["a3", "a4", "a5", "a6"]);
  });

  it("moves the cut forward when even keepRecent messages are over the budget", () => {
    const msgs = [
      user("u1"),
      assistant("a1", "x".repeat(40_000)),
      user("u2"),
      assistant("a2", "x".repeat(40_000)),
    ];
    const { head, tail } = pickCompactable(msgs, 2, 5_000);
    expect(ids(head)).toEqual(["u1", "a1", "u2", "a2"]);
    expect(tail).toEqual([]);
  });

  it("never separates a tool call from its result", () => {
    const toolTurn: ThreadMessageLike = {
      id: "a2",
      role: "assistant",
      content: [
        { type: "text", text: "let me look" },
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "search",
          args: { q: "x" },
          argsText: '{"q":"x"}',
          result: { hits: 3 },
        },
        { type: "text", text: "found 3" },
      ],
    };
    const msgs = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      toolTurn,
      user("u3"),
    ];
    for (let keep = 0; keep <= msgs.length; keep++) {
      const { head, tail } = pickCompactable(msgs, keep);
      // The message is never split: it lands whole on exactly one side,
      // with its call and its result together.
      const all = [...head, ...tail];
      expect(all).toHaveLength(msgs.length);
      const placed = all.find((m) => m.id === "a2")!;
      expect(placed).toBe(toolTurn);
      // And the user turn that started the round stays with it whenever
      // the kept stretch holds it.
      if (tail.includes(toolTurn)) expect(tail).toContain(msgs[2]);
    }
  });
});

describe("review: estimateTokens", () => {
  it("counts a file whose content is inline by its length", () => {
    const withFile = {
      id: "u",
      role: "user",
      content: [
        { type: "file", mimeType: "text/plain", data: "x".repeat(40_000) },
      ],
    } as unknown as ThreadMessageLike;
    expect(estimateTokens([withFile])).toBe(10_000);
  });
});

describe("review: estimateNextRequestTokens", () => {
  const usage = { promptTokens: 900, completionTokens: 100 };

  it("keeps an older assistant message's usage when the newest has none", () => {
    const msgs = [
      user("u1"),
      assistant("a1", "a", usage),
      user("u2"),
      assistant("a2", "b".repeat(40)),
    ];
    expect(lastReportedUsage(msgs)?.index).toBe(1);
    expect(estimateNextRequestTokens(msgs)).toBe(
      lastReportedUsage(msgs)!.tokens + estimateTokens(msgs.slice(2))
    );
  });

  it("ignores the newest usage when it predates the summary (createdAt <= compactedAt)", () => {
    const s = summary("s", "x", 5_000);
    for (const createdAt of [
      new Date(5_000),
      5_000,
      new Date(5_000).toISOString(),
      new Date(4_000),
      4_000,
      new Date(4_000).toISOString(),
    ]) {
      const msgs = [s, user("u2"), assistant("a", "a", usage, createdAt)];
      expect(lastReportedUsage(msgs)).toBeUndefined();
      expect(estimateNextRequestTokens(msgs)).toBe(estimateTokens(msgs));
    }
  });

  it("trusts the newest usage made after the summary, for Date, number and ISO string", () => {
    const s = summary("s", "x", 5_000);
    for (const createdAt of [
      new Date(6_000),
      6_000,
      new Date(6_000).toISOString(),
    ]) {
      const msgs = [
        s,
        user("u2"),
        assistant("a", "a", usage, createdAt),
        user("u3", "z".repeat(40)),
      ];
      expect(lastReportedUsage(msgs)).toEqual({ index: 2, tokens: 1000 });
      expect(estimateNextRequestTokens(msgs)).toBe(1000 + 10);
    }
  });

  it("prefers the summary's stored createdAt over compactedAt", () => {
    const s = {
      ...summary("s", "x", 1),
      createdAt: new Date(9_000).toISOString(),
    } as unknown as ThreadMessageLike;
    const msgs = [s, user("u2"), assistant("a", "a", usage, 8_000)];
    expect(lastReportedUsage(msgs)).toBeUndefined();
  });

  it("does not trust usage when the assistant message has no createdAt", () => {
    const s = summary("s", "x", 5_000);
    const msgs = [s, user("u2"), assistant("a", "a", usage)];
    expect(lastReportedUsage(msgs)).toBeUndefined();
  });

  it("ignores an unparsable createdAt string", () => {
    const s = summary("s", "x", 5_000);
    const msgs = [s, user("u2"), assistant("a", "a", usage, "not a date")];
    expect(lastReportedUsage(msgs)).toBeUndefined();
  });

  it("trusts usage without any createdAt when there is no summary", () => {
    const msgs = [user("u1"), assistant("a", "a", usage)];
    expect(lastReportedUsage(msgs)).toEqual({ index: 1, tokens: 1000 });
  });
});

// ---------------------------------------------------------------------------
// compactHistory (the action)
// ---------------------------------------------------------------------------

const syncMock = vi.fn();

class StubProvider extends AbstractBaseProvider {
  // eslint-disable-next-line require-yield
  async *sendMessage(
    _args: SendMessageArgs
  ): ReturnType<AbstractBaseProvider["sendMessage"]> {
    void _args;
    throw new Error("compactHistory must not stream");
  }
  async sendMessageSync(
    args: Parameters<AbstractBaseProvider["sendMessageSync"]>[0]
  ): Promise<string> {
    return syncMock(args);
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

const STUB = "history-review-stub";

const baseArgs = (messages: ThreadMessageLike[]): ActionArgs => ({
  profile: {
    providerType: STUB,
    baseUrl: "https://stub",
    modelId: "m",
  },
  messages,
});

const bigThread = () => [
  user("u1", "my name is Ann"),
  assistant("a1", "hi Ann"),
  user("u2", "the number is 42"),
  assistant("a2", "noted"),
  user("u3", "q3"),
  assistant("a3", "a3", { promptTokens: 90, completionTokens: 5 }),
];

const params = { contextWindow: 100, threshold: 0.5, keepRecent: 2 };

describe("review: compactHistory", () => {
  beforeEach(() => {
    registerProvider(STUB, StubProvider as unknown as ProviderConstructor);
    syncMock.mockReset();
  });
  afterEach(() => unregisterProvider(STUB));

  it("returns null on an empty summary", async () => {
    syncMock.mockResolvedValueOnce("");
    expect(await compactHistory(baseArgs(bigThread()), params)).toBeNull();
  });

  it("returns null on a whitespace-only summary", async () => {
    syncMock.mockResolvedValueOnce("  \n\t ");
    expect(await compactHistory(baseArgs(bigThread()), params)).toBeNull();
  });

  it("propagates a provider error (compactThread is the one that swallows it)", async () => {
    syncMock.mockRejectedValueOnce(new Error("boom"));
    await expect(compactHistory(baseArgs(bigThread()), params)).rejects.toThrow(
      "boom"
    );
  });

  it("does not call the provider below the threshold", async () => {
    const r = await compactHistory(baseArgs([user("u1"), assistant("a1")]), {
      ...params,
      contextWindow: 1_000_000,
    });
    expect(r).toBeNull();
    expect(syncMock).not.toHaveBeenCalled();
  });

  it("sends a one-shot request with no tools and the compaction prompt", async () => {
    syncMock.mockResolvedValueOnce("recap text");
    const r = await compactHistory(
      {
        ...baseArgs(bigThread()),
        tools: [
          { name: "t" } as unknown as NonNullable<ActionArgs["tools"]>[0],
        ],
      },
      params
    );
    expect(r).not.toBeNull();
    const call = syncMock.mock.calls[0][0] as Record<string, unknown>;
    expect(call.tools).toBeUndefined();
    expect(call.systemPrompt).toBe(COMPACTION_SYSTEM_PROMPT);
    const sent = call.messages as ThreadMessageLike[];
    // head (u1..a2) + the closing summary request
    expect(sent).toHaveLength(5);
    expect(sent[sent.length - 1].role).toBe("user");
    expect(ids(r!.messages)).toEqual([undefined, "u3", "a3"]);
    expect(compactionMetaOf(r!.summary)).toMatchObject({
      coversUntil: "a2",
      coveredCount: 4,
      contextWindow: 100,
    });
  });

  it("counts the pending user message, so a large attachment triggers compaction", async () => {
    syncMock.mockResolvedValueOnce("recap");
    const small = [user("u1"), assistant("a1"), user("u2"), assistant("a2")];
    const pending = [user("u3", "x".repeat(400))];
    expect(await compactHistory(baseArgs(small), params)).toBeNull();
    const r = await compactHistory(baseArgs(small), { ...params, pending });
    expect(r).not.toBeNull();
    expect(r!.estimatedTokens).toBeGreaterThanOrEqual(100);
  });

  it("asks for the recap without reasoning and ignores the round's prompt override", async () => {
    syncMock.mockResolvedValueOnce("recap");
    await compactHistory(
      {
        ...baseArgs(bigThread()),
        isReasoning: true,
        reasoningLevel: "max",
        prompt: { mode: "replace", text: "be a pirate" },
      } as ActionArgs,
      params
    );
    const call = syncMock.mock.calls[0][0] as Record<string, unknown>;
    expect(call.withReasoning).toBeUndefined();
    expect(call.reasoningLevel).toBeUndefined();
    expect(call.systemPrompt).toBe(COMPACTION_SYSTEM_PROMPT);
  });

  it("cuts the folded stretch down to the summary model's window", async () => {
    syncMock.mockResolvedValueOnce("recap");
    const huge = [
      user("u1", "short question"),
      assistant("a1", "y".repeat(400_000)),
      user("u2"),
      assistant("a2", "a", { promptTokens: 200_000, completionTokens: 5 }),
    ];
    await compactHistory(baseArgs(huge), {
      contextWindow: 1_000_000,
      threshold: 0.1,
      keepRecent: 2,
      summaryContextWindow: 10_000,
    });
    const sent = syncMock.mock.calls[0][0].messages as ThreadMessageLike[];
    const chars = sent.reduce(
      (n, m) => n + (typeof m.content === "string" ? m.content.length : 0),
      0
    );
    // 70% of a 10k-token window, at four characters a token.
    expect(chars).toBeLessThanOrEqual(28_000);
    expect(sent[0].content).toBe("short question");
    expect(String(sent[1].content)).toMatch(/…\[truncated\]$/);
  });

  it("replaces images and files in the folded stretch with placeholders", async () => {
    syncMock.mockResolvedValueOnce("recap");
    const withAttachments: ThreadMessageLike = {
      id: "u1",
      role: "user",
      content: [
        { type: "text", text: "look" },
        { type: "image", image: "data:image/png;base64,AAAA" },
        {
          type: "file",
          data: "data:application/pdf;base64,BBBB",
          mimeType: "application/pdf",
        },
      ],
    };
    const thread = [withAttachments, ...bigThread().slice(1)];
    await compactHistory(baseArgs(thread), params);
    const sent = syncMock.mock.calls[0][0].messages as ThreadMessageLike[];
    const json = JSON.stringify(sent);
    expect(json).not.toContain("base64");
    expect(json).toContain("[image attachment]");
    expect(json).toContain("[file attachment]");
    for (const m of sent) {
      if (Array.isArray(m.content)) {
        for (const p of m.content as { type: string }[]) {
          expect(p.type).toBe("text");
        }
      }
    }
  });

  it("projects tool-call rounds in the head to text, never sending tool parts", async () => {
    syncMock.mockResolvedValueOnce("recap");
    const toolTurn: ThreadMessageLike = {
      id: "a1",
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "search",
          args: { q: "x" },
          argsText: '{"q":"x"}',
          result: "three hits",
        },
      ],
    };
    const thread = [user("u1"), toolTurn, ...bigThread().slice(2)];
    await compactHistory(baseArgs(thread), params);
    const sent = syncMock.mock.calls[0][0].messages as ThreadMessageLike[];
    expect(JSON.stringify(sent)).not.toContain('"tool-call"');
    expect(JSON.stringify(sent)).toContain("three hits");
  });
});
