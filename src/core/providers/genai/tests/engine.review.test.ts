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

describe("genai converter after a compaction", () => {
  it("emits the summary and the question as two user contents, summary first", () => {
    const out = convertMessages([summary(), user("q5")]);
    expect(out.map((c) => c.role)).toEqual(["user", "user"]);
    expect(out[0].parts?.[0]?.text).toContain(COMPACTION_PREAMBLE);
    expect(JSON.stringify(out)).not.toContain("coversUntil");
  });

  it("a kept tool round sits between the summary and the question", () => {
    const out = convertMessages([summary(), toolRound(), user("q5")]);
    expect(out[0].role).toBe("user");
    expect(out[1].role).toBe("model");
    expect(out[out.length - 1].role).toBe("user");
  });
});
