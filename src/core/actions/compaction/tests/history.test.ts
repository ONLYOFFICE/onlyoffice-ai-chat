import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import {
  COMPACTION_PREAMBLE,
  buildCompactionMessage,
  compactionMetaOf,
  compactionSummaryOf,
  estimateNextRequestTokens,
  estimateTokens,
  isCompactionMessage,
  lastReportedUsage,
  pickCompactable,
  shouldCompact,
  splitAtCompaction,
} from "../history";

const user = (id: string, text = "q"): ThreadMessageLike => ({
  id,
  role: "user",
  content: [{ type: "text", text }],
});

const assistant = (
  id: string,
  text = "a",
  usage?: { promptTokens: number; completionTokens: number }
): ThreadMessageLike => ({
  id,
  role: "assistant",
  content: [{ type: "text", text }],
  ...(usage ? { metadata: { steps: [{ usage }] } } : {}),
});

const summary = (id: string, coversUntil: string): ThreadMessageLike => ({
  id,
  ...buildCompactionMessage("recap", {
    coversUntil,
    coveredCount: 2,
    estimatedTokens: 100,
    contextWindow: 200,
    compactedAt: 1,
  }),
});

describe("compaction marker", () => {
  it("builds a user-role message carrying the marker and the preamble", () => {
    const m = buildCompactionMessage("the recap", {
      coversUntil: "m2",
      coveredCount: 2,
      estimatedTokens: 90,
      contextWindow: 100,
      compactedAt: 5,
    });
    expect(m.role).toBe("user");
    expect(isCompactionMessage(m)).toBe(true);
    expect(compactionMetaOf(m)).toEqual({
      version: 1,
      coversUntil: "m2",
      coveredCount: 2,
      estimatedTokens: 90,
      contextWindow: 100,
      compactedAt: 5,
    });
    expect(compactionSummaryOf(m)).toBe("the recap");
    const text = (m.content as unknown as { text: string }[])[0].text;
    expect(text.startsWith(COMPACTION_PREAMBLE)).toBe(true);
  });

  it("ignores ordinary messages and a malformed marker", () => {
    expect(isCompactionMessage(user("u"))).toBe(false);
    expect(
      isCompactionMessage({
        role: "user",
        content: "x",
        metadata: { custom: { compaction: { version: 1 } } },
      })
    ).toBe(false);
  });
});

describe("splitAtCompaction", () => {
  it("returns a thread without a summary as is", () => {
    const thread = [user("u1"), assistant("a1")];
    expect(splitAtCompaction(thread)).toBe(thread);
  });

  it("cuts on coversUntil, keeping the messages stored between it and the summary", () => {
    // u2 was stored before the summary that covers u1/a1 — the round that
    // triggered the compaction.
    const thread = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      summary("s", "a1"),
      assistant("a2"),
    ];
    expect(splitAtCompaction(thread).map((m) => m.id)).toEqual([
      "s",
      "u2",
      "a2",
    ]);
  });

  it("uses the newest summary and drops older ones from the request", () => {
    const thread = [
      user("u1"),
      summary("s1", "u1"),
      user("u2"),
      assistant("a2"),
      summary("s2", "a2"),
      user("u3"),
    ];
    expect(splitAtCompaction(thread).map((m) => m.id)).toEqual(["s2", "u3"]);
  });

  it("falls back to the stretch before the summary when coversUntil is gone", () => {
    const thread = [
      user("u1"),
      assistant("a1"),
      summary("s", "deleted"),
      user("u2"),
    ];
    expect(splitAtCompaction(thread).map((m) => m.id)).toEqual(["s", "u2"]);
  });
});

