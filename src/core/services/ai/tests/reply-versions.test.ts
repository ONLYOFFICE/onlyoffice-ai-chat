import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import {
  carryReplyVersions,
  collectReplyVersionRefIds,
  findReplacedReply,
  getReplyVersionPosition,
  getReplyVersions,
  isArchivableReply,
  MAX_REPLY_VERSIONS,
  selectReplyVersion,
  versionsForRegenerate,
  withReplyVersions,
  withoutReplyVersions,
} from "../reply-versions";

const text = (t: string) => [{ type: "text" as const, text: t }];

const reply = (t: string, extra?: Partial<ThreadMessageLike>) =>
  ({
    id: "a1",
    role: "assistant",
    content: text(t),
    ...extra,
  }) as ThreadMessageLike;

/** A reply showing "b" with "a" before it and "c" after it. */
const threeVersions = () =>
  withReplyVersions(reply("b"), {
    index: 1,
    others: [{ content: text("a") }, { content: text("c") }],
  });

describe("reply versions", () => {
  it("reports no versions for a plain reply", () => {
    expect(getReplyVersions(reply("x"))).toBeNull();
    expect(getReplyVersionPosition(reply("x"))).toBeNull();
  });

  it("lists every version with the shown one at its place", () => {
    const view = getReplyVersions(threeVersions());
    expect(view?.index).toBe(1);
    expect(view?.versions.map((v) => v.content)).toEqual([
      text("a"),
      text("b"),
      text("c"),
    ]);
    expect(getReplyVersionPosition(threeVersions())).toEqual({
      index: 1,
      total: 3,
    });
  });

  it("switches the shown version and keeps the order", () => {
    const switched = selectReplyVersion(threeVersions(), 0);
    expect(switched.id).toBe("a1");
    expect(switched.content).toEqual(text("a"));
    const view = getReplyVersions(switched);
    expect(view?.index).toBe(0);
    expect(view?.versions.map((v) => v.content)).toEqual([
      text("a"),
      text("b"),
      text("c"),
    ]);
  });

  it("restores a version's own status and metadata", () => {
    const message = withReplyVersions(reply("new"), {
      index: 1,
      others: [
        {
          content: text("old"),
          status: { type: "incomplete", reason: "cancelled" },
          metadata: { custom: { marker: 1 } },
        },
      ],
    });
    const switched = selectReplyVersion(message, 0);
    expect(switched.status).toEqual({
      type: "incomplete",
      reason: "cancelled",
    });
    expect(switched.metadata?.custom?.marker).toBe(1);
    // ...and the version left behind does not drag the bookkeeping along.
    const back = getReplyVersions(switched)?.versions[1];
    expect(back?.metadata?.custom).toBeUndefined();
  });

  it("returns the same message for the shown or an out-of-range version", () => {
    const message = threeVersions();
    expect(selectReplyVersion(message, 1)).toBe(message);
    expect(selectReplyVersion(message, 5)).toBe(message);
    expect(selectReplyVersion(reply("x"), 0)).toEqual(reply("x"));
  });

  it("ignores malformed bookkeeping", () => {
    const message = reply("x", {
      metadata: { custom: { replyVersions: { index: 0, others: "nope" } } },
    });
    expect(getReplyVersions(message)).toBeNull();
  });

  describe("isArchivableReply", () => {
    it("keeps a finished or stopped answer", () => {
      expect(isArchivableReply(reply("x"))).toBe(true);
      expect(
        isArchivableReply(
          reply("partial", {
            status: { type: "incomplete", reason: "cancelled" },
          })
        )
      ).toBe(true);
    });

    it("drops errors, empty shells and paused tool calls", () => {
      expect(
        isArchivableReply(
          reply("partial", {
            status: { type: "incomplete", reason: "error" },
          })
        )
      ).toBe(false);
      expect(isArchivableReply(reply("   "))).toBe(false);
      expect(
        isArchivableReply(
          reply("", {
            content: [
              { type: "text", text: "calling" },
              { type: "tool-call", toolCallId: "c", toolName: "t", args: {} },
            ],
          })
        )
      ).toBe(false);
    });

    it("drops a call Mistral opened with an empty result", () => {
      expect(
        isArchivableReply(
          reply("", {
            content: [
              { type: "text", text: "calling" },
              {
                type: "tool-call",
                toolCallId: "c",
                toolName: "t",
                args: {},
                result: "",
              },
            ],
          })
        )
      ).toBe(false);
    });
  });

  describe("versionsForRegenerate", () => {
    it("starts the history with the replaced reply", () => {
      expect(versionsForRegenerate(reply("old"))).toEqual({
        index: 1,
        others: [{ content: text("old") }],
      });
    });

    it("appends after every existing version, whichever one was shown", () => {
      const shownFirst = selectReplyVersion(threeVersions(), 0);
      const next = versionsForRegenerate(shownFirst);
      expect(next?.index).toBe(3);
      expect(next?.others.map((v) => v.content)).toEqual([
        text("a"),
        text("b"),
        text("c"),
      ]);
    });

    it("drops an errored reply but keeps the versions before it", () => {
      const errored = withReplyVersions(
        reply("", { status: { type: "incomplete", reason: "error" } }),
        { index: 1, others: [{ content: text("a") }] }
      );
      expect(versionsForRegenerate(errored)).toEqual({
        index: 1,
        others: [{ content: text("a") }],
      });
    });

    it("has nothing to keep for a lone errored reply", () => {
      expect(
        versionsForRegenerate(
          reply("", { status: { type: "incomplete", reason: "error" } })
        )
      ).toBeUndefined();
      expect(versionsForRegenerate(undefined)).toBeUndefined();
    });
  });

  it("collects image refs from every version", () => {
    const message = withReplyVersions(
      reply("", {
        content: [
          {
            type: "tool-call",
            toolCallId: "c",
            toolName: "img",
            args: {},
            result: JSON.stringify({ data: { ref: "r-shown" } }),
          },
        ],
      }),
      {
        index: 0,
        others: [
          {
            content: [
              {
                type: "tool-call",
                toolCallId: "c",
                toolName: "img",
                args: {},
                result: JSON.stringify({ data: { ref: "r-old" } }),
              },
            ],
          },
        ],
      }
    );
    const kept = getReplyVersions(message)?.versions ?? [];
    expect(collectReplyVersionRefIds(kept).sort()).toEqual([
      "r-old",
      "r-shown",
    ]);
  });

  describe("findReplacedReply", () => {
    const user = { id: "u1", role: "user", content: text("q") } as const;
    const summary = {
      id: "s1",
      role: "user",
      content: text("summary"),
      metadata: { custom: { compaction: { coversUntil: "u0" } } },
    } as ThreadMessageLike;

    it("finds the turn's reply past a summary and stops at the next turn", () => {
      const next = { id: "u2", role: "user", content: text("q2") } as const;
      expect(
        findReplacedReply([user, summary, reply("a"), next, reply("b")], 0)?.id
      ).toBe("a1");
    });

    it("finds nothing in a turn stored as several rows", () => {
      expect(
        findReplacedReply([user, reply("hop"), reply("final")], 0)
      ).toBeUndefined();
      expect(findReplacedReply([user], 0)).toBeUndefined();
    });
  });

  it("drops an errored version the user stepped away from", () => {
    const erroredShown = withReplyVersions(
      reply("", { status: { type: "incomplete", reason: "error" } }),
      { index: 1, others: [{ content: text("a") }] }
    );
    const steppedAway = selectReplyVersion(erroredShown, 0);
    expect(versionsForRegenerate(steppedAway)).toEqual({
      index: 1,
      others: [{ content: text("a") }],
    });
  });

  describe("delta transport", () => {
    it("takes the bookkeeping off and leaves a plain reply as it is", () => {
      const plain = reply("x");
      expect(withoutReplyVersions(plain)).toBe(plain);
      const stripped = withoutReplyVersions(threeVersions());
      expect(getReplyVersions(stripped)).toBeNull();
      expect(stripped.content).toEqual(text("b"));
    });

    it("carries the bookkeeping over only onto the same reply", () => {
      const shown = threeVersions();
      const delta = reply("b+");
      expect(getReplyVersionPosition(carryReplyVersions(shown, delta))).toEqual(
        { index: 1, total: 3 }
      );
      const other = reply("b+", { id: "a2" });
      expect(carryReplyVersions(shown, other)).toBe(other);
      expect(carryReplyVersions(undefined, delta)).toBe(delta);
    });
  });
});

