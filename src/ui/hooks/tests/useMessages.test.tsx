// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";

const {
  readToolCallMock,
  patchToolCallArgsMock,
  patchToolCallResultMock,
  patchToolCallProgressMock,
} = vi.hoisted(() => ({
  readToolCallMock: vi.fn(),
  patchToolCallArgsMock: vi.fn((m) => m),
  patchToolCallResultMock: vi.fn(
    (m: unknown, _idx?: number, _result?: unknown): unknown => m
  ),
  patchToolCallProgressMock: vi.fn(
    (_m: unknown, _idx: number, progress: unknown[]) => ({ progress })
  ),
}));

vi.mock("../../../core/services/ai/tool-call", async (importOriginal) => ({
  readToolCall: readToolCallMock,
  patchToolCallArgs: patchToolCallArgsMock,
  patchToolCallResult: patchToolCallResultMock,
  patchToolCallProgress: patchToolCallProgressMock,
  normalizeToolResult: (
    await importOriginal<typeof import("../../../core/services/ai/tool-call")>()
  ).normalizeToolResult,
}));

/**
 * Make `patchToolCallResult` return a copy that records the result it was
 * given, so a test can tell which patched message reached storage.
 */
const recordPatchedResults = () =>
  patchToolCallResultMock.mockImplementation(
    (m: unknown, _idx?: number, result?: unknown) => ({
      ...(m as object),
      patchedWith: result,
    })
  );

const stores = {
  cloudsState: {
    selectedContextFolders: [] as {
      cloud: string;
      room: { id: string; name: string };
    }[],
    selectedKnowledgeFolders: [] as {
      cloud: string;
      room: { id: string; name: string };
    }[],
    selectedFolderContext: null as {
      cloud: string;
      room: { id: string; name: string };
    } | null,
    // The list the hook reads; the tests set the single folder above.
    get selectedFolderContexts() {
      return this.selectedFolderContext ? [this.selectedFolderContext] : [];
    },
    roomSkills: [] as {
      id: string;
      name: string;
      description: string;
      cloud: string;
      roomId: string;
    }[],
    disabledSkillIds: [] as string[],
  },
  messageState: {
    messages: [] as unknown[],
    isStreamRunning: false,
    hasMoreOlderMessages: false,
    _abortController: undefined as AbortController | undefined,
    setIsStreamRunning: vi.fn(),
    setIsRequestRunning: vi.fn(),
    setIsToolPending: vi.fn(),
    setAbortController: vi.fn((controller?: AbortController) => {
      stores.messageState._abortController = controller;
    }),
    addMessage: vi.fn(),
    reconcileMessage: vi.fn(),
    updateLastMessage: vi.fn(),
    truncateMessagesAfter: vi.fn(),
    settleReplyVersionWrites: vi.fn().mockResolvedValue(undefined),
    fetchPrevMessages: vi.fn().mockResolvedValue(undefined),
    claimThreadId: vi.fn(),
    _openRounds: 0,
    openRound: vi.fn(() => {
      stores.messageState._openRounds += 1;
    }),
    closeRound: vi.fn(() => {
      stores.messageState._openRounds -= 1;
    }),
    // Storage unreadable unless a test says otherwise.
    reloadMessages: vi.fn().mockResolvedValue(false),
    _currentThreadId: "" as string | null,
    _streamEpoch: 0,
  },
  threadsState: {
    threadId: "",
    threads: [] as unknown[],
    insertThread: vi.fn().mockResolvedValue(undefined),
    insertNewMessageToThread: vi.fn().mockResolvedValue(undefined),
  },
  serversState: {
    setManageToolData: vi.fn(),
    setIsApprovingTool: vi.fn(),
    pendingQuestion: undefined as unknown,
    setPendingQuestion: vi.fn((data: unknown) => {
      stores.serversState.pendingQuestion = data;
    }),
    tools: [] as unknown[],
    manageToolData: undefined as unknown,
    getTools: vi.fn().mockResolvedValue(undefined),
    // A round reads the servers and the disabled map first (the chat no
    // longer loads them on mount), then builds its tool list.
    ensureServers: vi.fn().mockResolvedValue(undefined),
    // The send / regenerate paths read the round's tools from here, not
    // from the `tools` snapshot — mirror it so both stay in step.
    getUserTools: vi.fn(async () => stores.serversState.tools),
    toolInstructions: {} as Record<string, string>,
    getToolInstructions: vi.fn(() => stores.serversState.toolInstructions),
  },
  attachmentsState: {
    attachmentFiles: [] as unknown[],
    clearAttachmentFiles: vi.fn(),
    attachmentImages: [] as unknown[],
    clearAttachmentImages: vi.fn(),
  },
  profilesState: {
    extendedThinking: false,
    reasoningLevel: "off",
    // The depth is read lazily before a round; the store is read afterwards.
    ensureReasoningLevel: vi.fn().mockResolvedValue(undefined),
    sessionChatProfile: null as unknown,
    chatProfile: null as unknown,
    defaultProfile: null as unknown,
  },
};

const callbacksManager = { emit: vi.fn() };
const middlewareRunner = {
  isEmpty: true,
  runBeforeSend: vi.fn(),
  runOnStreamChunk: vi.fn(),
  runBeforeToolCall: vi.fn(),
  runAfterToolResult: vi.fn(),
  runBeforeDisplay: vi.fn(),
  runOnError: vi.fn(),
};

const apiAi = {
  sendWithStream: vi.fn(),
  regenerateStream: vi.fn(),
  approveToolCall: vi.fn(),
  denyToolCall: vi.fn(),
};

const apiThreads = {
  updateMessage: vi.fn().mockResolvedValue(undefined),
};

const apiAttachments = {
  saveFile: vi.fn(),
  saveImage: vi.fn(),
  get: vi.fn(),
  getMany: vi.fn(),
  delete: vi.fn(),
  deleteMany: vi.fn().mockResolvedValue(undefined),
  linkToMessage: vi.fn(),
};

const servers = {
  getServerType: vi.fn((n: string) => `type_${n}`),
  toBareName: vi.fn((type: string, n: string) => n.replace(`${type}_`, "")),
  callTools: vi.fn().mockResolvedValue("tool-result"),
};

vi.mock("../../store/context", () => ({
  useStores: () => ({
    useMessageStore: Object.assign(
      ((selector?: (s: typeof stores.messageState) => unknown) =>
        selector
          ? selector(stores.messageState)
          : stores.messageState) as never,
      { getState: () => stores.messageState }
    ),
    useThreadsStore: Object.assign(
      ((selector?: (s: typeof stores.threadsState) => unknown) =>
        selector
          ? selector(stores.threadsState)
          : stores.threadsState) as never,
      { getState: () => stores.threadsState }
    ),
    useServersStore: Object.assign(
      ((selector?: (s: typeof stores.serversState) => unknown) =>
        selector
          ? selector(stores.serversState)
          : stores.serversState) as never,
      { getState: () => stores.serversState }
    ),
    useAttachmentsStore: Object.assign(
      ((selector?: (s: typeof stores.attachmentsState) => unknown) =>
        selector
          ? selector(stores.attachmentsState)
          : stores.attachmentsState) as never,
      {
        setState: (
          patch:
            | Partial<typeof stores.attachmentsState>
            | ((
                s: typeof stores.attachmentsState
              ) => Partial<typeof stores.attachmentsState>)
        ) => {
          const next =
            typeof patch === "function"
              ? patch(stores.attachmentsState)
              : patch;
          Object.assign(stores.attachmentsState, next);
        },
        getState: () => stores.attachmentsState,
      }
    ),
    useProfilesStore: Object.assign(
      ((selector?: (s: typeof stores.profilesState) => unknown) =>
        selector
          ? selector(stores.profilesState)
          : stores.profilesState) as never,
      { getState: () => stores.profilesState }
    ),
    useCloudsStore: (selector?: (s: typeof stores.cloudsState) => unknown) =>
      selector ? selector(stores.cloudsState) : stores.cloudsState,
    api: { ai: apiAi, attachments: apiAttachments, threads: apiThreads },
    callbacksManager,
    middlewareRunner,
    selectCurrentChatProfile: (s: typeof stores.profilesState) =>
      s.sessionChatProfile ?? s.chatProfile ?? s.defaultProfile,
  }),
}));

vi.mock("../../tools/context", () => ({
  useToolsContext: () => ({ servers }),
}));

const { widgetConfig } = vi.hoisted(() => ({
  widgetConfig: {} as Record<string, unknown>,
}));
vi.mock("../../../widget-config", () => ({
  useWidgetConfig: () => widgetConfig,
}));

import useMessages from "../useMessages";
import {
  ASK_USER_TOOL,
  ASK_USER_TOOL_DEFINITION,
} from "../../../shared/ask-user";

const profile = { id: "p1", name: "P", providerType: "x" } as never;

beforeEach(() => {
  vi.clearAllMocks();
  stores.messageState.messages = [];
  stores.messageState.hasMoreOlderMessages = false;
  stores.messageState._currentThreadId = "";
  stores.cloudsState.selectedContextFolders = [];
  stores.cloudsState.selectedKnowledgeFolders = [];
  stores.cloudsState.selectedFolderContext = null;
  stores.cloudsState.roomSkills = [];
  stores.cloudsState.disabledSkillIds = [];
  stores.messageState._abortController = undefined;
  stores.threadsState.threadId = "";
  stores.threadsState.threads = [];
  stores.serversState.tools = [];
  stores.serversState.manageToolData = undefined;
  stores.serversState.pendingQuestion = undefined;
  for (const key of Object.keys(widgetConfig)) delete widgetConfig[key];
  stores.attachmentsState.attachmentFiles = [];
  stores.attachmentsState.attachmentImages = [];
  stores.profilesState.sessionChatProfile = null;
  stores.profilesState.chatProfile = null;
  stores.profilesState.defaultProfile = null;
  stores.profilesState.extendedThinking = false;
  stores.profilesState.reasoningLevel = "off";
  middlewareRunner.isEmpty = true;
  stores.messageState.isStreamRunning = false;
  stores.messageState._streamEpoch = 0;
  stores.messageState._openRounds = 0;
  stores.messageState.reloadMessages.mockResolvedValue(false);
  apiAi.sendWithStream.mockReset();
  apiAi.regenerateStream.mockReset();
  apiAi.approveToolCall.mockReset();
  apiAi.denyToolCall.mockReset();
  readToolCallMock.mockReset();
  patchToolCallResultMock.mockImplementation((m) => m);
});

