import { describe, expect, it, vi } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import {
  readToolCall,
  readToolCallArgs,
  patchToolCallArgs,
  patchToolCallResult,
  replaceContentPart,
  resumeChat,
  EMPTY_TOOL_RESULT,
  type ToolCallPart,
} from "../tool-call";

const { chatMock, processStreamMock } = vi.hoisted(() => ({
  chatMock: vi.fn(() => "chat-stream"),
  processStreamMock: vi.fn(),
}));

vi.mock("../../../actions/chat", () => ({
  chat: chatMock,
}));

vi.mock("../stream", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../stream")>()),
  processStream: processStreamMock,
}));

const toolCallPart = (overrides: Partial<ToolCallPart> = {}): ToolCallPart =>
  ({
    type: "tool-call",
    toolCallId: "c1",
    toolName: "echo",
    args: { x: 1 },
    ...overrides,
  }) as ToolCallPart;

const message = (parts: unknown[]): ThreadMessageLike =>
  ({ role: "assistant", content: parts }) as ThreadMessageLike;

describe("tool-call helpers", () => {
  describe("readToolCall", () => {
    it("returns the tool-call part at idx", () => {
      const part = toolCallPart();
      expect(readToolCall(message([part]), 0)).toBe(part);
    });

    it("returns null when content is a string", () => {
      const m = { role: "assistant", content: "hi" } as ThreadMessageLike;
      expect(readToolCall(m, 0)).toBeNull();
    });

    it("returns null when idx is out of bounds", () => {
      expect(readToolCall(message([]), 5)).toBeNull();
    });

    it("returns null when part is not a tool-call", () => {
      const m = message([{ type: "text", text: "hi" }]);
      expect(readToolCall(m, 0)).toBeNull();
    });

    it("returns null when part has no type", () => {
      const m = message([{}]);
      expect(readToolCall(m, 0)).toBeNull();
    });
  });

  describe("readToolCallArgs", () => {
    it("returns args from the tool-call", () => {
      const m = message([toolCallPart({ args: { foo: "bar" } })]);
      expect(readToolCallArgs(m, 0)).toEqual({ foo: "bar" });
    });

    it("defaults to {} when no tool-call at idx", () => {
      expect(readToolCallArgs(message([]), 0)).toEqual({});
    });

    it("defaults to {} when args is missing", () => {
      const m = message([toolCallPart({ args: undefined as never })]);
      expect(readToolCallArgs(m, 0)).toEqual({});
    });
  });

  describe("replaceContentPart", () => {
    it("replaces the entry at idx", () => {
      const original = toolCallPart();
      const next = toolCallPart({ args: { foo: "bar" } });
      const m = message([original, { type: "text", text: "hi" }]);
      const out = replaceContentPart(m, 0, next);
      expect((out.content as unknown[])[0]).toBe(next);
      expect((out.content as unknown[])[1]).toEqual({
        type: "text",
        text: "hi",
      });
    });

    it("leaves string content untouched", () => {
      const m = { role: "assistant", content: "hi" } as ThreadMessageLike;
      const out = replaceContentPart(m, 0, toolCallPart());
      expect(out.content).toBe("hi");
    });
  });

  describe("patchToolCallArgs", () => {
    it("updates args while preserving other fields", () => {
      const m = message([toolCallPart({ args: { a: 1 } })]);
      const out = patchToolCallArgs(m, 0, { a: 2, b: 3 });
      expect((out.content as ToolCallPart[])[0].args).toEqual({ a: 2, b: 3 });
      expect((out.content as ToolCallPart[])[0].toolName).toBe("echo");
    });

    // The OpenAI and Mistral converters send `argsText`: a stale one would
    // put the original arguments next to the rewritten call's result.
    it("keeps argsText in step with the rewritten args", () => {
      const m = message([
        toolCallPart({ args: { a: 1 }, argsText: '{"a":1}' }),
      ]);
      const out = patchToolCallArgs(m, 0, { a: 2 });
      expect((out.content as ToolCallPart[])[0].argsText).toBe('{"a":2}');
    });

    it("returns the same message when there is no tool-call at idx", () => {
      const m = message([{ type: "text", text: "x" }]);
      expect(patchToolCallArgs(m, 0, {})).toBe(m);
    });
  });

  describe("patchToolCallResult", () => {
    it("updates result while preserving other fields", () => {
      const m = message([toolCallPart()]);
      const out = patchToolCallResult(m, 0, { ok: true });
      expect((out.content as ToolCallPart[])[0].result).toEqual({ ok: true });
    });

    it("returns the same message when no tool-call at idx", () => {
      const m = message([{ type: "text", text: "x" }]);
      expect(patchToolCallResult(m, 0, "x")).toBe(m);
    });
  });

  describe("resumeChat", () => {
    it("returns immediately when message has no tool-call at idx", async () => {
      const ctx = {
        storage: {
          messages: { update: vi.fn(), readByThread: vi.fn() },
        },
      } as never;
      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([{ type: "text", text: "x" }]),
        result: "ok",
        profile: { id: "p" } as never,
        profileId: "p",
      });
      const next = await gen.next();
      expect(next.done).toBe(true);
    });

    it("persists result and yields stream events", async () => {
      processStreamMock.mockImplementation(async function* () {
        yield { type: "message-end" };
      });

      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi
        .fn()
        .mockResolvedValue([
          { role: "user", content: [{ type: "text", text: "hi" }] },
        ]);
      const ctx = {
        storage: { messages: { update, readByThread } },
      } as never;

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart()]),
        result: "tool-result",
        profile: { id: "p" } as never,
        profileId: "p",
        signal: undefined,
        tools: { foo: [] } as never,
      });

      const events = [];
      for await (const e of gen) events.push(e);
      expect(events).toEqual([{ type: "message-end" }]);
      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({ result: "tool-result" }),
          ]),
        })
      );
      expect(chatMock).toHaveBeenCalledWith(
        expect.objectContaining({
          profile: { id: "p" },
          messages: expect.any(Array),
          tools: { foo: [] },
        })
      );
    });

    it("settles moreResults in the same write and resumes with the flag", async () => {
      processStreamMock.mockImplementation(async function* () {
        yield { type: "message-end" };
      });
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const ctx = {
        storage: { messages: { update, readByThread } },
        parallelToolCalls: true,
      } as never;

      const events = [];
      for await (const e of resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([
          toolCallPart({ toolCallId: "a" }),
          { type: "text", text: "and" },
          toolCallPart({ toolCallId: "b" }),
        ]),
        result: "ra",
        moreResults: [{ idx: 2, result: { b: 1 } }],
        profile: { id: "p" } as never,
        profileId: "p",
      })) {
        events.push(e);
      }

      expect(events).toEqual([{ type: "message-end" }]);
      expect(update).toHaveBeenCalledTimes(1);
      const written = update.mock.calls[0][1] as ThreadMessageLike;
      const parts = written.content as unknown as { result?: unknown }[];
      expect(parts[0].result).toBe("ra");
      // Non-string results are serialised before they reach storage.
      expect(parts[2].result).toBe(JSON.stringify({ b: 1 }));
      expect(chatMock).toHaveBeenCalledWith(
        expect.objectContaining({ parallelToolCalls: true })
      );
    });

    it("surfaces the next unresolved call instead of the provider while parallel", async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const readAllowAlways = vi.fn().mockResolvedValue(["second"]);
      const ctx = {
        storage: {
          messages: { update, readByThread: vi.fn() },
          toolPrefs: { readAllowAlways },
        },
        parallelToolCalls: true,
      } as never;
      chatMock.mockClear();

      const events = [];
      for await (const e of resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([
          toolCallPart({ toolCallId: "a" }),
          toolCallPart({ toolCallId: "b", toolName: "second" }),
        ]),
        result: "ra",
        profile: { id: "p" } as never,
        profileId: "p",
        entityId: "scope",
      })) {
        events.push(e);
      }

      expect(chatMock).not.toHaveBeenCalled();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "tool-call-pending",
        idx: 1,
        messageId: "m",
        threadId: "t",
        autoAllow: true,
      });
      const shown = (events[0] as { message: ThreadMessageLike }).message;
      expect(shown.id).toBe("m");
      expect(
        (shown.content as unknown as { result?: unknown }[])[0].result
      ).toBe("ra");
      expect(readAllowAlways).toHaveBeenCalledWith("scope");
    });

    it.each([
      ["an empty string", ""],
      ["undefined", undefined],
    ])(
      "records %s as a settled answer, so a parallel resume moves on",
      async (_label, result) => {
        processStreamMock.mockImplementation(async function* () {
          yield { type: "message-end" };
        });
        const update = vi.fn().mockResolvedValue(undefined);
        const ctx = {
          storage: {
            messages: { update, readByThread: vi.fn().mockResolvedValue([]) },
            toolPrefs: { readAllowAlways: vi.fn().mockResolvedValue([]) },
          },
          parallelToolCalls: true,
        } as never;
        chatMock.mockClear();

        const events = [];
        for await (const e of resumeChat(ctx, {
          threadId: "t",
          messageId: "m",
          idx: 0,
          message: message([toolCallPart({ toolCallId: "a" })]),
          result,
          profile: { id: "p" } as never,
          profileId: "p",
        })) {
          events.push(e);
        }

        // The answered call is not surfaced again: the provider round runs.
        expect(events.some((e) => e.type === "tool-call-pending")).toBe(false);
        expect(chatMock).toHaveBeenCalledTimes(1);
        const saved = update.mock.calls[0][1] as ThreadMessageLike;
        expect(
          (saved.content as unknown as { result?: unknown }[])[0].result
        ).toBe(EMPTY_TOOL_RESULT);
      }
    );

    it("surfaces the next unresolved call without the flag too", async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const ctx = {
        storage: {
          messages: { update, readByThread: vi.fn() },
          toolPrefs: { readAllowAlways: vi.fn().mockResolvedValue([]) },
        },
      } as never;
      chatMock.mockClear();

      const events = [];
      for await (const e of resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([
          toolCallPart({ toolCallId: "a" }),
          toolCallPart({ toolCallId: "b" }),
        ]),
        result: "ra",
        profile: { id: "p" } as never,
        profileId: "p",
      })) {
        events.push(e);
      }

      // a route may ignore parallel_tool_calls: false, so the second call runs first
      expect(chatMock).not.toHaveBeenCalled();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "tool-call-pending", idx: 1 });
    });

    it("persists generate_image base64 to attachments and stores a ref marker", async () => {
      processStreamMock.mockImplementation(async function* () {});
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const create = vi.fn().mockResolvedValue({ id: "att-1" });
      const ctx = {
        storage: {
          messages: { update, readByThread },
          attachments: { create },
        },
      } as never;

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart({ toolName: "generate_image" })]),
        result: JSON.stringify({ data: { base64: "AAAA" } }),
        profile: { id: "p" } as never,
        profileId: "p",
        entityId: "room-1",
      });
      for await (const _ of gen) void _;

      // Base64 persisted as a tool-sourced image, linked for cascade delete.
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "image",
          source: "tool",
          base64: "AAAA",
          messageId: "m",
          threadId: "t",
          entityId: "room-1",
        })
      );
      // The message stores only the ref marker — never the base64.
      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({
              result: JSON.stringify({ data: { ref: "att-1" } }),
            }),
          ]),
        })
      );
    });

    it("persists MCP image blocks to attachments and keeps refs in the envelope", async () => {
      processStreamMock.mockImplementation(async function* () {});
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const create = vi
        .fn()
        .mockResolvedValueOnce({ id: "att-1" })
        .mockResolvedValueOnce({ id: "att-2" });
      const ctx = {
        storage: {
          messages: { update, readByThread },
          attachments: { create },
        },
      } as never;

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart({ toolName: "screenshot" })]),
        result: JSON.stringify({
          content: [
            { type: "text", text: "Captured" },
            { type: "image", data: "AAAA", mimeType: "image/jpeg" },
            { type: "image", data: "BBBB" },
          ],
          isError: false,
        }),
        profile: { id: "p" } as never,
        profileId: "p",
        entityId: "room-1",
      });
      for await (const _ of gen) void _;

      // Each block stored as a data URL, tool-sourced, linked for cascade.
      expect(create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          kind: "image",
          source: "tool",
          title: "screenshot-image-1",
          base64: "data:image/jpeg;base64,AAAA",
          messageId: "m",
          threadId: "t",
          entityId: "room-1",
        })
      );
      expect(create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ base64: "data:image/png;base64,BBBB" })
      );
      // Envelope kept; image payloads replaced by refs.
      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({
              result: JSON.stringify({
                content: [
                  { type: "text", text: "Captured" },
                  { type: "image", ref: "att-1", mimeType: "image/jpeg" },
                  { type: "image", ref: "att-2" },
                ],
                isError: false,
              }),
            }),
          ]),
        })
      );
    });

    it("recognises the MCP image shape in an object result from a host adapter", async () => {
      processStreamMock.mockImplementation(async function* () {});
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const create = vi.fn().mockResolvedValue({ id: "att-1" });
      const ctx = {
        storage: {
          messages: { update, readByThread },
          attachments: { create },
        },
      } as never;

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart({ toolName: "shot" })]),
        result: { content: [{ type: "image", data: "AAAA" }] },
        profile: { id: "p" } as never,
        profileId: "p",
        entityId: undefined,
      });
      for await (const _ of gen) void _;

      expect(create).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({
              result: JSON.stringify({
                content: [{ type: "image", ref: "att-1" }],
              }),
            }),
          ]),
        })
      );
    });

    it("keeps an MCP result with only text blocks untouched", async () => {
      processStreamMock.mockImplementation(async function* () {});
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const create = vi.fn();
      const ctx = {
        storage: {
          messages: { update, readByThread },
          attachments: { create },
        },
      } as never;
      const result = JSON.stringify({
        content: [{ type: "text", text: "no image here" }],
      });

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart()]),
        result,
        profile: { id: "p" } as never,
        profileId: "p",
      });
      for await (const _ of gen) void _;

      expect(create).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({ result }),
          ]),
        })
      );
    });

    it("keeps the original MCP result when attachment persistence throws", async () => {
      processStreamMock.mockImplementation(async function* () {});
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const create = vi.fn().mockRejectedValue(new Error("disk full"));
      const ctx = {
        storage: {
          messages: { update, readByThread },
          attachments: { create },
        },
      } as never;
      const result = JSON.stringify({
        content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
      });

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart()]),
        result,
        profile: { id: "p" } as never,
        profileId: "p",
      });
      for await (const _ of gen) void _;

      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({ result }),
          ]),
        })
      );
    });

    it("keeps the original result when attachment persistence throws", async () => {
      processStreamMock.mockImplementation(async function* () {});
      const update = vi.fn().mockResolvedValue(undefined);
      const original = JSON.stringify({ data: { base64: "AAAA" } });
      const ctx = {
        storage: {
          messages: { update, readByThread: vi.fn().mockResolvedValue([]) },
          attachments: { create: vi.fn().mockRejectedValue(new Error("x")) },
        },
      } as never;

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart({ toolName: "generate_image" })]),
        result: original,
        profile: { id: "p" } as never,
        profileId: "p",
      });
      for await (const _ of gen) void _;

      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({ result: original }),
          ]),
        })
      );
    });

    it("serializes an object tool result to a JSON string before persisting (Bug 82862)", async () => {
      processStreamMock.mockImplementation(async function* () {
        yield { type: "message-end" };
      });
      const update = vi.fn().mockResolvedValue(undefined);
      const readByThread = vi.fn().mockResolvedValue([]);
      const ctx = {
        storage: { messages: { update, readByThread } },
      } as never;

      const gen = resumeChat(ctx, {
        threadId: "t",
        messageId: "m",
        idx: 0,
        message: message([toolCallPart()]),
        result: { temperature: "21C", conditions: "sunny" },
        profile: { id: "p" } as never,
        profileId: "p",
      });
      for await (const _ of gen) void _;

      expect(update).toHaveBeenCalledWith(
        "m",
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({
              result: JSON.stringify({
                temperature: "21C",
                conditions: "sunny",
              }),
            }),
          ]),
        })
      );
    });
  });
});
