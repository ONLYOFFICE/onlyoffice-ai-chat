import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { convertMessages } from "../messages";

type WireAssistant = {
  role: string;
  content: unknown;
  reasoning_content?: string;
  tool_calls?: Array<{ id: string }>;
  tool_call_id?: string;
};

const toolCall = (id: string, result?: string) => ({
  type: "tool-call" as const,
  toolCallId: id,
  toolName: `tool_${id}`,
  argsText: "{}",
  args: {},
  ...(result === undefined ? {} : { result }),
});

/**
 * A stored assistant message the engine built over a tool loop: each
 * resume appends the next round onto the same message.
 */
const threeRounds = {
  role: "assistant",
  content: [
    { type: "reasoning", text: "R1", parentId: "reasoning-1-a" },
    toolCall("c1", "r1"),
    { type: "reasoning", text: "R2", parentId: "reasoning-2-b" },
    { type: "text", text: "Now the formulas." },
    toolCall("c2", "r2"),
    { type: "reasoning", text: "R3", parentId: "reasoning-3-c" },
    { type: "text", text: "Done." },
  ],
} as ThreadMessageLike;

describe("openai/messages/convertMessages — tool-call rounds", () => {
  it("emits one assistant message per round, each with its own reasoning and tool results", () => {
    const out = convertMessages([threeRounds]) as WireAssistant[];

    expect(out.map((m) => m.role)).toEqual([
      "assistant",
      "tool",
      "assistant",
      "tool",
      "assistant",
    ]);

    expect(out[0]).toEqual({
      role: "assistant",
      content: "",
      reasoning_content: "R1",
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: { name: "tool_c1", arguments: "{}" },
        },
      ],
    });
    expect(out[1]).toEqual({ role: "tool", content: "r1", tool_call_id: "c1" });

    expect(out[2]).toMatchObject({
      content: "Now the formulas.",
      reasoning_content: "R2",
      tool_calls: [{ id: "c2" }],
    });
    expect(out[3]).toEqual({ role: "tool", content: "r2", tool_call_id: "c2" });

    // The closing text was written after the last tool result, so it is
    // the last message — not folded into the first round's body.
    expect(out[4]).toEqual({
      role: "assistant",
      content: "Done.",
      reasoning_content: "R3",
    });
  });

  it("gives each of consecutive tool calls its own round", () => {
    const out = convertMessages([
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "R" },
          toolCall("a", "ra"),
          toolCall("b", "rb"),
          { type: "text", text: "both done" },
        ],
      } as ThreadMessageLike,
    ]) as WireAssistant[];

    expect(out.map((m) => m.role)).toEqual([
      "assistant",
      "tool",
      "assistant",
      "tool",
      "assistant",
    ]);
    expect(out[0].tool_calls?.map((t) => t.id)).toEqual(["a"]);
    expect(out[0].reasoning_content).toBe("R");
    expect(out[2].tool_calls?.map((t) => t.id)).toEqual(["b"]);
    // split off the answer's first call: a thinking backend refuses a
    // `tool_calls` message without the field
    expect(out[2].reasoning_content).toBe("");
    expect(out[4]).toEqual({ role: "assistant", content: "both done" });
  });

  it("sends no reasoning_content on split calls of a message with no reasoning", () => {
    const out = convertMessages([
      {
        role: "assistant",
        content: [toolCall("a", "ra"), toolCall("b", "rb")],
      } as ThreadMessageLike,
    ]) as WireAssistant[];

    expect(out[0]).not.toHaveProperty("reasoning_content");
    expect(out[2]).not.toHaveProperty("reasoning_content");
  });

  it("keeps the rounds sent before the first reasoning as they were", () => {
    const first = [toolCall("a", "ra")];
    const before = convertMessages([
      { role: "assistant", content: first } as ThreadMessageLike,
    ]);
    const after = convertMessages([
      {
        role: "assistant",
        content: [
          ...first,
          { type: "reasoning", text: "R" },
          toolCall("b", "rb"),
          toolCall("c", "rc"),
        ],
      } as ThreadMessageLike,
    ]) as WireAssistant[];

    expect(after.slice(0, before.length)).toEqual(before);
    expect(after[2].reasoning_content).toBe("R");
    expect(after[4].reasoning_content).toBe("");
  });

  it("sends an earlier round unchanged after the next sequential call is appended", () => {
    const before = convertMessages([
      {
        role: "assistant",
        content: [toolCall("a", "ra")],
      } as ThreadMessageLike,
    ]);
    const after = convertMessages([
      {
        role: "assistant",
        content: [toolCall("a", "ra"), toolCall("b", "rb")],
      } as ThreadMessageLike,
    ]);

    expect(after.slice(0, before.length)).toEqual(before);
  });

  it("leaves a single-round message in the flat shape it always had", () => {
    const out = convertMessages([
      {
        role: "assistant",
        content: [
          { type: "text", text: "hello" },
          { type: "reasoning", text: "thinking..." },
          toolCall("t1", "ok"),
        ],
      } as ThreadMessageLike,
    ]) as WireAssistant[];

    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      content: "hello",
      reasoning_content: "thinking...",
      tool_calls: [{ id: "t1" }],
    });
    expect(out[1].tool_call_id).toBe("t1");
  });

  describe("reasoningContent mode", () => {
    const noReasoning: ThreadMessageLike[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "plain string" },
      {
        role: "assistant",
        content: [{ type: "text", text: "parts" }],
      } as ThreadMessageLike,
      {
        role: "assistant",
        content: [toolCall("c", "r"), { type: "text", text: "after" }],
      } as ThreadMessageLike,
    ];

    it("omits reasoning_content when there is none, by default", () => {
      const out = convertMessages(noReasoning) as WireAssistant[];
      for (const m of out) {
        expect("reasoning_content" in m).toBe(false);
      }
    });

    it('stamps an empty reasoning_content on every assistant message with "always"', () => {
      const out = convertMessages(noReasoning, {
        reasoningContent: "always",
      }) as WireAssistant[];

      const assistants = out.filter((m) => m.role === "assistant");
      expect(assistants).toHaveLength(4);
      for (const m of assistants) {
        expect(m.reasoning_content).toBe("");
      }
      // Never on user or tool messages.
      for (const m of out.filter((m) => m.role !== "assistant")) {
        expect("reasoning_content" in m).toBe(false);
      }
    });

    it('keeps the real reasoning where a round has one under "always"', () => {
      const out = convertMessages([threeRounds], {
        reasoningContent: "always",
      }) as WireAssistant[];
      expect(
        out
          .filter((m) => m.role === "assistant")
          .map((m) => m.reasoning_content)
      ).toEqual(["R1", "R2", "R3"]);
    });

    it("still accepts the legacy boolean downgradeSystem argument", () => {
      const out = convertMessages([{ role: "system", content: "s" }], true);
      expect(out[0].role).toBe("user");
    });
  });

  it("follows the tool messages with a user message carrying the tool's images", () => {
    const withImage = {
      role: "assistant",
      content: [
        toolCall(
          "c1",
          JSON.stringify({
            content: [
              { type: "text", text: "shot" },
              { type: "image", data: "AAAA", mimeType: "image/jpeg" },
            ],
          })
        ),
        { type: "text", text: "Here it is." },
      ],
    } as ThreadMessageLike;

    const out = convertMessages([withImage]) as WireAssistant[];
    expect(out.map((m) => m.role)).toEqual([
      "assistant",
      "tool",
      "user",
      "assistant",
    ]);
    expect(out[1].content).toBe(
      JSON.stringify({
        content: [
          { type: "text", text: "shot" },
          { type: "text", text: "[image attached]" },
        ],
      })
    );
    expect(out[2].content).toEqual([
      { type: "text", text: 'Image(s) returned by the tool "tool_c1":' },
      {
        type: "image_url",
        image_url: { url: "data:image/jpeg;base64,AAAA", detail: "high" },
      },
    ]);
  });

  it("emits no user message when the tool results carry no images", () => {
    const out = convertMessages([threeRounds]) as WireAssistant[];
    expect(out.some((m) => m.role === "user")).toBe(false);
  });
});
