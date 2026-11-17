import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import {
  COMPACTION_PREAMBLE,
  buildCompactionMessage,
} from "../../../actions/compaction";
import {
  withMessagesCacheControl,
  withSystemCacheControl,
  withToolsCacheControl,
} from "../cache-control";
import { convertMessages } from "../messages";

const summary = (): ThreadMessageLike => ({
  ...buildCompactionMessage("RECAP", {
    coversUntil: "m4",
    coveredCount: 4,
    estimatedTokens: 90,
    contextWindow: 100,
    compactedAt: 1,
  }),
  id: "s1",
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

/** Count of `cache_control` markers anywhere in a value. */
const markers = (value: unknown): number =>
  (JSON.stringify(value).match(/cache_control/g) ?? []).length;

describe("anthropic after a compaction", () => {
  it("converts the summary and the question into two user turns, the summary first", () => {
    const out = convertMessages([summary(), user("q5")]);
    expect(out.map((m) => m.role)).toEqual(["user", "user"]);
    expect(JSON.stringify(out[0])).toContain(COMPACTION_PREAMBLE);
    expect(JSON.stringify(out)).not.toContain("coversUntil");
  });

  it("a kept stretch starting on a tool round still opens on a user turn", () => {
    const out = convertMessages([summary(), toolRound(), user("q5")]);
    expect(out[0].role).toBe("user");
    expect(out.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
      "user",
    ]);
  });

  it("puts the trailing breakpoint on the round's question, not on the summary", () => {
    const out = withMessagesCacheControl(
      convertMessages([summary(), user("q4"), toolRound(), user("q5")])
    );
    expect(markers(out[0])).toBe(0);
    expect(markers(out[out.length - 1])).toBe(1);
    expect(markers(out)).toBe(1);
  });

  it("with an empty kept stretch the breakpoint lands on the question behind the summary", () => {
    const out = withMessagesCacheControl(
      convertMessages([summary(), user("q5")])
    );
    expect(markers(out[0])).toBe(0);
    expect(markers(out[1])).toBe(1);
  });

  it("a full compacted request stays within the API's four breakpoints", () => {
    const request = {
      system: withSystemCacheControl("rules"),
      tools: withToolsCacheControl([
        { name: "a", input_schema: { type: "object" } },
        { name: "b", input_schema: { type: "object" } },
      ]),
      messages: withMessagesCacheControl(
        convertMessages([summary(), toolRound(), user("q5")])
      ),
    };
    expect(markers(request)).toBe(3);
  });
});