async function* arr(items: unknown[]) {
  for (const i of items) yield i;
}

describe("useMessages.onNew", () => {
  it("no-ops when no current profile", async () => {
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
  });

  it("no-ops when first content part is non-text", async () => {
    stores.profilesState.chatProfile = profile;
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "image", image: "x" }],
      } as never);
    });
    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
  });

  it("sends an attachment-only message when content is empty (no text block)", async () => {
    stores.profilesState.chatProfile = profile;
    stores.attachmentsState.attachmentFiles = [
      { id: "f1", title: "doc.pdf", path: "/doc.pdf", type: 1 },
    ];
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      // assistant-ui emits `content: []` (no text block at all) when the
      // composer text is empty, e.g. a file-only send.
      await result.current.onNew({ content: [] } as never);
    });
    expect(apiAi.sendWithStream).toHaveBeenCalled();
    const optimistic = stores.messageState.addMessage.mock.calls[0][0] as {
      content: { type: string; text?: string }[];
    };
    const textBlock = optimistic.content.find((c) => c.type === "text");
    expect(textBlock?.text).toBe("");
  });

  it("sends user message and drains stream into addMessage / events", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "hi" },
          messageId: "m1",
        },
        {
          type: "message-end",
          message: { role: "assistant", content: "ok" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(stores.messageState.addMessage).toHaveBeenCalled();
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onMessageSent",
      expect.any(Object)
    );
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamStart",
      expect.any(Object)
    );
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamEnd",
      expect.any(Object)
    );
  });

  it("sends the connected room along with the user message", async () => {
    stores.cloudsState.selectedContextFolders = [
      { cloud: "nct2.onlyoffice.com", room: { id: "r1", name: "Vacations" } },
    ];
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "hi" },
          messageId: "m1",
        },
        {
          type: "message-end",
          message: { role: "assistant", content: "ok" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(stores.messageState.addMessage).toHaveBeenCalled();
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onMessageSent",
      expect.any(Object)
    );
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamStart",
      expect.any(Object)
    );
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamEnd",
      expect.any(Object)
    );
    expect(
      apiAi.sendWithStream.mock.calls[0][0].actionArgs.contextRooms
    ).toEqual([{ cloud: "nct2.onlyoffice.com", id: "r1", skills: [] }]);
    expect(
      apiAi.sendWithStream.mock.calls[0][0].contextEntityId
    ).toBeUndefined();
  });

  it("renders the user message optimistically before the stream yields", async () => {
    stores.profilesState.chatProfile = profile;
    // Empty stream: nothing comes back from the engine at all. The user
    // bubble must still appear — proving it's added by `onNew`, not gated
    // behind a `user-message-stored` event or the tool refresh.
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    const calls = stores.messageState.addMessage.mock.calls;
    expect(calls).toHaveLength(1);
    const optimistic = calls[0][0] as { role: string; id: string };
    expect(optimistic.role).toBe("user");
    expect(optimistic.id).toBeTruthy();
    // Never a second append; reconciliation happens in place.
    expect(stores.messageState.reconcileMessage).not.toHaveBeenCalled();
  });

  it("reconciles the optimistic user message in place, keeping the client id", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "user-message-stored",
          message: {
            role: "user",
            id: "server-generated-id",
            content: [{ type: "text", text: "hello" }],
          },
          messageId: "server-generated-id",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    // The stored event reconciles in place — no second append.
    expect(stores.messageState.addMessage).toHaveBeenCalledTimes(1);
    const optimisticId = (
      stores.messageState.addMessage.mock.calls[0][0] as { id: string }
    ).id;
    const reconcileCalls = stores.messageState.reconcileMessage.mock.calls;
    expect(reconcileCalls).toHaveLength(1);
    const [targetId, reconciled] = reconcileCalls[0] as [
      string,
      { id: string },
    ];
    // Targets the optimistic message and forces the client id back on,
    // discarding the storage-assigned id — so assistant-ui never sees an
    // id change (which would fork a phantom branch). This is what keeps
    // the flow identical for a remote core that assigns its own ids.
    expect(targetId).toBe(optimisticId);
    expect(reconciled.id).toBe(optimisticId);
    expect(reconciled.id).not.toBe("server-generated-id");
  });

  it("stops consuming events after abort and finalizes the message as cancelled", async () => {
    stores.profilesState.chatProfile = profile;
    async function* stream() {
      yield {
        type: "message-start",
        message: { role: "assistant", content: "partial" },
        messageId: "m1",
      };
      // Simulate the user pressing Stop between events — abort the
      // controller armed by onNew and clear it like stopMessage() does.
      stores.messageState._abortController?.abort();
      stores.messageState._abortController = undefined;
      yield {
        type: "message-delta",
        message: { role: "assistant", content: "partial more" },
        messageId: "m1",
      };
      yield {
        type: "message-end",
        message: { role: "assistant", content: "full" },
        messageId: "m1",
      };
    }
    apiAi.sendWithStream.mockReturnValue(stream());
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    // The start chunk rendered; everything after the abort was dropped.
    expect(stores.messageState.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({ content: "partial" })
    );
    const rendered = [
      ...stores.messageState.addMessage.mock.calls,
      ...stores.messageState.updateLastMessage.mock.calls,
    ].map(([m]) => (m as { content?: unknown }).content);
    expect(rendered).not.toContain("partial more");
    expect(rendered).not.toContain("full");
    // The partial message is finalized as user-cancelled, not an error.
    expect(stores.messageState.updateLastMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "partial",
        status: { type: "incomplete", reason: "cancelled" },
      })
    );
    expect(callbacksManager.emit).not.toHaveBeenCalledWith(
      "onStreamEnd",
      expect.any(Object)
    );
  });

  it("keeps a reply's versions on a Stop stamped after a delta", async () => {
    stores.profilesState.chatProfile = profile;
    const versions = {
      replyVersions: { index: 1, others: [{ content: "old" }] },
    };
    async function* stream() {
      yield {
        type: "message-start",
        message: {
          id: "m1",
          role: "assistant",
          content: "par",
          metadata: { custom: versions },
        },
        messageId: "m1",
      };
      // Deltas travel without the versions (see `withoutReplyVersions`).
      yield {
        type: "message-delta",
        message: { id: "m1", role: "assistant", content: "partial" },
        messageId: "m1",
      };
      stores.messageState._abortController?.abort();
      stores.messageState._abortController = undefined;
      yield {
        type: "message-delta",
        message: { id: "m1", role: "assistant", content: "partial more" },
        messageId: "m1",
      };
    }
    apiAi.sendWithStream.mockReturnValue(stream());
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(stores.messageState.updateLastMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: "partial",
        status: { type: "incomplete", reason: "cancelled" },
        metadata: { custom: versions },
      })
    );
  });

  it("blocks send when middleware returns block", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeSend.mockResolvedValue({ action: "block" });
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
  });

  it("middleware overrides text on continue", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeSend.mockResolvedValue({
      action: "continue",
      text: "filtered",
    });
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "raw" }],
      } as never);
    });
    const sent = (
      apiAi.sendWithStream.mock.calls[0][0] as {
        userMessage: { content: { type: string; text?: string }[] };
      }
    ).userMessage;
    expect(sent.content.find((c) => c.type === "text")?.text).toBe("filtered");
  });

  it("yields message-incomplete and emits onStreamError", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-incomplete",
          message: {
            role: "assistant",
            content: "",
            status: { type: "incomplete", reason: "error", error: "oops" },
          },
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: expect.objectContaining({ reason: "error" }),
      })
    );
  });

  it("carries the structured error code on onStreamError", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-incomplete",
          message: {
            role: "assistant",
            content: "",
            status: {
              type: "incomplete",
              reason: "error",
              error: {
                code: "insufficient_funds",
                message: "402 — insufficient funds",
              },
            },
          },
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: {
          reason: "error",
          message: "402 — insufficient funds",
          code: "insufficient_funds",
        },
      })
    );
  });

  it("omits the code when the errored status carries an un-normalized payload", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-incomplete",
          message: {
            role: "assistant",
            content: "",
            status: { type: "incomplete", reason: "error", error: "oops" },
          },
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: { reason: "error", message: "oops", code: undefined },
      })
    );
  });

  it("classifies a bare stream error envelope by its message text", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "error",
          message: "402 — insufficient funds to complete this request",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: expect.objectContaining({
          reason: "error",
          code: "insufficient_funds",
        }),
      })
    );
  });

  it("yields tool-call-pending and surfaces dialog data when not auto-allowed", async () => {
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: {},
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: false,
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(stores.serversState.setManageToolData).toHaveBeenCalledWith(
      expect.objectContaining({ idx: 0, threadId: "t1" })
    );
  });

  it("auto-allowed tool dispatches and resumes via approveToolCall", async () => {
    // Stream is running while the tool executes; the resume is gated on it.
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: true,
        },
      ])
    );
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(servers.callTools).toHaveBeenCalledWith("type_search", "search", {
      q: 1,
    });
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onToolCallResult",
      expect.any(Object)
    );
    expect(apiAi.approveToolCall).toHaveBeenCalled();
    expect(apiAi.approveToolCall.mock.calls[0][0]).not.toHaveProperty(
      "message"
    );
  });
});