describe("reply version limits", () => {
  it("keeps at most MAX_REPLY_VERSIONS, dropping the oldest", () => {
    const many = Array.from({ length: MAX_REPLY_VERSIONS + 3 }, (_, i) => ({
      content: text(`v${i}`),
    }));
    // The reply shows the newest; the rest sit before it.
    const replaced = withReplyVersions(reply("newest"), {
      index: many.length,
      others: many,
    });
    const next = versionsForRegenerate(replaced)!;
    // The new reply becomes one more version on top of the kept ones.
    expect(next.others.length + 1).toBe(MAX_REPLY_VERSIONS);
    expect(next.index).toBe(next.others.length);
    expect(next.others.at(-1)?.content).toEqual(text("newest"));
    expect(next.others[0]?.content).toEqual(
      text(`v${many.length + 1 - (MAX_REPLY_VERSIONS - 1)}`)
    );
  });

  it("does not carry a switched-to version's token usage", () => {
    const usage = { inputTokens: 900, outputTokens: 10 };
    const message = withReplyVersions(reply("new"), {
      index: 1,
      others: [
        {
          content: text("old"),
          metadata: { steps: [{ usage }], custom: { marker: 1 } },
        },
      ],
    });
    const switched = selectReplyVersion(message, 0);
    expect(switched.metadata).not.toHaveProperty("steps");
    expect(switched.metadata?.custom?.marker).toBe(1);
  });
});
