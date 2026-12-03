import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findPendingToolCalls, resolvePendingToolCalls } from "../stream";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import {
  DEFAULT_PERSIST_INTERVAL_MS,
  MAX_TOOL_CALLS_PER_ANSWER,
  MIN_PERSIST_INTERVAL_MS,
  processStream,
} from "../stream";
import type { StorageAdapter } from "../../../storage";

function makeStorage(opts?: { allowList?: string[]; mode?: string | null }) {
  let nextId = 0;
  const create = vi.fn(
    async (_threadId: string, message: ThreadMessageLike) => ({
      ...message,
      id: `m${++nextId}`,
    })
  );
  const update = vi.fn().mockResolvedValue(undefined);
  const readAllowAlways = vi.fn().mockResolvedValue(opts?.allowList ?? []);
  const readToolPermissionMode = vi
    .fn()
    .mockResolvedValue(opts?.mode === undefined ? null : opts.mode);
  return {
    storage: {
      messages: { create, update },
      toolPrefs: { readAllowAlways },
      preferences: { readToolPermissionMode },
    } as unknown as StorageAdapter,
    create,
    update,
    readAllowAlways,
    readToolPermissionMode,
  };
}

async function* feed(items: SendMessageResult[]) {
  for (const item of items) yield item;
}

describe("findPendingToolCalls", () => {
  it("lists every unresolved tool call in emission order", () => {
    const message = {
      role: "assistant",
      content: [
        { type: "text", text: "t" },
        { type: "tool-call", toolCallId: "a", toolName: "x", args: {} },
        {
          type: "tool-call",
          toolCallId: "b",
          toolName: "y",
          args: {},
          result: "r",
        },
        { type: "tool-call", toolCallId: "c", toolName: "z", args: {} },
      ],
    } as ThreadMessageLike;
    expect(findPendingToolCalls(message)).toEqual([1, 3]);
  });

  it("is empty for string content and for settled calls", () => {
    expect(
      findPendingToolCalls({
        role: "assistant",
        content: "hi",
      } as ThreadMessageLike)
    ).toEqual([]);
    expect(
      findPendingToolCalls({
        role: "assistant",
        content: [{ type: "tool-call", toolName: "x", args: {}, result: "r" }],
      } as ThreadMessageLike)
    ).toEqual([]);
  });
});

describe("resolvePendingToolCalls", () => {
  it("gives each call its own verdict, reading the permission state once", async () => {
    const { storage, readAllowAlways } = makeStorage({ allowList: ["b"] });
    const message = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "1", toolName: "a", args: {} },
        { type: "tool-call", toolCallId: "2", toolName: "b", args: {} },
        { type: "tool-call", toolCallId: "3", args: {} },
      ],
    } as ThreadMessageLike;
    const out = await resolvePendingToolCalls(storage, {}, message);
    expect(out).toEqual([
      { idx: 0, toolName: "a", autoAllow: false },
      { idx: 1, toolName: "b", autoAllow: true },
      { idx: 2, toolName: null, autoAllow: false },
    ]);
    expect(readAllowAlways).toHaveBeenCalledTimes(1);
  });

  it("skips the storage reads when nothing is pending", async () => {
    const { storage, readAllowAlways } = makeStorage();
    const out = await resolvePendingToolCalls(storage, {}, {
      role: "assistant",
      content: [{ type: "text", text: "t" }],
    } as ThreadMessageLike);
    expect(out).toEqual([]);
    expect(readAllowAlways).not.toHaveBeenCalled();
  });
});