describe("useMessages tool progress", () => {
  const runAutoAllowedTool = async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: true,
        },
      ])
    );
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
  };

  it("draws the progress a widget-run tool reports while progress is on", async () => {
    widgetConfig.toolProgress = true;
    servers.callTools.mockImplementationOnce(
      async (
        _type: string,
        _name: string,
        _args: unknown,
        options?: {
          onprogress?: (p: { progress: number; message?: string }) => void;
        }
      ) => {
        options?.onprogress?.({ progress: 1, message: "Searching" });
        options?.onprogress?.({ progress: 1, message: "Searching" });
        options?.onprogress?.({ progress: 2, message: "Ranking" });
        return "r";
      }
    );

    await runAutoAllowedTool();

    expect(stores.messageState.updateLastMessage).toHaveBeenCalledWith({
      progress: [{ progress: 1, message: "Searching" }],
    });
    expect(stores.messageState.updateLastMessage).toHaveBeenCalledWith({
      progress: [
        { progress: 1, message: "Searching" },
        { progress: 2, message: "Ranking" },
      ],
    });
    expect(patchToolCallProgressMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["an object", { cancelled: true }, '{"cancelled":true}'],
    ["nothing", undefined, "(empty result)"],
  ])(
    "stores %s a tool returned after Stop as the string a resume would",
    async (_label, returned, expected) => {
      recordPatchedResults();
      servers.callTools.mockImplementationOnce(async () => {
        // Stop pressed while the tool ran: the round does not resume.
        stores.messageState.isStreamRunning = false;
        return returned;
      });

      await runAutoAllowedTool();

      expect(apiAi.approveToolCall).not.toHaveBeenCalled();
      expect(apiThreads.updateMessage).toHaveBeenCalledWith(
        "m1",
        expect.objectContaining({ patchedWith: expected })
      );
    }
  );

  it("ignores progress a tool reports after it has returned", async () => {
    widgetConfig.toolProgress = true;
    let late: ((p: { progress: number; message?: string }) => void) | undefined;
    servers.callTools.mockImplementationOnce(
      async (
        _type: string,
        _name: string,
        _args: unknown,
        options?: {
          onprogress?: (p: { progress: number; message?: string }) => void;
        }
      ) => {
        options?.onprogress?.({ progress: 1, message: "Searching" });
        late = options?.onprogress;
        return "r";
      }
    );

    await runAutoAllowedTool();
    const updates = stores.messageState.updateLastMessage.mock.calls.length;
    late?.({ progress: 2, message: "Too late" });

    expect(stores.messageState.updateLastMessage).toHaveBeenCalledTimes(
      updates
    );
    expect(patchToolCallProgressMock).toHaveBeenCalledTimes(1);
  });

  it("passes no options while progress is off", async () => {
    servers.callTools.mockResolvedValueOnce("r");

    await runAutoAllowedTool();

    expect(servers.callTools).toHaveBeenCalledWith("type_search", "search", {
      q: 1,
    });
    expect(patchToolCallProgressMock).not.toHaveBeenCalled();
  });
});

describe("useMessages.approveToolCall / denyToolCall", () => {
  it("resumes without the message snapshot (bug 84608)", async () => {
    // The snapshot carries the full tool arguments — a whole translated
    // document for `upload_file` — and pushed the request past the host's
    // body limit (413). The engine resumes from storage, so it is not sent.
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    apiAi.denyToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));

    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledTimes(1);
    expect(apiAi.approveToolCall.mock.calls[0][0]).not.toHaveProperty(
      "message"
    );

    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    await act(async () => {
      await result.current.denyToolCall();
    });
    expect(apiAi.denyToolCall).toHaveBeenCalledTimes(1);
    expect(apiAi.denyToolCall.mock.calls[0][0]).not.toHaveProperty("message");
  });

  it("approveToolCall noops when no manageToolData", async () => {
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(servers.callTools).not.toHaveBeenCalled();
  });

  it("onToolCallApproveResult: keeps the dialog open, fires the callback with the result, then closes before resuming", async () => {
    const order: string[] = [];
    const onResult = vi.fn(async (result: unknown) => {
      order.push(`callback:${String(result)}`);
    });
    widgetConfig.onToolCallApproveResult = onResult;
    (stores.serversState.setIsApprovingTool as ReturnType<typeof vi.fn>) =
      vi.fn(() => order.push("approving"));
    (stores.serversState.setManageToolData as ReturnType<typeof vi.fn>) = vi.fn(
      (data) => order.push(data === undefined ? "close" : "open")
    );

    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });

    // The dialog is NOT dismissed up front; the callback receives the tool
    // result and only afterwards is the dialog closed and the stream resumed.
    expect(onResult).toHaveBeenCalledWith("tool-result", {
      toolName: "search",
      toolArgs: { q: 1 },
      callId: undefined,
      threadId: "t1",
    });
    expect(order.indexOf("callback:tool-result")).toBeLessThan(
      order.indexOf("close")
    );
    // Pending state was entered (dialog stayed open) before the close.
    expect(order.indexOf("approving")).toBeLessThan(order.indexOf("close"));
    expect(apiAi.approveToolCall).toHaveBeenCalled();
  });

  it("approveToolCall dispatches and resumes", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(true);
    });
    expect(servers.callTools).toHaveBeenCalled();
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ allowAlways: true })
    );
  });

  it("server-executed approve resumes with the selected profileId and skips local dispatch", async () => {
    // Regression: the server-executed (MCP/system) branch used to omit
    // `profileId`, so the server fell back to the default-model assignment and
    // the user's model choice was silently lost after approving the tool.
    stores.profilesState.chatProfile = profile; // id "p1"
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
      serverExecuted: true,
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "sys_search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(true);
    });
    // Server-executed tools are never dispatched locally — the engine runs them.
    expect(servers.callTools).not.toHaveBeenCalled();
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "p1", allowAlways: true })
    );
    expect(apiAi.approveToolCall.mock.calls[0][0]).not.toHaveProperty(
      "message"
    );
  });

  it("client-executed approve resumes with the selected profileId", async () => {
    stores.profilesState.chatProfile = profile; // id "p1"
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "p1" })
    );
  });

  it("dialog approve of a system tool sends the middleware's rewritten args", async () => {
    stores.profilesState.chatProfile = profile;
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
      serverExecuted: true,
      args: { q: "patched" },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "sys_search",
      args: { q: "patched" },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ args: { q: "patched" } })
    );
  });

  it("dialog approve of a local tool sends the middleware's rewritten args", async () => {
    stores.profilesState.chatProfile = profile;
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
      args: { q: "patched" },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: "patched" },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ args: { q: "patched" } })
    );
  });

  it("denyToolCall resumes with the selected profileId", async () => {
    stores.profilesState.chatProfile = profile; // id "p1"
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    apiAi.denyToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.denyToolCall();
    });
    expect(apiAi.denyToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "p1" })
    );
  });

  it("approveToolCall resumes even when isStreamRunning is false", async () => {
    // Manual approval happens after the first stream paused on the tool
    // call and already ended (isStreamRunning=false). Approve must still
    // resume — otherwise the tool result is never persisted and later
    // requests fail with "No tool output found for function call".
    stores.messageState.isStreamRunning = false;
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(true);
    });
    expect(servers.callTools).toHaveBeenCalled();
    expect(apiAi.approveToolCall).toHaveBeenCalled();
  });

  it("approveToolCall arms a fresh abort controller and passes its signal", async () => {
    // Dialog approval runs after the original stream ended and cleared its
    // controller — the continuation must arm a new one so Stop can abort it.
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(stores.messageState.setAbortController).toHaveBeenCalledWith(
      expect.any(AbortController)
    );
    const input = apiAi.approveToolCall.mock.calls[0][0] as {
      actionArgs: { signal?: unknown };
    };
    expect(input.actionArgs.signal).toBeInstanceOf(AbortSignal);
    expect((input.actionArgs.signal as AbortSignal).aborted).toBe(false);
  });

  it("approveToolCall resumes with the live tool list, not the store snapshot", async () => {
    // A call that changed the MCP catalog (list_changed) is already reflected
    // in the live aggregator, while the store's `tools` still trails it.
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    stores.serversState.tools = [{ name: "stale" }];
    // Read once before the call and once after it.
    stores.serversState.getUserTools
      .mockResolvedValueOnce([{ name: "stale" }])
      .mockResolvedValueOnce([{ name: "fresh", serverType: "docs" }]);
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(stores.serversState.getUserTools).toHaveBeenCalledWith({
      waitForServers: false,
    });
    const input = apiAi.approveToolCall.mock.calls[0][0] as {
      addedTools?: string[];
      actionArgs: { tools?: unknown };
    };
    // The tool the call made available is named to the engine.
    expect(input.addedTools).toEqual(["fresh"]);
    expect(input.actionArgs.tools).toEqual([
      { name: "fresh", serverType: "docs" },
      ASK_USER_TOOL_DEFINITION,
    ]);
  });

  it("denyToolCall arms a fresh abort controller and passes its signal", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    apiAi.denyToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.denyToolCall();
    });
    expect(stores.messageState.setAbortController).toHaveBeenCalledWith(
      expect.any(AbortController)
    );
    const input = apiAi.denyToolCall.mock.calls[0][0] as {
      actionArgs: { signal?: unknown };
    };
    expect(input.actionArgs.signal).toBeInstanceOf(AbortSignal);
  });

  it("denyToolCall noops when no manageToolData", async () => {
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.denyToolCall();
    });
    expect(apiAi.denyToolCall).not.toHaveBeenCalled();
  });

  it("denyToolCall dispatches when there is manageToolData", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    apiAi.denyToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.denyToolCall();
    });
    expect(apiAi.denyToolCall).toHaveBeenCalled();
  });

  it("denyToolCall updates the existing assistant message instead of re-adding it", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    // The resume stream re-emits the SAME assistant message id. With
    // `hasAssistantPlaceholder: true` the runtime must update it in place,
    // never add a duplicate (which crashes assistant-ui's MessageRepository).
    apiAi.denyToolCall.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "ok" },
          messageId: "m1",
        },
        {
          type: "message-end",
          message: { role: "assistant", content: "ok" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.denyToolCall();
    });
    expect(stores.messageState.updateLastMessage).toHaveBeenCalled();
    expect(stores.messageState.addMessage).not.toHaveBeenCalled();
  });

  it("approveToolCall aborts when middleware afterToolResult returns skip", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: {},
    });
    middlewareRunner.isEmpty = false;
    middlewareRunner.runAfterToolResult.mockResolvedValue({ action: "skip" });
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
    expect(stores.messageState.setIsStreamRunning).toHaveBeenCalledWith(false);
    expect(stores.messageState.setIsRequestRunning).toHaveBeenCalledWith(false);
  });

  it("approveToolCall replaces result when middleware returns continue", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: {},
    });
    middlewareRunner.isEmpty = false;
    middlewareRunner.runAfterToolResult.mockResolvedValue({
      action: "continue",
      result: "rewritten",
    });
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ result: "rewritten" })
    );
  });

  it("approveToolCall noops when readToolCall returns null", async () => {
    stores.serversState.manageToolData = {
      threadId: "t1",
      messageId: "m1",
      idx: 0,
      message: { role: "assistant", content: [] },
    };
    readToolCallMock.mockReturnValue(null);
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.approveToolCall(false);
    });
    expect(servers.callTools).not.toHaveBeenCalled();
  });
});

