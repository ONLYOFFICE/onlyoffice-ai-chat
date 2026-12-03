import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { convertMessages } from "../messages";

describe("openai/messages/convertMessages", () => {
  it("sends no call for a program or a tool search another API ran", () => {
    const out = convertMessages([
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "call_prog",
            toolName: "run_program",
            args: { code: "1" },
            argsText: '{"code":"1"}',
            result: "",
            artifact: { program: { provider: "openai" } },
          },
          {
            type: "tool-call",
            toolCallId: "srv_1",
            toolName: "search_tools",
            args: {},
            argsText: "{}",
            artifact: { toolSearch: { provider: "anthropic" } },
          },
          { type: "text", text: "done" },
        ],
      },
    ] as unknown as ThreadMessageLike[]);
    expect(out).toEqual([
      { role: "user", content: "go" },
      expect.objectContaining({ role: "assistant" }),
    ]);
    expect(JSON.stringify(out)).not.toContain("tool_calls");
  });

  describe("user role", () => {
    it("passes a plain-string content through", () => {
      const out = convertMessages([{ role: "user", content: "hello" }]);
      expect(out).toEqual([{ role: "user", content: "hello" }]);
    });

    it("flattens a text-only part array into a plain string", () => {
      const out = convertMessages([
        { role: "user", content: [{ type: "text", text: "hi" }] },
      ]);
      expect(out).toEqual([{ role: "user", content: "hi" }]);
    });

    it("joins several text parts with newlines", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [
            { type: "text", text: "first" },
            { type: "text", text: "second" },
          ],
        },
      ]);
      expect(out).toEqual([{ role: "user", content: "first\nsecond" }]);
    });

    it("keeps the part array when an image is present", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image", image: "data:image/png;base64,AAA" },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out[0].content).toEqual([
        { type: "text", text: "look" },
        {
          type: "image_url",
          image_url: { url: "data:image/png;base64,AAA", detail: "high" },
        },
      ]);
    });

    it("serialises file parts into a text wrapper", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [
            {
              type: "file",
              data: "file-content",
              mimeType: JSON.stringify({ path: "/tmp/a.txt" }),
            },
          ],
        } as ThreadMessageLike,
      ]);
      const first = (out[0] as { content: string }).content;
      expect(JSON.parse(first)).toEqual({
        file_data: "file-content",
        filename: "/tmp/a.txt",
        file_id: "/tmp/a.txt",
      });
    });

    it("maps image parts into image_url", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [{ type: "image", image: "data:image/png;base64,AAA" }],
        } as ThreadMessageLike,
      ]);
      expect(out[0].content).toEqual([
        {
          type: "image_url",
          image_url: { url: "data:image/png;base64,AAA", detail: "high" },
        },
      ]);
    });

    it("drops a ref-JSON image (never hydrated) to empty text", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [
            {
              type: "image",
              image: JSON.stringify({ ref: "a1", title: "x", kind: "image" }),
            },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out[0].content).toBe("");
    });

    it("drops an http(s) URL image to empty text", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [
            { type: "image", image: "https://host/storage/files/x.png" },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out[0].content).toBe("");
    });

    it("degrades unknown parts into empty text", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [{ type: "unknown" } as unknown as never],
        } as ThreadMessageLike,
      ]);
      expect(out[0].content).toBe("");
    });
  });

  describe("system role", () => {
    it("preserves system role by default", () => {
      const out = convertMessages([{ role: "system", content: "s" }]);
      expect(out[0].role).toBe("system");
    });

    it("downgrades system to user when downgradeSystem is true", () => {
      const out = convertMessages([{ role: "system", content: "s" }], true);
      expect(out[0].role).toBe("user");
    });
  });

  describe("assistant role", () => {
    it("passes a plain-string content as string", () => {
      const out = convertMessages([{ role: "assistant", content: "answer" }]);
      expect(out).toEqual([{ role: "assistant", content: "answer" }]);
    });

    it("flattens text/reasoning/tool-call parts into the wire format", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [
            { type: "text", text: "hello" },
            { type: "reasoning", text: "thinking..." },
            {
              type: "tool-call",
              toolCallId: "t1",
              toolName: "search",
              argsText: "{}",
              args: {},
              result: "ok",
            },
          ],
        } as ThreadMessageLike,
      ]);

      const assistant = out[0] as {
        role: "assistant";
        content: string;
        reasoning_content?: string;
        tool_calls?: Array<{ id: string; function: { name: string } }>;
      };
      expect(assistant.role).toBe("assistant");
      expect(assistant.content).toBe("hello");
      expect(assistant.reasoning_content).toBe("thinking...");
      expect(assistant.tool_calls?.[0]?.function?.name).toBe("search");

      const toolResult = out[1] as {
        role: "tool";
        content: string;
        tool_call_id: string;
      };
      expect(toolResult.role).toBe("tool");
      expect(toolResult.content).toBe("ok");
      expect(toolResult.tool_call_id).toBe("t1");
    });

    it("falls back to a generated tool-call id when none is provided", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolName: "ping",
              argsText: "{}",
              args: {},
              result: "pong",
            },
          ],
        } as ThreadMessageLike,
      ]);
      const toolResult = out[1] as {
        tool_call_id: string;
      };
      expect(typeof toolResult.tool_call_id).toBe("string");
      expect(toolResult.tool_call_id.length).toBeGreaterThan(0);
    });

    it("omits tool_calls / tool messages when none are present", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [{ type: "text", text: "hi" }],
        } as ThreadMessageLike,
      ]);
      const first = out[0] as { tool_calls?: unknown };
      expect(first.tool_calls).toBeUndefined();
      expect(out).toHaveLength(1);
    });
  });
});
