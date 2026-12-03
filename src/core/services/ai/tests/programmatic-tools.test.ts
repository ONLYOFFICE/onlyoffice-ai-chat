import { describe, expect, it, vi } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { ASK_USER_TOOL } from "../../../../shared/ask-user";
import type { TMCPItem } from "../../../../shared/mcp-item";
import { RUN_PROGRAM_TOOL } from "../../../../shared/programmatic-tools";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import { SEARCH_TOOLS_TOOL } from "../../../../shared/tool-search";
import type { StorageAdapter } from "../../../storage";
import {
  closeUnfinishedPrograms,
  findPendingToolCalls,
  processStream,
  stripUnresolvedToolCalls,
  UNFINISHED_PROGRAM_RESULT,
} from "../stream";
import { patchToolCallProgress } from "../tool-call";
import { type ToolContext, withProgrammaticTools } from "../tools";

const tool = (name: string, extra: Partial<TMCPItem> = {}): TMCPItem => ({
  name,
  description: name,
  serverType: "github",
  inputSchema: { type: "object", properties: {} },
  ...extra,
});

const ctxOf = (tools: TMCPItem[]): ToolContext => ({
  userTools: [],
  adapterTools: tools,
  mergedTools: tools,
  userToolNames: new Set(),
  adapterToolNames: new Set(tools.map((t) => t.name)),
  systemToolNames: new Set(),
});

function makeStorage(opts: { allowList?: string[]; mode?: string } = {}) {
  let nextId = 0;
  const update = vi.fn().mockResolvedValue(undefined);
  return {
    update,
    storage: {
      messages: {
        create: vi.fn(async (_id: string, message: ThreadMessageLike) => ({
          ...message,
          id: `m${++nextId}`,
        })),
        update,
      },
      toolPrefs: {
        readAllowAlways: vi.fn().mockResolvedValue(opts.allowList ?? []),
      },
      preferences: {
        readToolPermissionMode: vi.fn().mockResolvedValue(opts.mode ?? null),
      },
    } as unknown as StorageAdapter,
  };
}

const gpt = {
  providerType: "openai",
  modelId: "gpt-5.6-sol",
  useResponsesApi: true,
};

const tools = [
  tool("read_issue", { annotations: { readOnlyHint: true } }),
  tool("delete_issue"),
  tool("pinned"),
  tool("host_tool", { serverType: undefined, requireApproval: false }),
];

const openNames = async (
  profile: Parameters<typeof withProgrammaticTools>[1],
  scope: { enabled?: boolean; mode?: string; list?: TMCPItem[] } = {}
): Promise<string[]> => {
  const { storage } = makeStorage({
    mode: scope.mode,
    allowList: ["github_pinned"],
  });
  const ctx = await withProgrammaticTools(ctxOf(scope.list ?? tools), profile, {
    enabled: scope.enabled ?? true,
    storage,
  });
  return ctx.mergedTools
    .filter((t) => t.allowedCallers?.includes("programmatic"))
    .map((t) => t.name);
};

describe("services/ai/tools/withProgrammaticTools", () => {
  it("opens the tools that run without a dialog under the auto mode", async () => {
    expect(await openNames(gpt)).toEqual(["read_issue", "pinned", "host_tool"]);
  });

  it("opens every tool under the allow mode and none under ask", async () => {
    expect(await openNames(gpt, { mode: "allow" })).toEqual(
      tools.map((t) => t.name)
    );
    expect(await openNames(gpt, { mode: "ask" })).toEqual([]);
  });

  it("keeps the search, the question and picture tools direct", async () => {
    const list = [
      tool(SEARCH_TOOLS_TOOL, { requireApproval: false }),
      tool(ASK_USER_TOOL, { serverType: undefined }),
      tool("generate_image", { serverType: "image-generation" }),
      tool("read_issue"),
    ];
    expect(await openNames(gpt, { mode: "allow", list })).toEqual([
      "read_issue",
    ]);
  });

  it("clears the marks, a source's own included, when switched off", async () => {
    const list = [tool("read_issue", { allowedCallers: ["programmatic"] })];
    expect(await openNames(gpt, { enabled: false, list })).toEqual([]);
    const { storage } = makeStorage();
    const ctx = await withProgrammaticTools(ctxOf(list), gpt, {
      enabled: false,
      storage,
    });
    expect(ctx.mergedTools[0]).not.toHaveProperty("allowedCallers");
  });

  it("clears the marks on a profile whose provider runs no programs", async () => {
    const list = [tool("read_issue", { allowedCallers: ["programmatic"] })];
    for (const profile of [
      { ...gpt, useResponsesApi: false },
      { ...gpt, modelId: "gpt-5.4" },
      { ...gpt, providerType: "openrouter" },
      { providerType: "anthropic", modelId: "claude-haiku-4-5" },
      { providerType: "mistral", modelId: "mistral-large-latest" },
    ]) {
      expect(await openNames(profile, { mode: "allow", list })).toEqual([]);
    }
  });

  it("leaves the context alone when there is nothing to clear", async () => {
    const ctx = ctxOf(tools);
    const { storage } = makeStorage();
    expect(
      await withProgrammaticTools(ctx, gpt, { enabled: false, storage })
    ).toBe(ctx);
  });
});