describe("useMessages stream branches", () => {
  it("handles thread-title by claiming and inserting the thread", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "thread-title",
          threadId: "newT",
          title: "Generated",
          profileId: "p2",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(stores.messageState.claimThreadId).toHaveBeenCalledWith("newT");
    expect(stores.threadsState.insertThread).toHaveBeenCalledWith(
      "newT",
      "Generated",
      expect.objectContaining({ profileId: "p2" })
    );
  });

  it("falls back to current profile when thread-title omits profileId", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([{ type: "thread-title", threadId: "t", title: "T" }])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(stores.threadsState.insertThread).toHaveBeenCalledWith(
      "t",
      "T",
      expect.objectContaining({ profileId: "p1" })
    );
  });

  it("calls insertNewMessageToThread when thread already exists", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "tExist";
    stores.threadsState.threads = [{ threadId: "tExist" }] as never;
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(stores.threadsState.insertNewMessageToThread).toHaveBeenCalledWith({
      profileId: "p1",
    });
    expect(apiAi.sendWithStream).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "tExist" })
    );
  });

  it("sends into the active thread even when the history list was never read", async () => {
    // e.g. the host called `switchThread(id)`: the thread's messages are
    // loaded, but `threads` stays empty until the History page asks for it.
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "tExist";
    stores.threadsState.threads = [];
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "follow-up" }],
      } as never);
    });
    expect(stores.threadsState.insertNewMessageToThread).toHaveBeenCalledWith({
      profileId: "p1",
    });
    expect(apiAi.sendWithStream).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "tExist" })
    );
  });

  it("skips chunk when middleware runOnStreamChunk returns skip", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runOnStreamChunk.mockResolvedValue({ action: "skip" });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "x" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    // The user message is added optimistically in `onNew`. The only
    // assistant chunk was skipped by middleware, so no assistant message
    // lands — `addMessage` fires exactly once, for the user turn.
    const chunkCalls = stores.messageState.addMessage.mock.calls;
    expect(chunkCalls).toHaveLength(1);
    expect((chunkCalls[0][0] as { role: string }).role).toBe("user");
    expect(callbacksManager.emit).not.toHaveBeenCalledWith(
      "onStreamStart",
      expect.any(Object)
    );
  });

  it("replaces chunk when middleware runOnStreamChunk returns continue with chunk", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runOnStreamChunk.mockResolvedValue({
      action: "continue",
      chunk: { role: "assistant", content: "rewritten" },
    });
    middlewareRunner.runBeforeDisplay.mockResolvedValue({ action: "continue" });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "raw" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    const calls = stores.messageState.addMessage.mock.calls;
    const assistantCall = calls[calls.length - 1][0] as {
      content: string;
    };
    expect(assistantCall.content).toBe("rewritten");
  });

  it("skips display when beforeDisplay middleware returns skip", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runOnStreamChunk.mockResolvedValue({ action: "continue" });
    middlewareRunner.runBeforeDisplay.mockResolvedValue({ action: "skip" });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "x" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    // The user message is added optimistically in `onNew`; the assistant
    // message is skipped by `beforeDisplay`. So `addMessage` fires exactly
    // once, for the user turn only.
    const displayCalls = stores.messageState.addMessage.mock.calls;
    expect(displayCalls).toHaveLength(1);
    expect((displayCalls[0][0] as { role: string }).role).toBe("user");
  });

  it("rewrites display when beforeDisplay middleware returns continue with message", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runOnStreamChunk.mockResolvedValue({ action: "continue" });
    middlewareRunner.runBeforeDisplay.mockResolvedValue({
      action: "continue",
      message: { role: "assistant", content: "patched" },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-start",
          message: { role: "assistant", content: "raw" },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    const calls = stores.messageState.addMessage.mock.calls;
    const assistantCall = calls[calls.length - 1][0] as { content: string };
    expect(assistantCall.content).toBe("patched");
  });

  it("middleware deny on tool-call-pending triggers denyToolCall and not callTools", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({ action: "deny" });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: {},
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: false,
        },
      ])
    );
    apiAi.denyToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.denyToolCall).toHaveBeenCalled();
    expect(servers.callTools).not.toHaveBeenCalled();
  });

  it("middleware approve on tool-call-pending dispatches without dialog", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({ action: "approve" });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: 1 },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: false,
        },
      ])
    );
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(servers.callTools).toHaveBeenCalled();
    expect(stores.serversState.setManageToolData).not.toHaveBeenCalledWith(
      expect.objectContaining({ idx: 0, threadId: "t1" })
    );
  });

  it("middleware continue with rewritten args patches the dialog message", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({
      action: "continue",
      args: { q: "patched" },
    });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: "raw" },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: false,
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(patchToolCallArgsMock).toHaveBeenCalled();
    expect(stores.serversState.setManageToolData).toHaveBeenCalledWith(
      expect.objectContaining({ args: { q: "patched" } })
    );
  });

  it("sends rewritten args with an auto-allowed system tool's approve", async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({
      action: "continue",
      args: { q: "patched" },
    });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: "raw" },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: true,
          serverExecuted: true,
        },
      ])
    );
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(servers.callTools).not.toHaveBeenCalled();
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ args: { q: "patched" }, result: undefined })
    );
  });

  it("sends rewritten args with an auto-allowed local tool's approve", async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({
      action: "continue",
      args: { q: "patched" },
    });
    middlewareRunner.runAfterToolResult.mockResolvedValue({
      action: "continue",
    });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: "raw" },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: true,
        },
      ])
    );
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(servers.callTools).toHaveBeenCalledWith("type_search", "search", {
      q: "patched",
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ args: { q: "patched" } })
    );
  });

  it("sends no args with the approve when the middleware left them alone", async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({
      action: "continue",
    });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: { q: "raw" },
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: true,
          serverExecuted: true,
        },
      ])
    );
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalled();
    expect(apiAi.approveToolCall.mock.calls[0][0]).not.toHaveProperty("args");
  });

  it("auto-allowed tool-call aborts when afterToolResult middleware returns skip", async () => {
    stores.profilesState.chatProfile = profile;
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeToolCall.mockResolvedValue({
      action: "continue",
    });
    middlewareRunner.runAfterToolResult.mockResolvedValue({ action: "skip" });
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: "search",
      args: {},
    });
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "tool-call-pending",
          message: { role: "assistant", content: [] },
          idx: 0,
          messageId: "m1",
          threadId: "t1",
          autoAllow: true,
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
  });

  it("emits onStreamError on terminal incomplete status", async () => {
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(
      arr([
        {
          type: "message-end",
          message: {
            role: "assistant",
            content: "x",
            status: { type: "incomplete", reason: "length", error: "trunc" },
          },
          messageId: "m1",
        },
      ])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: expect.objectContaining({ reason: "length" }),
      })
    );
  });
});

