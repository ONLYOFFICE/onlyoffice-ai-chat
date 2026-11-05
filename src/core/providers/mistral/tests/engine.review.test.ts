import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import {
  COMPACTION_PREAMBLE,
  buildCompactionMessage,
} from "../../../actions/compaction";
import { convertMessages } from "../messages";

const summary = (): ThreadMessageLike =>
  buildCompactionMessage("RECAP", {
    coversUntil: "m4",
    coveredCount: 4,
    estimatedTokens: 90,
    contextWindow: 100,
    compactedAt: 1,
  });
const user = (text: string): ThreadMessageLike => ({
  role: "user",
  content: [{ type: "text", text }],
});
const toolRound = (): ThreadMessageLike =>
  ({
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "search",
        args: { q: 1 },
        result: "found",
      },
    ],
  }) as ThreadMessageLike;

describe("mistral converter after a compaction", () => {
  it("emits the summary and the question as two user messages, summary first", () => {
    const out = convertMessages([summary(), user("q5")]);
    expect(out.map((m) => m.role)).toEqual(["user", "user"]);
    expect(JSON.stringify(out[0])).toContain(COMPACTION_PREAMBLE);
    expect(JSON.stringify(out)).not.toContain("coversUntil");
  });

  it("a kept stretch starting on an assistant turn still opens on the summary", () => {
    const out = convertMessages([summary(), toolRound(), user("q5")]);
    expect(out[0].role).toBe("user");
    expect(out[1].role).toBe("assistant");
    expect(out[out.length - 1].role).toBe("user");
  });

  // Pre-existing, not caused by compaction: the converter reads tool results
  // only off user messages, while the engine stores them on the assistant
  // message that issued the call — so a kept tool round reaches Mistral as an
  // assistant `toolCalls` entry with no `tool` message after it. Pinned as
  // observed so a fix shows up here.
  it("documents: a stored tool round yields no tool message (pre-existing)", () => {
    const out = convertMessages([summary(), toolRound(), user("q5")]);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });
});