describe("estimates", () => {
  it("counts text by length and attachments at a flat rate", () => {
    const msgs: ThreadMessageLike[] = [
      { role: "user", content: "a".repeat(400) },
      {
        role: "user",
        content: [
          { type: "text", text: "b".repeat(40) },
          { type: "image", image: "data:..." },
        ],
      },
    ];
    expect(estimateTokens(msgs)).toBe(100 + 10 + 1000);
  });

  it("counts tool-call args and results", () => {
    const msgs: ThreadMessageLike[] = [
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "c",
            toolName: "t",
            args: { q: "x".repeat(38) },
            result: "y".repeat(40),
          },
        ],
      },
    ];
    // JSON of args is 46 chars, result 40 → 86 / 4 → 22.
    expect(estimateTokens(msgs)).toBe(22);
  });

  it("reads the last reported usage off the newest assistant step", () => {
    const msgs = [
      user("u1"),
      assistant("a1", "a", { promptTokens: 10, completionTokens: 5 }),
      user("u2"),
      assistant("a2", "a", { promptTokens: 50, completionTokens: 7 }),
      user("u3", "z".repeat(80)),
    ];
    expect(lastReportedUsage(msgs)).toEqual({ index: 3, tokens: 57 });
    expect(estimateNextRequestTokens(msgs)).toBe(57 + 20);
  });

  it("falls back to the newest assistant message that carries usage", () => {
    const msgs = [
      user("u1"),
      assistant("a1", "a", { promptTokens: 500, completionTokens: 5 }),
      user("u2"),
      // A stopped reply: no usage of its own.
      assistant("a2", "b".repeat(40)),
    ];
    expect(lastReportedUsage(msgs)).toEqual({ index: 1, tokens: 505 });
    // 505 reported, then u2 (1) and a2 (10) estimated on top.
    expect(estimateNextRequestTokens(msgs)).toBe(516);
  });

  it("ignores usage reported before the summary in front of it was made", () => {
    const stale: ThreadMessageLike = {
      ...assistant("a1", "a", { promptTokens: 500, completionTokens: 5 }),
      createdAt: new Date(0),
    };
    const s = summary("s", "x");
    expect(lastReportedUsage([s, user("u2"), stale])).toBeUndefined();
    const fresh = { ...stale, createdAt: new Date(20) };
    // The summary fixture is marked `compactedAt: 1`.
    expect(lastReportedUsage([s, user("u2"), fresh])).toEqual({
      index: 2,
      tokens: 505,
    });
    // No time on either side: not trusted.
    expect(
      lastReportedUsage([s, user("u2"), { ...stale, createdAt: undefined }])
    ).toBeUndefined();
  });

  it("adds the results of the tool calls closing the reported message", () => {
    const toolMessage = (
      parts: ThreadMessageLike["content"]
    ): ThreadMessageLike => ({
      id: "a1",
      role: "assistant",
      content: parts,
      metadata: {
        steps: [{ usage: { promptTokens: 100, completionTokens: 10 } }],
      },
    } as unknown as ThreadMessageLike);
    const call = (id: string, result?: string) => ({
      type: "tool-call" as const,
      toolCallId: id,
      toolName: "read_file",
      args: {},
      argsText: "{}",
      ...(result === undefined ? {} : { result }),
    });

    // One large result written after the usage was reported.
    const big = toolMessage([call("c1", "x".repeat(400_000))]);
    expect(estimateNextRequestTokens([user("u1"), big])).toBe(
      110 + 400_000 / 4
    );

    // A result before the last text belongs to an earlier step: not counted.
    const covered = toolMessage([
      call("c0", "y".repeat(4_000)),
      { type: "text", text: "done" },
    ] as unknown as ThreadMessageLike["content"]);
    expect(estimateNextRequestTokens([user("u1"), covered])).toBe(110);

    // A pending call with no result adds nothing.
    const pending = toolMessage([call("c2")]);
    expect(estimateNextRequestTokens([user("u1"), pending])).toBe(110);
  });

  it("falls back to a pure estimate without usage", () => {
    const msgs = [user("u1", "a".repeat(40)), assistant("a1", "b".repeat(40))];
    expect(lastReportedUsage(msgs)).toBeUndefined();
    expect(estimateNextRequestTokens(msgs)).toBe(20);
  });

  it("shouldCompact triggers at the threshold and never on a bad window", () => {
    expect(shouldCompact(80, 100, 0.8)).toBe(true);
    expect(shouldCompact(79, 100, 0.8)).toBe(false);
    expect(shouldCompact(1e9, 0, 0.8)).toBe(false);
    expect(shouldCompact(1e9, 100, 0)).toBe(false);
  });
});

describe("pickCompactable", () => {
  it("keeps the newest messages, extended back to a user turn", () => {
    const msgs = [
      user("u1"),
      assistant("a1"),
      user("u2"),
      assistant("a2"),
      user("u3"),
      assistant("a3"),
    ];
    const { head, tail } = pickCompactable(msgs, 3);
    expect(head.map((m) => m.id)).toEqual(["u1", "a1"]);
    expect(tail.map((m) => m.id)).toEqual(["u2", "a2", "u3", "a3"]);
  });

  it("cuts on the message boundary itself when no user turn precedes it", () => {
    // An agent loop: one user message, then assistant rounds only.
    const msgs = [
      user("u1"),
      assistant("a1"),
      assistant("a2"),
      assistant("a3"),
    ];
    const { head, tail } = pickCompactable(msgs, 1);
    expect(head.map((m) => m.id)).toEqual(["u1", "a1", "a2"]);
    expect(tail.map((m) => m.id)).toEqual(["a3"]);
  });

  it("answers an empty head when nothing would be left to summarise", () => {
    const msgs = [user("u1"), assistant("a1")];
    expect(pickCompactable(msgs, 4).head).toEqual([]);
    expect(pickCompactable(msgs, 0).head.map((m) => m.id)).toEqual([
      "u1",
      "a1",
    ]);
  });

  it("folds an earlier summary into the head, but not a summary alone", () => {
    const withMore = [
      summary("s", "x"),
      user("u2"),
      assistant("a2"),
      user("u3"),
    ];
    expect(pickCompactable(withMore, 1).head.map((m) => m.id)).toEqual([
      "s",
      "u2",
      "a2",
    ]);
    const only = [summary("s", "x"), user("u3")];
    expect(pickCompactable(only, 1).head).toEqual([]);
  });
});