describe("useMessages.regenerate", () => {
  it("no-ops when no current profile", async () => {
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });
    expect(apiAi.regenerateStream).not.toHaveBeenCalled();
    expect(stores.messageState.truncateMessagesAfter).not.toHaveBeenCalled();
  });

  it("no-ops when there is no active threadId", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "";
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });
    expect(apiAi.regenerateStream).not.toHaveBeenCalled();
  });

  it("no-ops when stream is already running", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.isStreamRunning = true;
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });
    expect(apiAi.regenerateStream).not.toHaveBeenCalled();
  });

  it("no-ops when parent id is not a user message", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "ok" }] },
    ];
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      // "a1" points to the assistant reply, not a user message
      await result.current.regenerate("a1");
    });
    expect(apiAi.regenerateStream).not.toHaveBeenCalled();
  });

  it("no-ops when parent id is not found", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("does-not-exist");
    });
    expect(apiAi.regenerateStream).not.toHaveBeenCalled();
    expect(stores.messageState.truncateMessagesAfter).not.toHaveBeenCalled();
  });

  it("truncates after parent and calls api.ai.regenerateStream", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "old" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    expect(stores.messageState.truncateMessagesAfter).toHaveBeenCalledWith(0);
    expect(apiAi.regenerateStream).toHaveBeenCalledTimes(1);
    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg).toMatchObject({ threadId: "t1" });
    expect(arg.actionArgs).toBeDefined();
    expect(arg.actionArgs.signal).toBeInstanceOf(AbortSignal);
  });

  it("retrying an errored turn drops the failed reply and appends nothing", async () => {
    // What the error box's Retry button does: the failed assistant turn is
    // truncated away and the round replays from the stored user message, so
    // no second copy of it is sent.
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
      {
        id: "a1",
        role: "assistant",
        content: [],
        status: {
          type: "incomplete",
          reason: "error",
          error: { code: "network", message: "fetch failed" },
        },
      },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    // Index 0 keeps the user message and discards the errored reply.
    expect(stores.messageState.truncateMessagesAfter).toHaveBeenCalledWith(0);
    expect(apiAi.regenerateStream).toHaveBeenCalledTimes(1);
    // The composer path is what appends; retry must not go through it.
    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
    expect(stores.messageState.addMessage).not.toHaveBeenCalled();
  });

  it("names the turn to re-roll so an older reply does not re-roll the newest", async () => {
    // Two complete rounds. Regenerating the FIRST one must tell the
    // engine which turn it is: the engine otherwise re-reads storage and
    // falls back to the last user message, re-rolling the wrong reply.
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "one" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "r1" }] },
      { id: "u2", role: "user", content: [{ type: "text", text: "two" }] },
      { id: "a2", role: "assistant", content: [{ type: "text", text: "r2" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    expect(stores.messageState.truncateMessagesAfter).toHaveBeenCalledWith(0);
    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.messageId).toBe("u1");
    // Positional fallback for ids storage never saw (optimistic sends).
    expect(arg.keepCount).toBe(1);
    // The pre-truncation thread length that count was derived from, so
    // the engine can reject the index if storage has since moved on.
    expect(arg.expectedLength).toBe(4);
  });

  it("omits keepCount while older pages are unloaded", async () => {
    // With a partial window the store index is not the thread index, so
    // the count would point at the wrong turn — only the id is sound.
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.hasMoreOlderMessages = true;
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "old" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.messageId).toBe("u1");
    expect(arg.keepCount).toBeUndefined();
    expect(arg.expectedLength).toBeUndefined();
  });

  it("forwards extendedThinking, tools, and systemPrompt via actionArgs", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.profilesState.extendedThinking = true;
    stores.profilesState.reasoningLevel = "high";
    stores.serversState.tools = [{ name: "foo" }];
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.actionArgs.isReasoning).toBe(true);
    expect(arg.actionArgs.reasoningLevel).toBe("high");
    expect(arg.actionArgs.tools).toEqual([
      { name: "foo" },
      ASK_USER_TOOL_DEFINITION,
    ]);
    // No room connected: the field is absent, not an empty object.
    expect(arg.actionArgs.contextRooms).toBeUndefined();
    expect(arg.actionArgs.knowledgeRooms).toBeUndefined();
  });

  it("reads the servers and the depth before the round and takes the depth the read sets", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    // The read lands the depth in the store; the round must send that, not
    // the value rendered before the read.
    stores.profilesState.ensureReasoningLevel.mockImplementationOnce(
      async () => {
        stores.profilesState.extendedThinking = true;
        stores.profilesState.reasoningLevel = "max";
      }
    );
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    expect(stores.serversState.ensureServers).toHaveBeenCalledTimes(1);
    expect(stores.profilesState.ensureReasoningLevel).toHaveBeenCalledTimes(1);
    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.actionArgs.isReasoning).toBe(true);
    expect(arg.actionArgs.reasoningLevel).toBe("max");
  });

  it("names the connected room and ships its enabled skills in actionArgs", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.cloudsState.selectedContextFolders = [
      { cloud: "nct2.onlyoffice.com", room: { id: "r1", name: "Vacations" } },
    ];
    const tag = { cloud: "nct2.onlyoffice.com", roomId: "r1" };
    stores.cloudsState.roomSkills = [
      { id: "s1", name: "Summaries", description: "How to summarise.", ...tag },
      { id: "s2", name: "Emails", description: "House style.", ...tag },
    ];
    stores.cloudsState.disabledSkillIds = ["s2"];
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.actionArgs.contextRooms).toEqual([
      {
        cloud: "nct2.onlyoffice.com",
        id: "r1",
        skills: [
          { id: "s1", name: "Summaries", description: "How to summarise." },
        ],
      },
    ]);
    // Without the host's opt-in the room only contributes its skills; the
    // round keeps the configured scope so local tool prefs stay reachable.
    expect(arg.contextEntityId).toBeUndefined();
  });

  it("scopes the round to the host's contextEntityId while no room is connected", async () => {
    widgetConfig.contextEntityId = "agent-ctx";
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    expect(apiAi.regenerateStream.mock.calls[0][0].contextEntityId).toBe(
      "agent-ctx"
    );
  });

  it("ships one entry per connected room, each with its own enabled skills", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.cloudsState.selectedContextFolders = [
      { cloud: "nct2.onlyoffice.com", room: { id: "r1", name: "Vacations" } },
      { cloud: "nct2.onlyoffice.com", room: { id: "r2", name: "Legal" } },
    ];
    stores.cloudsState.selectedKnowledgeFolders = [
      { cloud: "nct2.onlyoffice.com", room: { id: "k1", name: "Docs" } },
      { cloud: "nct2.onlyoffice.com", room: { id: "k2", name: "Pricing" } },
    ];
    stores.cloudsState.roomSkills = [
      { id: "s1", name: "A", description: "", cloud: "nct2.onlyoffice.com", roomId: "r1" },
      { id: "s2", name: "B", description: "", cloud: "nct2.onlyoffice.com", roomId: "r2" },
      { id: "s3", name: "C", description: "", cloud: "nct2.onlyoffice.com", roomId: "r2" },
    ];
    stores.cloudsState.disabledSkillIds = ["s3"];
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.actionArgs.contextRooms).toEqual([
      {
        cloud: "nct2.onlyoffice.com",
        id: "r1",
        skills: [{ id: "s1", name: "A", description: "" }],
      },
      {
        cloud: "nct2.onlyoffice.com",
        id: "r2",
        skills: [{ id: "s2", name: "B", description: "" }],
      },
    ]);
    expect(arg.actionArgs.knowledgeRooms).toEqual([
      { cloud: "nct2.onlyoffice.com", id: "k1" },
      { cloud: "nct2.onlyoffice.com", id: "k2" },
    ]);
  });

  it("with contextRoomScopesRounds but no room the configured scope stays", async () => {
    widgetConfig.contextEntityId = "agent-ctx";
    widgetConfig.contextRoomScopesRounds = true;
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    expect(apiAi.regenerateStream.mock.calls[0][0].contextEntityId).toBe(
      "agent-ctx"
    );
  });

  it("with contextRoomScopesRounds a connected context folder wins over the room", async () => {
    widgetConfig.contextEntityId = "agent-ctx";
    widgetConfig.contextRoomScopesRounds = true;
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.cloudsState.selectedContextFolders = [
      { cloud: "nct2.onlyoffice.com", room: { id: "r1", name: "Vacations" } },
    ];
    stores.cloudsState.selectedFolderContext = {
      cloud: "nct2.onlyoffice.com",
      room: { id: "f7", name: "Q3 reports" },
    };
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.contextEntityId).toBe("f7");
    expect(arg.actionArgs.folderContext).toEqual({
      cloud: "nct2.onlyoffice.com",
      id: "f7",
    });
    // Every connected folder rides along, the single one as their first.
    expect(arg.actionArgs.folderContexts).toEqual([
      { cloud: "nct2.onlyoffice.com", id: "f7" },
    ]);
    expect(arg.actionArgs.contextRooms?.[0]?.id).toBe("r1");
  });

  it("without contextRoomScopesRounds a connected context folder leaves the scope alone", async () => {
    widgetConfig.contextEntityId = "agent-ctx";
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.cloudsState.selectedFolderContext = {
      cloud: "nct2.onlyoffice.com",
      room: { id: "f7", name: "Q3 reports" },
    };
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.contextEntityId).toBe("agent-ctx");
    expect(arg.actionArgs.folderContext?.id).toBe("f7");
  });

  it("with contextRoomScopesRounds the connected room becomes the round's scope", async () => {
    widgetConfig.contextEntityId = "agent-ctx";
    widgetConfig.contextRoomScopesRounds = true;
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.cloudsState.selectedContextFolders = [
      { cloud: "nct2.onlyoffice.com", room: { id: "r1", name: "Vacations" } },
    ];
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    const arg = apiAi.regenerateStream.mock.calls[0][0];
    expect(arg.contextEntityId).toBe("r1");
    // The thread itself stays where the user is.
    expect(arg.entityId).toBe(widgetConfig.entityId);
  });
});

describe("useMessages thread sync effect", () => {
  it("does not refetch or clear attachments on remount with the same empty thread", () => {
    // Fresh store: the sentinel `null` claim means "nothing synced yet",
    // so the first mount fetches the empty "new chat" thread and clears.
    stores.messageState._currentThreadId = null;
    const first = renderHook(() => useMessages({ isReady: true }));
    expect(stores.messageState.fetchPrevMessages).toHaveBeenCalledWith("");
    expect(stores.attachmentsState.clearAttachmentFiles).toHaveBeenCalledTimes(
      1
    );

    // The real fetchPrevMessages records the claim, including for "".
    stores.messageState._currentThreadId = "";
    first.unmount();
    (
      stores.messageState.fetchPrevMessages as ReturnType<typeof vi.fn>
    ).mockClear();
    stores.attachmentsState.clearAttachmentFiles.mockClear();
    stores.attachmentsState.clearAttachmentImages.mockClear();

    // Remount with the same (empty) thread: composer attachments survive.
    renderHook(() => useMessages({ isReady: true }));
    expect(stores.messageState.fetchPrevMessages).not.toHaveBeenCalled();
    expect(stores.attachmentsState.clearAttachmentFiles).not.toHaveBeenCalled();
    expect(
      stores.attachmentsState.clearAttachmentImages
    ).not.toHaveBeenCalled();
  });

  it("refetches and clears attachments on an actual thread switch", () => {
    stores.messageState._currentThreadId = "";
    stores.threadsState.threadId = "t2";
    renderHook(() => useMessages({ isReady: true }));
    expect(stores.messageState.fetchPrevMessages).toHaveBeenCalledWith("t2");
    expect(stores.attachmentsState.clearAttachmentFiles).toHaveBeenCalledTimes(
      1
    );
  });
});

