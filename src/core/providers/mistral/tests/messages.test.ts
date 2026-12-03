import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { convertMessages } from "../messages";

describe("mistral/messages/convertMessages", () => {
  describe("user role", () => {
    it("wraps a plain string content", () => {
      const out = convertMessages([{ role: "user", content: "hi" }]);
      expect(out).toEqual([
        { role: "user", content: [{ type: "text", text: "hi" }] },
      ]);
    });

    it("flattens text/image/file parts into text content", () => {
      const out = convertMessages([
        {
          role: "user",
          content: [
            { type: "text", text: "a" },
            {
              type: "image",
              image: "data:image/png;base64,AAA",
              filename: "x.png",
            },
            { type: "file", data: "DATA", filename: "f.txt" },
          ],
        } as ThreadMessageLike,
      ]);
      const contents = (
        out[0] as { content: Array<{ type: string; text: string }> }
      ).content;
      expect(contents).toHaveLength(3);
      expect(contents[0].text).toBe("a");
      expect(contents[1].text).toContain("x.png");
      expect(contents[2].text).toContain("f.txt");
    });

    it("flattens file / image attachments into text content", () => {
      const out = convertMessages([
        {
          role: "user",
          content: "hi",
          attachments: [
            { type: "file", name: "a.txt", content: "A" },
            { type: "image", name: "b.png", content: "B" },
          ],
        } as unknown as ThreadMessageLike,
      ]);
      const contents = (out[0] as { content: Array<{ text: string }> }).content;
      expect(contents.map((c) => c.text)).toEqual([
        "File: a.txt: A",
        "Image: b.png: B",
        "hi",
      ]);
    });

    // Mistral takes a `tool` entry only right after the `assistant` entry
    // that called it; one after a `user` entry fails the whole request.
    it("leaves a tool call out of a user message", () => {
      const call = {
        type: "tool-call",
        toolCallId: "t1",
        toolName: "search",
        args: {},
        argsText: "{}",
      } as const;
      const out = convertMessages([
        {
          role: "assistant",
          content: [{ ...call, result: "r" }],
        } as ThreadMessageLike,
        {
          role: "user",
          content: [
            { ...call, result: { hits: 2 } },
            { type: "text", text: "next" },
          ],
        } as ThreadMessageLike,
      ]);

      expect(out.map((entry) => entry.role)).toEqual([
        "assistant",
        "tool",
        "assistant",
        "user",
      ]);
      expect(out.at(-1)).toEqual({
        role: "user",
        content: [{ type: "text", text: "next" }],
      });
    });
  });

  describe("assistant role", () => {
    it("wraps string content in text part", () => {
      const out = convertMessages([{ role: "assistant", content: "ok" }]);
      expect(out[0]).toEqual({
        role: "assistant",
        content: [{ type: "text", text: "ok" }],
        toolCalls: undefined,
      });
    });

    it("maps reasoning parts into thinking blocks", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [{ type: "reasoning", text: "t" }],
        } as ThreadMessageLike,
      ]);
      const content = (out[0] as { content: Array<{ type: string }> }).content;
      expect(content[0].type).toBe("thinking");
    });

    it("maps tool-calls onto the toolCalls field", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "abcDEF123",
              parentId: "abcDEF123",
              toolName: "search",
              args: { q: "x" },
              argsText: '{"q":"x"}',
            },
          ],
        } as ThreadMessageLike,
      ]);
      const call = (
        out[0] as {
          toolCalls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        }
      ).toolCalls?.[0];
      expect(call?.id).toBe("abcDEF123");
      expect(call?.function?.name).toBe("search");
      expect(call?.function?.arguments).toBe('{"q":"x"}');
    });

    // The stream keeps a cut-off payload as it arrived; sent back as is, it
    // would make every later request of the thread invalid.
    it("sends a call whose stored arguments text is not JSON with its parsed arguments", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "abcDEF123",
              toolName: "read",
              args: {},
              argsText: '{"path":"a',
              result: "r",
            },
          ],
        } as ThreadMessageLike,
      ]);
      const call = (
        out[0] as { toolCalls?: Array<{ function: { arguments: string } }> }
      ).toolCalls?.[0];
      expect(call?.function.arguments).toBe("{}");
    });

    // Regression: the tool result lives on the assistant message (the
    // engine resumes into it), and dropping it left `assistant` as the last
    // role — Mistral 400 invalid_request_message_order.
    it("follows a resolved tool call with its tool entry so the request never ends on assistant", () => {
      const out = convertMessages([
        { role: "user", content: "Check the document" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Reading the entire document..." },
            {
              type: "tool-call",
              toolCallId: "Ab12Cd34E",
              parentId: "Ab12Cd34E",
              toolName: "readDocument",
              args: {},
              argsText: "{}",
              result: "Paragraph text",
            },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
      expect(out[2]).toEqual({
        role: "tool",
        content: "Paragraph text",
        name: "readDocument",
        toolCallId: "Ab12Cd34E",
      });
    });

    it("splits a multi-round tool loop into assistant/tool pairs", () => {
      const out = convertMessages([
        { role: "user", content: "go" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "aaaaaaaa1",
              toolName: "read",
              args: {},
              argsText: "{}",
              result: "r1",
            },
            { type: "text", text: "found typos" },
            {
              type: "tool-call",
              toolCallId: "aaaaaaaa2",
              toolName: "edit",
              args: {},
              argsText: "{}",
              result: { ok: true },
            },
            { type: "text", text: "done" },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out.map((m) => m.role)).toEqual([
        "user",
        "assistant",
        "tool",
        "assistant",
        "tool",
        "assistant",
      ]);
      expect((out[1] as { content: unknown }).content).toBe("");
      expect((out[4] as { content: unknown }).content).toBe('{"ok":true}');
    });

    it("leaves a pending call (empty result) without a tool entry", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "aaaaaaaa1",
              toolName: "read",
              args: {},
              argsText: "{}",
              result: "",
            },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out.map((m) => m.role)).toEqual(["assistant"]);
    });

    it("rewrites a foreign tool-call id to a stable 9-char id on both sides", () => {
      const history = [
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "call_abc123XYZ-long",
              toolName: "read",
              args: {},
              argsText: "{}",
              result: "r",
            },
          ],
        } as ThreadMessageLike,
      ];
      const out = convertMessages(history);
      const id = (out[0] as { toolCalls?: Array<{ id: string }> })
        .toolCalls?.[0]?.id;
      expect(id).toMatch(/^[a-zA-Z0-9]{9}$/);
      expect((out[1] as { toolCallId?: string }).toolCallId).toBe(id);
      expect(convertMessages(history)).toEqual(out);
    });

    // The stream stores a call that arrived without an id as `""`; `??`
    // never fell through it, so every such call hashed to the same id.
    it("gives id-less calls of the same tool distinct ids", () => {
      const idless = (result: string) => ({
        type: "tool-call",
        toolCallId: "",
        parentId: "",
        toolName: "read",
        args: {},
        argsText: "{}",
        result,
      });
      const out = convertMessages([
        {
          role: "assistant",
          content: [idless("r1"), idless("r2")],
        } as ThreadMessageLike,
      ]);
      const ids = out.map(
        (m) =>
          (m as { toolCalls?: Array<{ id: string }> }).toolCalls?.[0]?.id ??
          (m as { toolCallId?: string }).toolCallId
      );
      // assistant(c1), tool(c1), assistant(c2), tool(c2)
      expect(ids[0]).toMatch(/^[a-zA-Z0-9]{9}$/);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[3]).toBe(ids[2]);
      expect(ids[2]).not.toBe(ids[0]);
    });

    it("says a tool's image was left out instead of claiming it is attached", () => {
      const out = convertMessages([
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "aaaaaaaa1",
              toolName: "screenshot",
              args: {},
              argsText: "{}",
              result: {
                content: [
                  { type: "text", text: "Captured" },
                  {
                    type: "image",
                    data: "iVBORw0KGgo=",
                    mimeType: "image/png",
                  },
                ],
              },
            },
          ],
        } as ThreadMessageLike,
      ]);
      const body = (out[1] as { content: string }).content;
      expect(body).toContain("Captured");
      expect(body).toContain("[image omitted: not sent to this model]");
      expect(body).not.toContain("[image attached]");
      expect(body).not.toContain("iVBORw0KGgo=");
    });

    // A skipped ask_user_question, or Stop between a tool result and the
    // reply, ends the stored round on `tool`; Mistral rejects a `user`
    // entry right after it.
    it("closes an unanswered tool round before the next user turn", () => {
      const out = convertMessages([
        { role: "user", content: "go" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "aaaaaaaa1",
              toolName: "ask_user_question",
              args: {},
              argsText: "{}",
              result: { skipped: true },
            },
          ],
        } as ThreadMessageLike,
        { role: "user", content: "never mind" },
      ]);
      expect(out.map((m) => m.role)).toEqual([
        "user",
        "assistant",
        "tool",
        "assistant",
        "user",
      ]);
      expect(out[3]).toEqual({
        role: "assistant",
        content: [{ type: "text", text: "[no reply]" }],
      });
    });

    it("leaves a request that ends on a tool result as it is", () => {
      const out = convertMessages([
        { role: "user", content: "go" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "aaaaaaaa1",
              toolName: "read",
              args: {},
              argsText: "{}",
              result: "r",
            },
          ],
        } as ThreadMessageLike,
      ]);
      expect(out.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    });
  });
});
