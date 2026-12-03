import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { withLeadingContext } from "../index";

describe("withLeadingContext", () => {
  const thread: ThreadMessageLike[] = [
    { role: "user", content: "first" },
    { role: "assistant", content: "answer" },
    { role: "user", content: [{ type: "text", text: "second" }] },
  ];

  it("puts the context before the first user message only", () => {
    const out = withLeadingContext(thread, "INDEX");
    expect(out[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "INDEX" },
        { type: "text", text: "first" },
      ],
    });
    expect(out.slice(1)).toEqual(thread.slice(1));
    expect(thread[0]).toEqual({ role: "user", content: "first" });
  });

  it("keeps the other parts of the first user message", () => {
    const out = withLeadingContext(
      [
        {
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image", image: "data:image/png;base64,AA" },
          ],
        },
      ],
      "INDEX"
    );
    expect(out[0].content).toEqual([
      { type: "text", text: "INDEX" },
      { type: "text", text: "look" },
      { type: "image", image: "data:image/png;base64,AA" },
    ]);
  });

  it("returns the messages as they are without context", () => {
    expect(withLeadingContext(thread, undefined)).toBe(thread);
    expect(withLeadingContext(thread, "")).toBe(thread);
  });
});