describe("useMessages orphaned rounds", () => {
  // The active thread changing mid-stream (host re-scope on navigation,
  // sidebar thread switch, explicit new chat) bumps `_streamEpoch` via
  // `orphanStreams`. From that point the round must go silent: keep
  // draining so the engine finishes and persists, but never write into
  // the message list the new thread now owns. Regression: starting an
  // image generation, navigating away and back left the generated
  // assistant message alone inside the fresh empty chat.
  it("stops display writes once the epoch moves, but keeps draining", async () => {
    stores.profilesState.chatProfile = profile;
    let drainedToEnd = false;
    async function* stream() {
      yield {
        type: "message-start",
        message: { role: "assistant", content: "generating…" },
        messageId: "m1",
      };
      // Host re-scopes (e.g. Files → Agents): onSwitchToNewThread runs
      // orphanStreams + claim("") + clearMessages.
      stores.messageState._streamEpoch += 1;
      stores.messageState.isStreamRunning = false;
      stores.messageState.messages = [];
      yield {
        type: "message-delta",
        message: { role: "assistant", content: "the image" },
        messageId: "m1",
      };
      yield {
        type: "message-end",
        message: { role: "assistant", content: "the image, done" },
        messageId: "m1",
      };
      yield {
        type: "thread-title",
        threadId: "t-new",
        title: "Generated image",
      };
      drainedToEnd = true;
    }
    apiAi.sendWithStream.mockReturnValue(stream());

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "draw a cat" }],
      } as never);
    });

    // Only the optimistic user bubble and the pre-switch assistant start
    // ever reached the store — nothing after the epoch moved.
    expect(stores.messageState.addMessage).toHaveBeenCalledTimes(2);
    expect(stores.messageState.updateLastMessage).not.toHaveBeenCalled();
    // The late thread-title must not hijack the new scope's thread list.
    expect(stores.messageState.claimThreadId).not.toHaveBeenCalledWith("t-new");
    expect(stores.threadsState.insertThread).not.toHaveBeenCalled();
    // The stream was still consumed to completion (persistence path).
    expect(drainedToEnd).toBe(true);
  });

  // Regression: on a first send the servers and the thinking depth are
  // read over the network before the stream starts. A thread opened from
  // the history meanwhile took the new chat's reply, because the round
  // read its epoch only after those reads.
  it("orphans a round whose thread changed while the first send was prepared", async () => {
    stores.profilesState.chatProfile = profile;
    stores.serversState.ensureServers.mockImplementationOnce(async () => {
      // The user opens another thread: orphanStreams + its messages.
      stores.messageState._streamEpoch += 1;
      stores.messageState.messages = [];
    });
    async function* stream() {
      yield {
        type: "message-start",
        message: { role: "assistant", content: "reply" },
        messageId: "m1",
      };
      yield {
        type: "message-end",
        message: { role: "assistant", content: "reply, done" },
        messageId: "m1",
      };
      yield { type: "thread-title", threadId: "t-new", title: "New chat" };
    }
    apiAi.sendWithStream.mockReturnValue(stream());

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });

    // The round is still sent, so the engine persists it.
    expect(apiAi.sendWithStream).toHaveBeenCalledTimes(1);
    // Only the optimistic user bubble reached the list; the reply did not.
    expect(stores.messageState.addMessage).toHaveBeenCalledTimes(1);
    expect(stores.messageState.updateLastMessage).not.toHaveBeenCalled();
    expect(stores.messageState.claimThreadId).not.toHaveBeenCalledWith("t-new");
    expect(stores.threadsState.insertThread).not.toHaveBeenCalled();
    // The opened thread is not shown as busy for a round it does not own.
    expect(stores.messageState.setIsStreamRunning).not.toHaveBeenCalled();
    expect(stores.messageState.setIsRequestRunning).not.toHaveBeenCalled();
  });

  it("orphans a regenerated round whose thread changed while it was prepared", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "hi" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "old" }] },
    ];
    let busyCallsAtSwitch = -1;
    stores.serversState.ensureServers.mockImplementationOnce(async () => {
      stores.messageState._streamEpoch += 1;
      stores.messageState.messages = [];
      busyCallsAtSwitch =
        stores.messageState.setIsStreamRunning.mock.calls.length;
    });
    async function* stream() {
      yield {
        type: "message-start",
        message: { role: "assistant", content: "again" },
        messageId: "m2",
      };
      yield {
        type: "message-end",
        message: { role: "assistant", content: "again, done" },
        messageId: "m2",
      };
    }
    apiAi.regenerateStream.mockReturnValue(stream());

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });

    expect(apiAi.regenerateStream).toHaveBeenCalledTimes(1);
    expect(stores.messageState.addMessage).not.toHaveBeenCalled();
    expect(stores.messageState.updateLastMessage).not.toHaveBeenCalled();
    // The click marks the round busy while its own list is still on screen;
    // once the thread changed, the opened thread's flags are left alone.
    expect(busyCallsAtSwitch).toBeGreaterThanOrEqual(0);
    expect(stores.messageState.setIsStreamRunning).toHaveBeenCalledTimes(
      busyCallsAtSwitch
    );
  });

  it("does not clobber the busy flags a newer round owns", async () => {
    stores.profilesState.chatProfile = profile;
    async function* stream() {
      yield {
        type: "message-start",
        message: { role: "assistant", content: "old round" },
        messageId: "m1",
      };
      // Orphaned…
      stores.messageState._streamEpoch += 1;
      stores.messageState.isStreamRunning = false;
      // …and a newer round starts and arms its own state.
      stores.messageState.isStreamRunning = true;
      stores.messageState._abortController = new AbortController();
      stores.messageState.setIsStreamRunning.mockClear();
      stores.messageState.setIsRequestRunning.mockClear();
      stores.messageState.setAbortController.mockClear();
      yield {
        type: "message-end",
        message: { role: "assistant", content: "old round done" },
        messageId: "m1",
      };
    }
    apiAi.sendWithStream.mockReturnValue(stream());

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hello" }],
      } as never);
    });

    // The orphaned round's release must not reset the newer round's
    // flags, nor clear a controller it does not own.
    expect(stores.messageState.setIsStreamRunning).not.toHaveBeenCalledWith(
      false
    );
    expect(stores.messageState.setAbortController).not.toHaveBeenCalledWith(
      undefined
    );
    expect(stores.messageState._abortController).toBeDefined();
  });
});