describe("processStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits message-start, message-delta and message-end with persistence", async () => {
    const { storage, create, update } = makeStorage();
    const final: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "final" }],
    };
    const stream = feed([
      { role: "assistant", content: [{ type: "text", text: "" }] },
      { role: "assistant", content: [{ type: "text", text: "fi" }] },
      { isEnd: true, responseMessage: final },
    ]);
    const events = [];
    for await (const e of processStream(stream, { storage, threadId: "t" })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual([
      "message-start",
      "message-delta",
      "message-end",
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    // No timer tick fired during the synchronous feed, so the only update
    // is the terminal one.
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith("m1", final);
  });

  it("persists the error and emits message-incomplete on incomplete final", async () => {
    const { storage, create } = makeStorage();
    const incomplete = {
      role: "assistant",
      content: "",
      status: { type: "incomplete", reason: "error", error: "boom" },
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: incomplete }]);
    const events = [];
    for await (const e of processStream(stream, { storage, threadId: "t" })) {
      events.push(e);
    }
    expect(events.map((e) => e.type)).toEqual(["message-incomplete"]);
    // With no prior delta the empty shell + status is persisted, and the
    // payload carries the storage-assigned id so the UI can track it.
    expect(create).toHaveBeenCalledWith(
      "t",
      expect.objectContaining({
        status: { type: "incomplete", reason: "error", error: "boom" },
      })
    );
    expect((events[0] as { message: { id?: string } }).message.id).toBe("m1");
  });

  it("preserves partial stream content when an error ends the stream", async () => {
    const { storage, update } = makeStorage();
    const stream = feed([
      { role: "assistant", content: [{ type: "text", text: "par" }] },
      { role: "assistant", content: [{ type: "text", text: "partial" }] },
      {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: "",
          status: { type: "incomplete", reason: "error", error: "boom" },
        } as ThreadMessageLike,
      },
    ]);
    const events = [];
    for await (const e of processStream(stream, { storage, threadId: "t" })) {
      events.push(e);
    }
    // Terminal update keeps the accumulated partial text and attaches the
    // error status (no overwrite with the provider's empty shell).
    expect(update).toHaveBeenLastCalledWith(
      "m1",
      expect.objectContaining({
        content: [{ type: "text", text: "partial" }],
        status: { type: "incomplete", reason: "error", error: "boom" },
      })
    );
    const last = events[events.length - 1] as {
      type: string;
      message: ThreadMessageLike;
    };
    expect(last.type).toBe("message-incomplete");
    expect(last.message.content).toEqual([{ type: "text", text: "partial" }]);
  });

  it("emits tool-call-pending and persists when assistant has unresolved tool-call", async () => {
    const { storage, create } = makeStorage();
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "text", text: "thinking" },
        { type: "tool-call", toolCallId: "c1", toolName: "search", args: {} },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    const events = [];
    for await (const e of processStream(stream, { storage, threadId: "t" })) {
      events.push(e);
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "tool-call-pending",
      idx: 1,
      autoAllow: false,
      messageId: "m1",
    });
    expect(create).toHaveBeenCalled();
  });

  it("keeps distinct calls with equal arguments around a document change", async () => {
    const { storage, create } = makeStorage();
    const call = (
      id: string,
      toolName: string,
      args: Record<string, unknown>
    ) => ({
      type: "tool-call",
      toolCallId: id,
      toolName,
      args,
    });
    const message = {
      role: "assistant",
      content: [
        call("read-before", "get_document_info", {}),
        call("switch", "create_document", { format: "docx" }),
        call("read-after", "get_document_info", {}),
        call("insert-a", "word_insert_paragraphs", {
          paragraphs: ["Same line"],
        }),
        call("insert-b", "word_insert_paragraphs", {
          paragraphs: ["Same line"],
        }),
      ],
    } as unknown as ThreadMessageLike;
    const events = [];
    for await (const e of processStream(
      feed([{ isEnd: true, responseMessage: message }]),
      { storage, threadId: "t" }
    )) {
      events.push(e);
    }
    expect(events[0]).toMatchObject({ type: "tool-call-pending", idx: 0 });
    const stored = create.mock.calls[0][1].content as unknown as Array<{
      result?: unknown;
    }>;
    expect(stored.map((p) => p.result)).toEqual(Array(5).fill(undefined));
  });

  it("keeps the saved result when a provider replays its call id on resume", async () => {
    const { storage, update } = makeStorage();
    const call = {
      type: "tool-call" as const,
      toolCallId: "already-written",
      toolName: "word_insert_paragraphs",
      args: { paragraphs: ["Write once"] },
    };
    const saved = { ...call, result: "Saved" };
    const text = { type: "text" as const, text: "Done." };
    const events = [];
    for await (const event of processStream(
      feed([
        {
          isEnd: true,
          responseMessage: { role: "assistant", content: [call, text] },
        },
      ]),
      {
        storage,
        threadId: "t",
        isResume: true,
        resumeMessageId: "m1",
        resumeBaseMessage: { role: "assistant", content: [saved] },
      }
    )) {
      events.push(event);
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "message-end" });
    expect(update).toHaveBeenCalledWith(
      "m1",
      expect.objectContaining({ content: [saved, text] })
    );
  });

  it("keeps the saved result when a replay words its intent differently", async () => {
    const { storage, update } = makeStorage();
    const saved = {
      type: "tool-call" as const,
      toolCallId: "already-written",
      toolName: "word_insert_paragraphs",
      args: { paragraphs: ["Write once"], aiChatIntent: "Insert a paragraph" },
      result: "Saved",
    };
    const replay = {
      ...saved,
      args: { paragraphs: ["Write once"], aiChatIntent: "Add the paragraph" },
      result: undefined,
    };
    const text = { type: "text" as const, text: "Done." };
    const events = [];
    for await (const event of processStream(
      feed([
        {
          isEnd: true,
          responseMessage: { role: "assistant", content: [replay, text] },
        },
      ]),
      {
        storage,
        threadId: "t",
        isResume: true,
        resumeMessageId: "m1",
        resumeBaseMessage: { role: "assistant", content: [saved] },
      }
    )) {
      events.push(event);
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "message-end" });
    expect(update).toHaveBeenCalledWith(
      "m1",
      expect.objectContaining({ content: [saved, text] })
    );
  });

  it.each([
    ["save_document", { path: "report.docx" }],
    ["get_document_info", { include_statistics: true }],
  ])(
    "runs a different operation under a reused call id: %s",
    async (toolName, args) => {
      const { storage, update } = makeStorage();
      const first = {
        type: "tool-call" as const,
        toolCallId: "call_0",
        toolName: "get_document_info",
        args: {},
        result: "Word document",
      };
      const next = { ...first, toolName, args, result: undefined };
      const events = [];
      for await (const event of processStream(
        feed([
          {
            isEnd: true,
            responseMessage: { role: "assistant", content: [next] },
          },
        ]),
        {
          storage,
          threadId: "t",
          isResume: true,
          resumeMessageId: "m1",
          resumeBaseMessage: { role: "assistant", content: [first] },
        }
      )) {
        events.push(event);
      }
      expect(events[0]).toMatchObject({ type: "tool-call-pending", idx: 1 });
      expect(update).toHaveBeenCalledWith(
        "m1",
        expect.objectContaining({ content: [first, next] })
      );
    }
  );

  it("runs an equal call again once another call ran in between, under a restarted call id", async () => {
    const { storage, update } = makeStorage();
    const read = {
      type: "tool-call" as const,
      toolCallId: "functions.get_document_info:0",
      toolName: "get_document_info",
      args: {},
      result: "Document A",
    };
    const switched = {
      type: "tool-call" as const,
      toolCallId: "functions.switch_document:0",
      toolName: "switch_document",
      args: { id: 2 },
      result: "Switched",
    };
    const readAgain = { ...read, result: undefined };
    const events = [];
    for await (const event of processStream(
      feed([
        {
          isEnd: true,
          responseMessage: { role: "assistant", content: [readAgain] },
        },
      ]),
      {
        storage,
        threadId: "t",
        isResume: true,
        resumeMessageId: "m1",
        resumeBaseMessage: { role: "assistant", content: [read, switched] },
      }
    )) {
      events.push(event);
    }
    expect(events[0]).toMatchObject({ type: "tool-call-pending", idx: 2 });
    expect(update).toHaveBeenCalledWith(
      "m1",
      expect.objectContaining({ content: [read, switched, readAgain] })
    );
  });

  it("keeps the saved results of every call a resumed reply replays", async () => {
    const { storage, update } = makeStorage();
    const call = (toolCallId: string, text: string) => ({
      type: "tool-call" as const,
      toolCallId,
      toolName: "word_insert_paragraphs",
      args: { paragraphs: [text] },
    });
    const savedA = { ...call("a", "One"), result: "Saved" };
    const savedB = { ...call("b", "Two"), result: "Saved" };
    const next = call("c", "Three");
    const events = [];
    for await (const event of processStream(
      feed([
        {
          isEnd: true,
          responseMessage: {
            role: "assistant",
            content: [call("a", "One"), call("b", "Two"), next],
          },
        },
      ]),
      {
        storage,
        threadId: "t",
        isResume: true,
        resumeMessageId: "m1",
        resumeBaseMessage: { role: "assistant", content: [savedA, savedB] },
      }
    )) {
      events.push(event);
    }
    expect(events[0]).toMatchObject({ type: "tool-call-pending", idx: 2 });
    expect(update).toHaveBeenCalledWith(
      "m1",
      expect.objectContaining({ content: [savedA, savedB, next] })
    );
  });

  it("answers the calls past the limit of one answer without running them", async () => {
    const { storage, create } = makeStorage();
    const message = {
      role: "assistant",
      content: Array.from(
        { length: MAX_TOOL_CALLS_PER_ANSWER + 2 },
        (_, i) => ({
          type: "tool-call",
          toolCallId: `c${i}`,
          toolName: "read",
          args: { page: i },
        })
      ),
    } as unknown as ThreadMessageLike;
    for await (const _ of processStream(
      feed([{ isEnd: true, responseMessage: message }]),
      { storage, threadId: "t" }
    ))
      void _;
    const results = (
      create.mock.calls[0][1].content as unknown as Array<{ result?: unknown }>
    ).map((p) => p.result);
    expect(results.filter((r) => r === undefined)).toHaveLength(
      MAX_TOOL_CALLS_PER_ANSWER
    );
    expect(results.slice(MAX_TOOL_CALLS_PER_ANSWER)).toEqual([
      `Not run: at most ${MAX_TOOL_CALLS_PER_ANSWER} tool calls are run from one answer. Call it again if it is still needed.`,
      `Not run: at most ${MAX_TOOL_CALLS_PER_ANSWER} tool calls are run from one answer. Call it again if it is still needed.`,
    ]);
  });

  it("auto-allows tool-call when toolName is in allow list", async () => {
    const { storage } = makeStorage({ allowList: ["search"] });
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c1", toolName: "search", args: {} },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    let event;
    for await (const e of processStream(stream, { storage, threadId: "t" })) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(true);
  });

  it("auto-allows an MCP tool pinned under its server's token (bug 84009)", async () => {
    // The dialog and the settings routes store `${serverType}_${toolName}`;
    // the model calls the tool by its bare name and the flat tool list
    // carries the group — the check must compose the same token.
    const { storage } = makeStorage({ allowList: ["calculator_get_time"] });
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c1", toolName: "get_time", args: {} },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    let event;
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      tools: [
        {
          name: "get_time",
          description: "",
          inputSchema: {},
          serverType: "calculator",
        },
      ],
    })) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(true);
  });

  it("does not let one server's pin auto-allow a same-named tool of another (bug 83161)", async () => {
    const { storage } = makeStorage({ allowList: ["calculator_get_time"] });
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c1", toolName: "get_time", args: {} },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    let event;
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      tools: [
        {
          name: "get_time",
          description: "",
          inputSchema: {},
          serverType: "clock",
        },
      ],
    })) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(false);
  });

  it("under auto, a tool that opts in via requireApproval: false skips the dialog", async () => {
    const { storage } = makeStorage({ mode: "auto" });
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "host_edit",
          args: {},
        },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    let event;
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      tools: [
        {
          name: "host_edit",
          description: "",
          inputSchema: {},
          requireApproval: false,
        },
      ],
    })) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(true);
  });

  it("under auto, a tool that sets requireApproval: true keeps prompting", async () => {
    const { storage } = makeStorage({ mode: "auto" });
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "host_edit",
          args: {},
        },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    let event;
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      tools: [
        {
          name: "host_edit",
          description: "",
          inputSchema: {},
          requireApproval: true,
        },
      ],
    })) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(false);
  });

  it("under ask, requireApproval: false and the always-allow pin both still prompt", async () => {
    const hostTool = {
      name: "host_edit",
      description: "",
      inputSchema: {},
      requireApproval: false,
      serverType: "host",
    };
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "host_edit",
          args: {},
        },
      ],
    } as ThreadMessageLike;
    const run = async (storage: StorageAdapter) => {
      let event;
      for await (const e of processStream(
        feed([{ isEnd: true, responseMessage: message }]),
        { storage, threadId: "t", tools: [hostTool], entityId: "room" }
      )) {
        event = e;
      }
      return (event as { autoAllow: boolean }).autoAllow;
    };
    // Nothing stored → the default, auto: the opt-out runs.
    const none = makeStorage();
    expect(await run(none.storage)).toBe(true);
    expect(none.readToolPermissionMode).toHaveBeenCalledWith("room");
    // Stored ask: the opt-out no longer counts.
    expect(await run(makeStorage({ mode: "ask" }).storage)).toBe(false);
    // Nor does the always-allow pin: ask means ask, on every tool.
    expect(
      await run(makeStorage({ mode: "ask", allowList: ["host_edit"] }).storage)
    ).toBe(false);
    // Under auto the pin lets a tool that requires approval through.
    expect(
      await run(makeStorage({ mode: "auto", allowList: ["host_edit"] }).storage)
    ).toBe(true);
  });

  it("a host default of ask applies while nothing is persisted", async () => {
    const { storage } = makeStorage();
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "host_edit",
          args: {},
        },
      ],
    } as ThreadMessageLike;
    let event;
    for await (const e of processStream(
      feed([{ isEnd: true, responseMessage: message }]),
      {
        storage,
        threadId: "t",
        defaultToolPermissionMode: "ask",
        tools: [
          {
            name: "host_edit",
            description: "",
            inputSchema: {},
            requireApproval: false,
          },
        ],
      }
    )) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(false);
  });

  it("under auto, a read-only annotated MCP tool skips the dialog and a destructive one asks", async () => {
    const run = async (annotations: Record<string, unknown>) => {
      const { storage } = makeStorage({ mode: "auto" });
      const message: ThreadMessageLike = {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "c1",
            toolName: "mcp_tool",
            args: {},
          },
        ],
      } as ThreadMessageLike;
      let event;
      for await (const e of processStream(
        feed([{ isEnd: true, responseMessage: message }]),
        {
          storage,
          threadId: "t",
          tools: [
            { name: "mcp_tool", description: "", inputSchema: {}, annotations },
          ],
        }
      )) {
        event = e;
      }
      return (event as { autoAllow: boolean }).autoAllow;
    };
    expect(await run({ readOnlyHint: true })).toBe(true);
    expect(await run({ readOnlyHint: false, destructiveHint: true })).toBe(
      false
    );
  });

  it("under allow, every tool runs without asking", async () => {
    const { storage } = makeStorage({ mode: "allow" });
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c1", toolName: "mcp_tool", args: {} },
      ],
    } as ThreadMessageLike;
    let event;
    for await (const e of processStream(
      feed([{ isEnd: true, responseMessage: message }]),
      {
        storage,
        threadId: "t",
        tools: [
          {
            name: "mcp_tool",
            description: "",
            inputSchema: {},
            requireApproval: true,
          },
        ],
      }
    )) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(true);
  });

  it("keeps prompting for a tool that never sets requireApproval (MCP)", async () => {
    const { storage } = makeStorage();
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "mcp_query",
          args: {},
        },
      ],
    } as ThreadMessageLike;
    const stream = feed([{ isEnd: true, responseMessage: message }]);
    let event;
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      tools: [{ name: "mcp_query", description: "", inputSchema: {} }],
    })) {
      event = e;
    }
    expect((event as { autoAllow: boolean }).autoAllow).toBe(false);
  });

  it("uses isResume + resumeMessageId to update existing message", async () => {
    const { storage, create, update } = makeStorage();
    const final: ThreadMessageLike = {
      role: "assistant",
      content: [{ type: "text", text: "follow up" }],
    };
    const stream = feed([
      { role: "assistant", content: [{ type: "text", text: "follow" }] },
      { isEnd: true, responseMessage: final },
    ]);
    const events = [];
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      isResume: true,
      resumeMessageId: "existing",
    })) {
      events.push(e);
    }
    expect(create).not.toHaveBeenCalled();
    // The resumed delta is only staged; the terminal write updates `existing`.
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith("existing", final);
    expect(events.map((e) => e.type)).toEqual(["message-delta", "message-end"]);
  });

  it("merges resumeBaseMessage content into deltas and final message", async () => {
    const { storage } = makeStorage();
    const base: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c", toolName: "x", args: {} },
      ],
    } as ThreadMessageLike;
    const stream = feed([
      { role: "assistant", content: [{ type: "text", text: "after" }] },
      {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: [{ type: "text", text: "after-final" }],
        },
      },
    ]);
    const events = [];
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      isResume: true,
      resumeMessageId: "existing",
      resumeBaseMessage: base,
    })) {
      events.push(e);
    }
    const last = events[events.length - 1] as {
      type: string;
      message: ThreadMessageLike;
    };
    expect(Array.isArray(last.message.content)).toBe(true);
    const content = last.message.content as unknown as { type: string }[];
    expect(content[0].type).toBe("tool-call");
    expect(content[content.length - 1]).toMatchObject({ type: "text" });
  });

  it("persists the round's steps and carries them on message-end", async () => {
    const { storage, update } = makeStorage();
    const final = {
      role: "assistant",
      content: [{ type: "text", text: "final" }],
      metadata: {
        steps: [{ usage: { inputTokens: 7, outputTokens: 2 } }],
      },
    } as ThreadMessageLike;
    const stream = feed([
      { role: "assistant", content: [{ type: "text", text: "fi" }] },
      { isEnd: true, responseMessage: final },
    ]);
    const events = [];
    for await (const e of processStream(stream, { storage, threadId: "t" })) {
      events.push(e);
    }
    const last = events[events.length - 1] as {
      type: string;
      message: ThreadMessageLike;
    };
    expect(last.type).toBe("message-end");
    // The engine stamps the round's timing on the step the provider made.
    expect(last.message.metadata?.steps).toEqual([
      {
        usage: { inputTokens: 7, outputTokens: 2 },
        stats: {
          durationMs: expect.any(Number),
          firstTokenMs: expect.any(Number),
        },
      },
    ]);
    // What is stored is what the event carried, timing included.
    expect(update).toHaveBeenLastCalledWith(
      "m1",
      expect.objectContaining({ metadata: last.message.metadata })
    );
  });

  it("keeps the fresh metadata as is on resume when neither side has steps", async () => {
    const { storage } = makeStorage();
    const base = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c", toolName: "x", args: {} },
      ],
    } as ThreadMessageLike;
    const stream = feed([
      {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: [{ type: "text", text: "after" }],
          metadata: { custom: { fresh: true } },
        } as ThreadMessageLike,
      },
    ]);
    const events = [];
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      isResume: true,
      resumeMessageId: "existing",
      resumeBaseMessage: base,
    })) {
      events.push(e);
    }
    const last = events[events.length - 1] as { message: ThreadMessageLike };
    expect(last.message.metadata).toEqual({ custom: { fresh: true } });
  });

  it("keeps the base message's custom metadata when the resumed round has none", async () => {
    // A regenerated reply's versions live in `custom`; a tool hop's provider
    // snapshot carries no metadata and must not wipe them.
    const { storage, update } = makeStorage();
    const base = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c", toolName: "x", args: {} },
      ],
      metadata: { custom: { replyVersions: { index: 1, others: [] } } },
    } as ThreadMessageLike;
    const stream = feed([
      {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: [{ type: "text", text: "after" }],
        },
      },
    ]);
    for await (const _ of processStream(stream, {
      storage,
      threadId: "t",
      isResume: true,
      resumeMessageId: "existing",
      resumeBaseMessage: base,
    })) {
      // drain
    }
    const written = update.mock.calls.at(-1)?.[1] as ThreadMessageLike;
    expect(written.metadata?.custom).toEqual({
      replyVersions: { index: 1, others: [] },
    });
  });

  it("sends deltas without a reply's versions but stores and ends with them", async () => {
    const { storage, update } = makeStorage();
    const versions = {
      replyVersions: { index: 1, others: [{ content: "old" }] },
    };
    const snapshot = (text: string) =>
      ({
        role: "assistant",
        content: [{ type: "text", text }],
        metadata: { custom: versions },
      }) as ThreadMessageLike;
    const stream = feed([
      snapshot("a"),
      snapshot("ab"),
      { isEnd: true, responseMessage: snapshot("abc") },
    ]);
    const events = [];
    for await (const ev of processStream(stream, { storage, threadId: "t" })) {
      events.push(ev);
    }
    const delta = events.find((e) => e.type === "message-delta");
    expect(delta?.message.metadata?.custom).toEqual({});
    const end = events.find((e) => e.type === "message-end");
    expect(end?.message.metadata?.custom).toEqual(versions);
    const written = update.mock.calls.at(-1)?.[1] as ThreadMessageLike;
    expect(written.metadata?.custom).toEqual(versions);
  });

  it("appends the resumed round's usage step after the base message's steps", async () => {
    const { storage } = makeStorage();
    const base: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c", toolName: "x", args: {} },
      ],
      metadata: {
        custom: { keep: true },
        steps: [{ usage: { inputTokens: 1, outputTokens: 2 } }],
      },
    } as ThreadMessageLike;
    const stream = feed([
      { role: "assistant", content: [{ type: "text", text: "after" }] },
      {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: [{ type: "text", text: "after-final" }],
          metadata: {
            steps: [{ usage: { inputTokens: 3, outputTokens: 4 } }],
          },
        } as ThreadMessageLike,
      },
    ]);
    const events = [];
    for await (const e of processStream(stream, {
      storage,
      threadId: "t",
      isResume: true,
      resumeMessageId: "existing",
      resumeBaseMessage: base,
    })) {
      events.push(e);
    }
    const [delta, last] = events as { message: ThreadMessageLike }[];
    // A delta of the new round has no step of its own yet: only the base's.
    expect(delta.message.metadata?.steps).toEqual([
      { usage: { inputTokens: 1, outputTokens: 2 } },
    ]);
    // Only the resumed round is timed: the base's step is an earlier round.
    expect(last.message.metadata).toEqual({
      custom: { keep: true },
      steps: [
        { usage: { inputTokens: 1, outputTokens: 2 } },
        {
          usage: { inputTokens: 3, outputTokens: 4 },
          stats: {
            durationMs: expect.any(Number),
            firstTokenMs: expect.any(Number),
          },
        },
      ],
    });
  });

  describe("periodic persistence", () => {
    // A stream that hands out deltas on demand so the test controls the
    // timer between them.
    function gate() {
      const queue: SendMessageResult[] = [];
      let wake: (() => void) | null = null;
      let closed = false;
      const push = (item: SendMessageResult) => {
        queue.push(item);
        wake?.();
      };
      const close = () => {
        closed = true;
        wake?.();
      };
      async function* stream(): AsyncGenerator<SendMessageResult> {
        for (;;) {
          if (queue.length) {
            yield queue.shift() as SendMessageResult;
            continue;
          }
          if (closed) return;
          await new Promise<void>((r) => {
            wake = r;
          });
          wake = null;
        }
      }
      return { push, close, stream: stream() };
    }

    const delta = (text: string): SendMessageResult => ({
      role: "assistant",
      content: [{ type: "text", text }],
    });
    const end = (text: string): SendMessageResult => ({
      isEnd: true,
      responseMessage: { role: "assistant", content: [{ type: "text", text }] },
    });

    async function drive(
      events: unknown[],
      gen: AsyncGenerator<unknown>,
      count: number
    ) {
      for (let i = 0; i < count; i++) {
        const next = await gen.next();
        if (next.done) return;
        events.push(next.value);
      }
    }

    it("does not write on deltas until the interval elapses", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      const events: unknown[] = [];
      g.push(delta("a"));
      g.push(delta("ab"));
      g.push(delta("abc"));
      await drive(events, gen, 3);
      expect(update).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(999);
      expect(update).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenLastCalledWith(
        "m1",
        expect.objectContaining({ content: [{ type: "text", text: "abc" }] })
      );

      g.push(end("abcd"));
      await drive(events, gen, 1);
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith(
        "m1",
        expect.objectContaining({ content: [{ type: "text", text: "abcd" }] })
      );
    });

    it("skips a tick when nothing changed since the last write", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(update).toHaveBeenCalledTimes(1);
      // Two more ticks with no new delta: still one write.
      await vi.advanceTimersByTimeAsync(2000);
      expect(update).toHaveBeenCalledTimes(1);
      g.push(end("ab"));
      await drive([], gen, 1);
    });

    it("never overlaps writes and settles the in-flight one before the final write", async () => {
      const { storage, update } = makeStorage();
      let release: (() => void) | null = null;
      update.mockImplementationOnce(
        () =>
          new Promise<void>((r) => {
            release = r;
          })
      );
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(update).toHaveBeenCalledTimes(1);

      // New content arrives while the write hangs; the next ticks are skipped.
      g.push(delta("abc"));
      await drive([], gen, 1);
      await vi.advanceTimersByTimeAsync(3000);
      expect(update).toHaveBeenCalledTimes(1);

      // The terminal write waits for the hung one.
      g.push(end("abcd"));
      const finalStep = gen.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(update).toHaveBeenCalledTimes(1);
      (release as unknown as () => void)();
      const next = await finalStep;
      expect((next.value as { type: string }).type).toBe("message-end");
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith(
        "m1",
        expect.objectContaining({ content: [{ type: "text", text: "abcd" }] })
      );
    });

    it("survives a failed periodic write and retries via the terminal write", async () => {
      const { storage, update } = makeStorage();
      update.mockRejectedValueOnce(new Error("db down"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(update).toHaveBeenCalledTimes(1);
      // Content is marked dirty again, so the next tick retries.
      await vi.advanceTimersByTimeAsync(1000);
      expect(update).toHaveBeenCalledTimes(2);
      g.push(end("ab"));
      const events: unknown[] = [];
      await drive(events, gen, 1);
      expect((events[0] as { type: string }).type).toBe("message-end");
      expect(update).toHaveBeenCalledTimes(3);
      warn.mockRestore();
    });

    it("salvages the staged snapshot and stops the timer when the consumer stops iterating", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      await gen.return(undefined);
      // The text already shown is written once on the way out ...
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenLastCalledWith(
        "m1",
        expect.objectContaining({ content: [{ type: "text", text: "ab" }] })
      );
      // ... and the timer is gone.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("does not write on the way out when nothing is staged", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      g.push(delta("a"));
      await drive([], gen, 1);
      await gen.return(undefined);
      expect(update).not.toHaveBeenCalled();
    });

    it("salvages the staged snapshot when the provider throws, keeping the error", async () => {
      const { storage, update } = makeStorage();
      async function* boom(): AsyncGenerator<SendMessageResult> {
        yield delta("a");
        yield delta("ab");
        throw new Error("provider down");
      }
      const gen = processStream(boom(), {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      await drive([], gen, 2);
      await expect(gen.next()).rejects.toThrow("provider down");
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenLastCalledWith(
        "m1",
        expect.objectContaining({ content: [{ type: "text", text: "ab" }] })
      );
    });

    it("a failing salvage write does not mask the stream error", async () => {
      const { storage, update } = makeStorage();
      update.mockRejectedValueOnce(new Error("db down"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      async function* boom(): AsyncGenerator<SendMessageResult> {
        yield delta("a");
        yield delta("ab");
        throw new Error("provider down");
      }
      const gen = processStream(boom(), {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      await drive([], gen, 2);
      await expect(gen.next()).rejects.toThrow("provider down");
      expect(update).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it("clamps a tiny interval to the lower bound", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1,
      });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      await vi.advanceTimersByTimeAsync(MIN_PERSIST_INTERVAL_MS - 1);
      expect(update).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(update).toHaveBeenCalledTimes(1);
      g.push(end("ab"));
      await drive([], gen, 1);
    });

    it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
      "falls back to the default interval for %p",
      async (value) => {
        const { storage, update } = makeStorage();
        const g = gate();
        const gen = processStream(g.stream, {
          storage,
          threadId: "t",
          persistIntervalMs: value,
        });
        g.push(delta("a"));
        g.push(delta("ab"));
        await drive([], gen, 2);
        await vi.advanceTimersByTimeAsync(DEFAULT_PERSIST_INTERVAL_MS - 1);
        expect(update).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(update).toHaveBeenCalledTimes(1);
        g.push(end("ab"));
        await drive([], gen, 1);
      }
    );

    it("salvages the last delta when the stream ends without isEnd", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, {
        storage,
        threadId: "t",
        persistIntervalMs: 1000,
      });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      g.close();
      await gen.next();
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenLastCalledWith(
        "m1",
        expect.objectContaining({ content: [{ type: "text", text: "ab" }] })
      );
    });

    it("uses the default interval when none is configured", async () => {
      const { storage, update } = makeStorage();
      const g = gate();
      const gen = processStream(g.stream, { storage, threadId: "t" });
      g.push(delta("a"));
      g.push(delta("ab"));
      await drive([], gen, 2);
      await vi.advanceTimersByTimeAsync(DEFAULT_PERSIST_INTERVAL_MS - 1);
      expect(update).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(update).toHaveBeenCalledTimes(1);
      g.push(end("ab"));
      await drive([], gen, 1);
    });
  });
});