const program = (extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "call_prog",
  toolName: RUN_PROGRAM_TOOL,
  args: { code: "x" },
  argsText: '{"code":"x"}',
  artifact: {
    program: { provider: "openai", id: "prog_1", fingerprint: "fp_1" },
  },
  ...extra,
});

const nested = (id: string, extra: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: id,
  toolName: "read_issue",
  args: {},
  argsText: "{}",
  artifact: { caller: "call_prog" },
  ...extra,
});

const message = (content: unknown[]): ThreadMessageLike =>
  ({ role: "assistant", content }) as ThreadMessageLike;

describe("services/ai/stream — programs", () => {
  it("never reads a program as a call waiting for an answer", () => {
    const paused = message([program(), nested("call_1")]);
    expect(findPendingToolCalls(paused)).toEqual([1]);
    // it stays in the request history the provider resumes it from
    expect(stripUnresolvedToolCalls([paused])[0].content).toEqual([program()]);
  });

  it("closes a program that ended without an output", () => {
    const closed = closeUnfinishedPrograms(message([program()]));
    expect(closed.content[0]).toMatchObject({
      result: UNFINISHED_PROGRAM_RESULT,
      isError: true,
    });
    const done = message([program({ result: "" })]);
    expect(closeUnfinishedPrograms(done)).toBe(done);
  });

  it("keeps the caller of a call when its progress is recorded", () => {
    const patched = patchToolCallProgress(message([nested("call_1")]), 0, [
      { progress: 1, message: "half" },
    ]);
    expect(
      (patched.content[0] as { artifact: Record<string, unknown> }).artifact
    ).toEqual({
      caller: "call_prog",
      progress: [{ progress: 1, message: "half" }],
    });
  });

  async function* feed(items: SendMessageResult[]) {
    for (const item of items) yield item;
  }

  const drain = async (
    base: ThreadMessageLike,
    fresh: unknown[],
    storage: StorageAdapter
  ) => {
    const events = [];
    const stream = processStream(
      feed([{ isEnd: true, responseMessage: message(fresh) }]),
      {
        storage,
        threadId: "t1",
        isResume: true,
        resumeMessageId: "m1",
        resumeBaseMessage: base,
        tools: [tool("read_issue", { requireApproval: false })],
      }
    );
    for await (const event of stream) events.push(event);
    return events[events.length - 1];
  };

  it("joins a later round's output to the stored program", async () => {
    const { storage } = makeStorage();
    const base = message([program(), nested("call_1", { result: "42" })]);
    const last = await drain(
      base,
      [
        {
          type: "tool-call",
          toolCallId: "call_prog",
          toolName: RUN_PROGRAM_TOOL,
          args: {},
          argsText: "",
          result: '{"n":42}',
          artifact: { program: { provider: "openai", outputId: "out_1" } },
        },
        { type: "text", text: "Done." },
      ],
      storage
    );
    expect(last.type).toBe("message-end");
    expect((last as { message: ThreadMessageLike }).message.content).toEqual([
      program({
        result: '{"n":42}',
        artifact: {
          program: {
            provider: "openai",
            id: "prog_1",
            fingerprint: "fp_1",
            outputId: "out_1",
          },
        },
      }),
      nested("call_1", { result: "42" }),
      { type: "text", text: "Done." },
    ]);
  });

  it("pauses on the next call of a program still running", async () => {
    const { storage } = makeStorage();
    const base = message([program(), nested("call_1", { result: "42" })]);
    const last = await drain(base, [nested("call_2")], storage);
    expect(last).toMatchObject({ type: "tool-call-pending", idx: 2 });
    const stored = (last as { message: ThreadMessageLike }).message.content;
    // still open: the round is not over
    expect(stored[0]).not.toHaveProperty("result");
  });

  it("closes the program when the reply ends without its output", async () => {
    const { storage } = makeStorage();
    const base = message([program(), nested("call_1", { result: "42" })]);
    const last = await drain(base, [{ type: "text", text: "Hm." }], storage);
    expect(
      (last as { message: ThreadMessageLike }).message.content[0]
    ).toMatchObject({ result: UNFINISHED_PROGRAM_RESULT, isError: true });
  });
});