describe("useMessages delta coalescing", () => {
  // Every store write renders synchronously (Zustand through
  // `useSyncExternalStore`), so applying each delta as it arrived chained
  // the stream loop and its renders into one microtask run that froze the
  // editor while a long reasoning block streamed. Deltas now reach the
  // store at most once per render interval, from a timer.
  const msg = (content: string) => ({ role: "assistant", content });
  const start = { type: "message-start", message: msg(""), messageId: "m1" };
  const delta = (content: string) => ({
    type: "message-delta",
    message: msg(content),
    messageId: "m1",
  });
  const end = (content: string) => ({
    type: "message-end",
    message: msg(content),
    messageId: "m1",
  });

  // Yields `head`, runs `beforeGate`, then waits until the test releases the
  // gate before yielding `tail` — so the store can be checked mid-stream.
  const gatedStream = (
    head: unknown[],
    tail: unknown[],
    beforeGate?: () => void
  ) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    async function* stream() {
      for (const event of head) yield event;
      beforeGate?.();
      await gate;
      for (const event of tail) yield event;
    }
    return { stream: stream(), release };
  };

  const renderedContents = () =>
    stores.messageState.updateLastMessage.mock.calls.map(
      ([m]) => (m as { content?: unknown }).content
    );

  beforeEach(() => {
    vi.useFakeTimers();
    stores.profilesState.chatProfile = profile;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies only the latest of a burst of deltas, once the interval passes", async () => {
    const { stream, release } = gatedStream(
      [start, delta("a"), delta("ab"), delta("abc")],
      [end("abcd")]
    );
    apiAi.sendWithStream.mockReturnValue(stream);
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(stores.messageState.updateLastMessage).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(renderedContents()).toEqual(["abc"]);

    await act(async () => {
      release();
      await sending;
    });
    expect(renderedContents()).toEqual(["abc", "abcd"]);
  });

  it("lands a queued delta before the event that follows it", async () => {
    apiAi.sendWithStream.mockReturnValue(
      arr([start, delta("a"), delta("ab"), end("abc")])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(renderedContents()).toEqual(["ab", "abc"]);

    // Nothing stale is left on the timer to overwrite the final message.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(renderedContents()).toEqual(["ab", "abc"]);
  });

  it("drops a queued delta once the round is orphaned", async () => {
    const { stream, release } = gatedStream(
      [start, delta("a")],
      [end("ab")],
      () => {
        stores.messageState._streamEpoch += 1;
      }
    );
    apiAi.sendWithStream.mockReturnValue(stream);
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(async () => {
      release();
      await sending;
    });
    expect(stores.messageState.updateLastMessage).not.toHaveBeenCalled();
  });

  it("still emits onStreamDelta for every delta", async () => {
    apiAi.sendWithStream.mockReturnValue(
      arr([start, delta("a"), delta("ab"), delta("abc"), end("abcd")])
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    const deltas = callbacksManager.emit.mock.calls
      .filter(([name]) => name === "onStreamDelta")
      .map(
        ([, payload]) =>
          (payload as { message: { content: string } }).message.content
      );
    expect(deltas).toEqual(["a", "ab", "abc", "abcd"]);
  });
});

describe("useMessages ask_user_question", () => {
  const pendingEvent = {
    type: "tool-call-pending",
    message: { role: "assistant", content: [] },
    idx: 0,
    messageId: "m1",
    threadId: "t1",
    // Even an auto-allowed round must stop and wait for the user.
    autoAllow: true,
  };

  it("ships the tool with every send, after the round's own tools", async () => {
    stores.profilesState.chatProfile = profile;
    stores.serversState.tools = [{ name: "foo" }];
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.sendWithStream.mock.calls[0][0].actionArgs.tools).toEqual([
      { name: "foo" },
      ASK_USER_TOOL_DEFINITION,
    ]);
  });

  it("leaves the tool out when the host disables it", async () => {
    widgetConfig.disableAskUserTool = true;
    stores.profilesState.chatProfile = profile;
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(
      apiAi.sendWithStream.mock.calls[0][0].actionArgs.tools
    ).toBeUndefined();
  });

  it("pauses on the question instead of dispatching or opening the dialog", async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: ASK_USER_TOOL,
      toolCallId: "c1",
      args: { questions: ["Copy?"] },
    });
    apiAi.sendWithStream.mockReturnValue(arr([pendingEvent]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(stores.serversState.setPendingQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        messageId: "m1",
        idx: 0,
        toolCallId: "c1",
        // Read off the call once, when the round pauses.
        questions: [{ question: "Copy?", options: [], multiSelect: false }],
      })
    );
    expect(stores.serversState.setManageToolData).not.toHaveBeenCalled();
    expect(servers.callTools).not.toHaveBeenCalled();
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
  });

  const livePending = (threadId = "t1") => ({
    threadId,
    messageId: "m1",
    idx: 0,
    toolCallId: "c1",
    questions: [
      { question: "Which document?", options: [], multiSelect: false },
      { question: "Copy?", options: [], multiSelect: false },
    ],
    message: { role: "assistant", content: [] },
  });

  it("answers a call it cannot show with an error and resumes", async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: ASK_USER_TOOL,
      toolCallId: "c1",
      args: { questions: ["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"] },
    });
    apiAi.sendWithStream.mockReturnValue(arr([pendingEvent]));
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(stores.serversState.setPendingQuestion).not.toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: "c1" })
    );
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        messageId: "m1",
        idx: 0,
        result: {
          error: expect.stringContaining("at most 4"),
        },
      })
    );
  });

  it("stops resuming after the model keeps sending a call it cannot show", async () => {
    stores.messageState.isStreamRunning = true;
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: ASK_USER_TOOL,
      toolCallId: "c1",
      args: { questions: ["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"] },
    });
    apiAi.sendWithStream.mockReturnValue(arr([pendingEvent]));
    // Every resume comes back with the same malformed call.
    apiAi.approveToolCall.mockImplementation(() => arr([pendingEvent]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledTimes(2);
    // The last error is stored, and no round follows it.
    expect(apiThreads.updateMessage).toHaveBeenCalledTimes(1);
  });

  it("answerQuestion resumes the round with the answer as the result", async () => {
    stores.profilesState.chatProfile = profile;
    stores.messageState._currentThreadId = "t1";
    stores.serversState.pendingQuestion = livePending();
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.answerQuestion([["Report"], ["Work on a copy"]]);
    });
    const expected = {
      answers: [
        { question: "Which document?", answer: ["Report"] },
        { question: "Copy?", answer: ["Work on a copy"] },
      ],
    };
    expect(stores.serversState.pendingQuestion).toBeUndefined();
    expect(patchToolCallResultMock).toHaveBeenCalledWith(
      expect.anything(),
      0,
      expected
    );
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        messageId: "m1",
        idx: 0,
        result: expected,
        profileId: "p1",
      })
    );
    // The engine resumes from the stored message (Bug 84608).
    expect(apiAi.approveToolCall.mock.calls[0][0]).not.toHaveProperty(
      "message"
    );
    expect(servers.callTools).not.toHaveBeenCalled();
    expect(callbacksManager.emit).toHaveBeenCalledWith("onToolCallResult", {
      threadId: "t1",
      toolName: ASK_USER_TOOL,
      result: expected,
    });
  });

  it("answerQuestion(null) stores the skipped result and does not resume", async () => {
    stores.profilesState.chatProfile = profile;
    stores.messageState._currentThreadId = "t1";
    stores.serversState.pendingQuestion = livePending();
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.answerQuestion(null);
    });
    const skipped = expect.objectContaining({ skipped: true });
    expect(patchToolCallResultMock).toHaveBeenCalledWith(
      expect.anything(),
      0,
      skipped
    );
    expect(apiThreads.updateMessage).toHaveBeenCalledWith(
      "m1",
      expect.anything()
    );
    // No extra round: the model waits for the user's next message.
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onToolCallResult",
      expect.objectContaining({ toolName: ASK_USER_TOOL, result: skipped })
    );
  });

  it("an answer given while the paused round drains its title keeps its own Stop and busy state", async () => {
    // A first send pauses on the question, then waits for the new thread's
    // title. The user answers in that window: the answer's round must not
    // share the paused round's controller, or the tail's release clears
    // it and the busy flags in the middle of the answer's round.
    const ticks = async () => {
      for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
    };
    stores.messageState.isStreamRunning = true;
    stores.messageState._currentThreadId = "t1";
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: ASK_USER_TOOL,
      toolCallId: "c1",
      args: { questions: ["Copy?"] },
    });
    let releaseTitle = () => {};
    const titleGate = new Promise<void>((r) => (releaseTitle = r));
    apiAi.sendWithStream.mockReturnValue(
      (async function* () {
        yield pendingEvent;
        await titleGate;
        yield { type: "thread-title", threadId: "t1", title: "Copies" };
      })()
    );
    let endAnswerRound = () => {};
    const answerGate = new Promise<void>((r) => (endAnswerRound = r));
    apiAi.approveToolCall.mockReturnValue(
      (async function* () {
        await answerGate;
        yield* [];
      })()
    );
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let sent: Promise<void> = Promise.resolve();
    await act(async () => {
      sent = result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
      await ticks();
    });
    expect(stores.serversState.pendingQuestion).toBeDefined();
    const pausedSignal = stores.messageState._abortController?.signal;

    let answered: Promise<void> = Promise.resolve();
    await act(async () => {
      answered = result.current.answerQuestion([["Yes"]]);
      await ticks();
    });
    const answerSignal =
      apiAi.approveToolCall.mock.calls[0][0].actionArgs.signal;
    expect(answerSignal).not.toBe(pausedSignal);
    const flagCallsBeforeTail =
      stores.messageState.setIsStreamRunning.mock.calls.length;

    // The paused round drains its title in the middle of the answer's round.
    await act(async () => {
      releaseTitle();
      await sent;
    });
    expect(
      stores.messageState.setIsStreamRunning.mock.calls.slice(
        flagCallsBeforeTail
      )
    ).not.toContainEqual([false]);
    expect(stores.messageState._abortController?.signal).toBe(answerSignal);

    // The answer's round ends and releases what is its own.
    await act(async () => {
      endAnswerRound();
      await answered;
    });
    expect(stores.messageState.setIsStreamRunning).toHaveBeenLastCalledWith(
      false
    );
    expect(stores.messageState._abortController).toBeUndefined();
  });

  it("answerQuestion(null) closes every question the turn asked", async () => {
    stores.profilesState.chatProfile = profile;
    stores.messageState._currentThreadId = "t1";
    const call = (toolCallId: string, toolName = ASK_USER_TOOL) => ({
      type: "tool-call",
      toolCallId,
      toolName,
      args: { questions: ["Copy?"] },
    });
    stores.serversState.pendingQuestion = {
      ...livePending(),
      message: {
        role: "assistant",
        content: [call("c1"), call("c2"), call("c3", "search")],
      },
    };
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.answerQuestion(null);
    });
    // Both question calls get the closed result in storage; the other
    // tool's call is left alone.
    const storedPatches = patchToolCallResultMock.mock.calls.filter(
      ([, , value]) => typeof value === "string"
    );
    expect(storedPatches.map(([, idx]) => idx)).toEqual([0, 1]);
    expect(apiThreads.updateMessage).toHaveBeenCalledTimes(1);
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
  });

  it("answerQuestion(null) stores the skipped result as a string", async () => {
    // Nothing resumes, so `resumeChat` never serializes it: the widget
    // stores it in the form every resumed result is stored in.
    recordPatchedResults();
    stores.profilesState.chatProfile = profile;
    stores.messageState._currentThreadId = "t1";
    stores.serversState.pendingQuestion = livePending();
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.answerQuestion(null);
    });
    const [, stored] = apiThreads.updateMessage.mock.calls[0];
    expect(typeof stored.patchedWith).toBe("string");
    expect(JSON.parse(stored.patchedWith)).toMatchObject({ skipped: true });
  });

  it("stores the error for a call it cannot show as a string after Stop", async () => {
    recordPatchedResults();
    stores.messageState.isStreamRunning = false;
    stores.profilesState.chatProfile = profile;
    readToolCallMock.mockReturnValue({
      type: "tool-call",
      toolName: ASK_USER_TOOL,
      toolCallId: "c1",
      args: { questions: ["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"] },
    });
    apiAi.sendWithStream.mockReturnValue(arr([pendingEvent]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "hi" }],
      } as never);
    });
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
    expect(apiThreads.updateMessage).toHaveBeenCalledTimes(1);
    const [messageId, stored] = apiThreads.updateMessage.mock.calls[0];
    expect(messageId).toBe("m1");
    expect(typeof stored.patchedWith).toBe("string");
    expect(JSON.parse(stored.patchedWith)).toEqual({
      error: expect.stringContaining("at most 4"),
    });
  });

  it("answerQuestion answers a call restored from the thread's newest message", async () => {
    stores.profilesState.chatProfile = profile;
    stores.messageState._currentThreadId = "t1";
    const call = {
      type: "tool-call",
      toolName: ASK_USER_TOOL,
      toolCallId: "c7",
      args: { questions: ["Copy?"] },
    };
    stores.messageState.messages = [
      { id: "m7", role: "assistant", content: [call] },
    ];
    readToolCallMock.mockReturnValue(call);
    apiAi.approveToolCall.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.answerQuestion([["Yes"]]);
    });
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        messageId: "m7",
        idx: 0,
        result: { answers: [{ question: "Copy?", answer: ["Yes"] }] },
      })
    );
  });

  it("answerQuestion no-ops without a pending question", async () => {
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.answerQuestion([["x"]]);
    });
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
    expect(apiThreads.updateMessage).not.toHaveBeenCalled();
  });

  it("a new message supersedes an unanswered question of its thread", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t1";
    stores.serversState.pendingQuestion = livePending("t1");
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "just make a copy" }],
      } as never);
    });
    expect(stores.serversState.pendingQuestion).toBeUndefined();
  });

  it("a message in another thread keeps the question waiting", async () => {
    stores.profilesState.chatProfile = profile;
    stores.threadsState.threadId = "t2";
    stores.serversState.pendingQuestion = livePending("t1");
    apiAi.sendWithStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "something else" }],
      } as never);
    });
    expect(stores.serversState.pendingQuestion).toEqual(
      expect.objectContaining({ threadId: "t1" })
    );
  });
});

