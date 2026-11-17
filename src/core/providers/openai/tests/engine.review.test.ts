import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import {
  COMPACTION_PREAMBLE,
  buildCompactionMessage,
} from "../../../actions/compaction";
import { withCacheControl } from "../../cache-control";
import { convertMessages } from "../messages";
import { convertMessagesToResponses } from "../responses-messages";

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
const user = (text: string, id?: string): ThreadMessageLike => ({
  role: "user",
  content: [{ type: "text", text }],
  ...(id ? { id } : {}),
});
const toolRound = (): ThreadMessageLike =>
  ({
    id: "a5",
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "search",
        args: { q: 1 },
        result: "found",
      },
      { type: "text", text: "done" },
    ],
  }) as ThreadMessageLike;

describe("openai converters after a compaction", () => {
  it("chat completions: summary then the round's question as two user turns", () => {
    const out = convertMessages([summary(), user("q5")]);
    expect(out.map((m) => m.role)).toEqual(["user", "user"]);
    expect(JSON.stringify(out[0])).toContain(COMPACTION_PREAMBLE);
    expect(JSON.stringify(out)).not.toContain("compaction");
    expect(JSON.stringify(out)).not.toContain("coversUntil");
  });

  it("chat completions: a kept tool round keeps its call/result pairing behind the summary", () => {
    const out = convertMessages([
      summary(),
      user("q4"),
      toolRound(),
      user("q5"),
    ]);
    expect(out[0].role).toBe("user");
    expect(out.map((m) => m.role)).toEqual([
      "user",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ]);
  });

  it("chat completions: a kept stretch that starts on an assistant turn (agent shape)", () => {
    const out = convertMessages([summary(), toolRound(), user("q5")]);
    expect(out[0].role).toBe("user");
    expect(out[1].role).toBe("assistant");
  });

  it("responses: summary then the question as two user items, no marker leaked", () => {
    const out = convertMessagesToResponses([summary(), user("q5")]);
    expect(out.map((m) => (m as { role?: string }).role)).toEqual([
      "user",
      "user",
    ]);
    expect(JSON.stringify(out)).not.toContain("coversUntil");
  });

  it("responses: a kept tool round converts to call + output items behind the summary", () => {
    const out = convertMessagesToResponses([
      summary(),
      toolRound(),
      user("q5"),
    ]);
    const kinds = out.map(
      (m) =>
        (m as { type?: string; role?: string }).type ??
        (m as { role?: string }).role
    );
    expect(kinds[0]).toBe("user");
    expect(kinds).toContain("function_call");
    expect(kinds).toContain("function_call_output");
    expect(kinds[kinds.length - 1]).toBe("user");
  });

  it("gateway cache-control marks the system prompt and the last user turn, not the summary", () => {
    const converted = convertMessages([summary(), user("q5")]);
    const out = withCacheControl([
      { role: "system", content: "rules" },
      ...converted,
    ]);
    const json = out.map((m) => JSON.stringify(m));
    expect(json[0]).toContain("cache_control");
    expect(json[1]).not.toContain("cache_control");
    expect(json[2]).toContain("cache_control");
  });
});