describe("useMessages interceptSend", () => {
  const send = async (text = "translate it") => {
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text }],
      } as never);
    });
  };

  const pendingHostCall = {
    type: "tool-call-pending",
    message: { id: "a1", role: "assistant", content: [] },
    idx: 0,
    messageId: "a1",
    threadId: "t1",
    autoAllow: true,
    hostCall: true,
  };

  const hostCall = (run: (...args: unknown[]) => Promise<unknown>) => ({
    title: "Translate PDF",
    args: { to: "de" },
    run: vi.fn(run),
    summarize: vi.fn((result: unknown) => ({
      mode: "replace" as const,
      text: `SUM ${String(result)}`,
    })),
  });

  beforeEach(() => {
    stores.profilesState.chatProfile = profile;
    stores.messageState.isStreamRunning = true;
    apiAi.sendWithStream.mockReturnValue(arr([]));
    apiAi.approveToolCall.mockReturnValue(arr([]));
    readToolCallMock.mockReturnValue({
      toolName: "host_call",
      args: { to: "de" },
    });
    recordPatchedResults();
  });

  it("asks the host with the message and hands a passed one to the agent", async () => {
    stores.messageState.messages = [{ id: "m0", role: "user", content: [] }];
    stores.serversState.tools = [{ name: "read_file" }];
    widgetConfig.interceptSend = vi.fn().mockResolvedValue(null);

    await send();

    expect(widgetConfig.interceptSend).toHaveBeenCalledWith({
      threadId: "",
      text: "translate it",
      files: [],
      images: [],
      history: [{ id: "m0", role: "user", content: [] }],
      profileId: "p1",
      signal: expect.any(AbortSignal),
    });
    const input = apiAi.sendWithStream.mock.calls[0][0];
    expect(input.bare).toBeUndefined();
    expect(input.seedCall).toBeUndefined();
    expect(
      input.actionArgs.tools.map((t: { name: string }) => t.name)
    ).toContain("read_file");
  });

  it("hands the message to the agent when the host throws", async () => {
    widgetConfig.interceptSend = vi.fn().mockRejectedValue(new Error("boom"));

    await send();

    expect(apiAi.sendWithStream).toHaveBeenCalledTimes(1);
    expect(apiAi.sendWithStream.mock.calls[0][0].bare).toBeUndefined();
  });

  it("releases the busy state when the agent round fails before its stream", async () => {
    widgetConfig.interceptSend = vi.fn().mockResolvedValue(null);
    stores.serversState.ensureServers.mockRejectedValueOnce(new Error("down"));
    const { result } = renderHook(() => useMessages({ isReady: true }));

    await act(async () => {
      await expect(
        result.current.onNew({
          content: [{ type: "text", text: "hi" }],
        } as never)
      ).rejects.toThrow("down");
    });

    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
    expect(stores.messageState.setIsStreamRunning).toHaveBeenLastCalledWith(
      false
    );
  });

  it("sends a bare round for a reply, without reading the tools", async () => {
    const reply = { mode: "replace" as const, text: "ASK" };
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ reply });

    await send();

    const input = apiAi.sendWithStream.mock.calls[0][0];
    expect(input.bare).toBe(true);
    expect(input.seedCall).toBeUndefined();
    expect(input.actionArgs).toEqual({
      prompt: reply,
      signal: expect.any(AbortSignal),
    });
    expect(stores.serversState.ensureServers).not.toHaveBeenCalled();
    expect(stores.serversState.getUserTools).not.toHaveBeenCalled();
  });

  it("runs the host's call and asks for the closing reply", async () => {
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeSend.mockResolvedValue({ action: "continue" });
    middlewareRunner.runBeforeDisplay.mockResolvedValue({ action: "continue" });
    const call = hostCall(async () => "a.de.pdf");
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ call });
    apiAi.sendWithStream.mockReturnValue(arr([pendingHostCall]));

    await send();

    const input = apiAi.sendWithStream.mock.calls[0][0];
    expect(input.bare).toBe(true);
    // Functions stay in the widget: only the card's data travels.
    expect(input.seedCall).toEqual({
      title: "Translate PDF",
      args: { to: "de" },
    });
    expect(call.run).toHaveBeenCalledWith(
      { to: "de" },
      {
        signal: expect.any(AbortSignal),
        onProgress: expect.any(Function),
        servers,
        api: expect.objectContaining({ ai: apiAi }),
      }
    );
    expect(call.summarize).toHaveBeenCalledWith("a.de.pdf");
    expect(apiAi.approveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        messageId: "a1",
        idx: 0,
        result: "a.de.pdf",
        bare: true,
        profileId: "p1",
        actionArgs: {
          prompt: { mode: "replace", text: "SUM a.de.pdf" },
          signal: expect.any(AbortSignal),
        },
      })
    );
    // No tool middleware, no approval dialog, no server lookup.
    expect(middlewareRunner.runBeforeToolCall).not.toHaveBeenCalled();
    expect(middlewareRunner.runAfterToolResult).not.toHaveBeenCalled();
    expect(stores.serversState.setManageToolData).not.toHaveBeenCalled();
    expect(servers.getServerType).not.toHaveBeenCalled();
    expect(callbacksManager.emit).toHaveBeenCalledWith("onToolCallResult", {
      threadId: "t1",
      toolName: "host_call",
      result: "a.de.pdf",
    });
  });

  it("draws the call's progress when progress is on", async () => {
    widgetConfig.toolProgress = true;
    stores.messageState.messages = [];
    const call = hostCall(async (_args, ctx) => {
      (ctx as { onProgress: (p: unknown) => void }).onProgress({
        progress: 1,
        message: "Page 1",
      });
      return "ok";
    });
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ call });
    apiAi.sendWithStream.mockReturnValue(arr([pendingHostCall]));
    stores.messageState.addMessage.mockImplementation((m: unknown) => {
      stores.messageState.messages = [...stores.messageState.messages, m];
    });

    await send();
    stores.messageState.addMessage.mockReset();

    expect(patchToolCallProgressMock).toHaveBeenCalledWith(
      pendingHostCall.message,
      0,
      [{ progress: 1, message: "Page 1" }]
    );
  });

  it("ends the round with an error when the call throws", async () => {
    const call = hostCall(async () => {
      throw new Error("no such file");
    });
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ call });
    apiAi.sendWithStream.mockReturnValue(arr([pendingHostCall]));

    await send();

    expect(call.summarize).not.toHaveBeenCalled();
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
    expect(apiThreads.updateMessage).toHaveBeenCalledWith(
      "a1",
      expect.objectContaining({
        patchedWith: JSON.stringify({ error: "no such file" }),
        status: expect.objectContaining({
          type: "incomplete",
          reason: "error",
          error: expect.objectContaining({ message: "no such file" }),
        }),
      })
    );
    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: expect.objectContaining({ reason: "error" }),
      })
    );
  });

  it("stores the result and asks no model when stopped during the call", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const call = hostCall(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ call });
    apiAi.sendWithStream.mockReturnValue(arr([pendingHostCall]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      const round = result.current.onNew({
        content: [{ type: "text", text: "translate it" }],
      } as never);
      await vi.waitFor(() => expect(call.run).toHaveBeenCalled());
      // What `stopMessage` does.
      stores.messageState._abortController?.abort();
      stores.messageState.isStreamRunning = false;
      finish({ cancelled: true });
      await round;
    });

    expect(call.summarize).not.toHaveBeenCalled();
    expect(apiAi.approveToolCall).not.toHaveBeenCalled();
    expect(apiThreads.updateMessage).toHaveBeenCalledWith(
      "a1",
      expect.objectContaining({
        patchedWith: JSON.stringify({ cancelled: true }),
      })
    );
    // Stored as stopped, as the screen shows it.
    expect(apiThreads.updateMessage.mock.calls[0][1].status).toEqual({
      type: "incomplete",
      reason: "cancelled",
    });
  });

  it("requests nothing when stopped while the host decides", async () => {
    let decide: (value: unknown) => void = () => undefined;
    widgetConfig.interceptSend = vi.fn(
      () =>
        new Promise((resolve) => {
          decide = resolve;
        })
    );

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      const round = result.current.onNew({
        content: [{ type: "text", text: "translate it" }],
      } as never);
      await vi.waitFor(() =>
        expect(widgetConfig.interceptSend).toHaveBeenCalled()
      );
      // Stop is already armed and the composer is busy.
      expect(stores.messageState.setIsStreamRunning).toHaveBeenCalledWith(true);
      stores.messageState._abortController?.abort();
      decide({ reply: { mode: "replace", text: "ASK" } });
      await round;
    });

    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
    expect(stores.serversState.getUserTools).not.toHaveBeenCalled();
  });

  it("marks the message it leaves on screen as unsent", async () => {
    let decide: (value: unknown) => void = () => undefined;
    widgetConfig.interceptSend = vi.fn(
      () =>
        new Promise((resolve) => {
          decide = resolve;
        })
    );

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      const round = result.current.onNew({
        content: [{ type: "text", text: "translate it" }],
      } as never);
      await vi.waitFor(() =>
        expect(widgetConfig.interceptSend).toHaveBeenCalled()
      );
      stores.messageState._abortController?.abort();
      decide(null);
      await round;
    });

    const [id, unsent] = stores.messageState.reconcileMessage.mock.calls[0];
    expect(unsent).toMatchObject({
      id,
      role: "user",
      metadata: { custom: { unsent: true } },
    });
  });

  it("counts an unsent message out of what a regenerate tells the engine", async () => {
    const unsent = {
      id: "u2",
      role: "user",
      content: [{ type: "text", text: "2" }],
      metadata: { custom: { unsent: true } },
    };
    // Storage holds u1, a1, u3, a3; the screen also shows the unsent one.
    stores.threadsState.threadId = "t1";
    stores.messageState.isStreamRunning = false;
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "1" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "a" }] },
      unsent,
      { id: "u3", role: "user", content: [{ type: "text", text: "3" }] },
      { id: "a3", role: "assistant", content: [{ type: "text", text: "c" }] },
    ];
    apiAi.regenerateStream.mockReturnValue(arr([]));
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u3");
    });

    expect(apiAi.regenerateStream.mock.calls[0][0]).toMatchObject({
      keepCount: 3,
      expectedLength: 4,
    });
  });

  it("starts no round when stopped while the tools are read", async () => {
    widgetConfig.interceptSend = vi.fn().mockResolvedValue(null);
    stores.serversState.getUserTools.mockImplementationOnce(async () => {
      stores.messageState._abortController?.abort();
      return [];
    });

    await send();

    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
    expect(stores.messageState.reconcileMessage).toHaveBeenCalledTimes(1);
  });

  it("takes an answer that is no object for a pass", async () => {
    widgetConfig.interceptSend = vi.fn().mockResolvedValue(true);

    await send();

    expect(apiAi.sendWithStream).toHaveBeenCalledTimes(1);
    expect(apiAi.sendWithStream.mock.calls[0][0].bare).toBeUndefined();
  });

  it("reports a failed call with its message", async () => {
    const call = hostCall(async () => {
      throw new Error("no such file");
    });
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ call });
    apiAi.sendWithStream.mockReturnValue(arr([pendingHostCall]));

    await send();

    expect(callbacksManager.emit).toHaveBeenCalledWith(
      "onStreamError",
      expect.objectContaining({
        error: expect.objectContaining({ message: "no such file" }),
      })
    );
  });

  it("leaves a newer round's message alone when the call returns late", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const call = hostCall(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    widgetConfig.interceptSend = vi.fn().mockResolvedValue({ call });
    apiAi.sendWithStream.mockReturnValue(arr([pendingHostCall]));

    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      const round = result.current.onNew({
        content: [{ type: "text", text: "translate it" }],
      } as never);
      await vi.waitFor(() => expect(call.run).toHaveBeenCalled());
      stores.messageState._abortController?.abort();
      stores.messageState.isStreamRunning = false;
      // A newer round of the same thread put its message last.
      stores.messageState.messages = [
        { id: "u9", role: "user", content: [{ type: "text", text: "next" }] },
      ];
      stores.messageState.updateLastMessage.mockClear();
      finish("late");
      await round;
    });

    expect(stores.messageState.updateLastMessage).not.toHaveBeenCalled();
    // The result still reaches storage.
    expect(apiThreads.updateMessage).toHaveBeenCalledWith(
      "a1",
      expect.objectContaining({ patchedWith: "late" })
    );
  });

  it("is not asked about a message beforeSend blocked", async () => {
    middlewareRunner.isEmpty = false;
    middlewareRunner.runBeforeSend.mockResolvedValue({ action: "block" });
    widgetConfig.interceptSend = vi.fn().mockResolvedValue(null);

    await send();

    expect(widgetConfig.interceptSend).not.toHaveBeenCalled();
    expect(apiAi.sendWithStream).not.toHaveBeenCalled();
  });
});
