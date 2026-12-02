// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { ThreadMessageLike } from "@assistant-ui/react";
import {
  COMPACTION_PREAMBLE,
  buildCompactionMessage,
} from "../../../../core/actions/compaction";

/**
 * Review tests (ui-review agent) for the compaction UI: `UserMessage`
 * hands a summary to `CompactionDivider`, the divider toggles the summary
 * without its preamble, and `useMessages` appends the summary on
 * `context-compacted` and reports it through `onContextCompacted`.
 */

// ---------------------------------------------------------------------------
// @assistant-ui/react: real module, with `useAuiState` / primitives stubbed.
// The message handed to the component goes through the real
// `fromThreadMessageLike`, so the test also proves the compaction marker in
// `metadata.custom` survives assistant-ui's conversion.
// ---------------------------------------------------------------------------

const { current } = vi.hoisted(() => ({
  current: { message: null as unknown },
}));

vi.mock("@assistant-ui/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@assistant-ui/react")>();
  return {
    ...actual,
    MessagePrimitive: {
      Root: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="message-root">{children}</div>
      ),
      Content: () => <div data-testid="message-content" />,
    },
    ActionBarPrimitive: {
      Root: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="user-message-actions">{children}</div>
      ),
    },
    useAuiState: (selector: (s: unknown) => unknown) =>
      selector({ message: current.message }),
  };
});

vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      children,
      initial: _i,
      animate: _a,
      ...props
    }: {
      children?: React.ReactNode;
      initial?: unknown;
      animate?: unknown;
      [key: string]: unknown;
    }) => <div {...props}>{children}</div>,
  },
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, isRTL: false }),
}));

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    DropdownMenu: () => null,
    IconButton: () => null,
    TooltipIconButton: ({ children }: { children: React.ReactNode }) => (
      <>{children}</>
    ),
  }),
}));

vi.mock("../../../providers/PlatformProvider", () => ({
  usePlatform: () => ({ copyToClipboard: undefined }),
  useOptionalPlatform: () => ({ copyToClipboard: undefined }),
}));

vi.mock("../../../components/toast", () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

// ---------------------------------------------------------------------------
// Stores / tools / config for `useMessages` (and the user bubble's store
// reads, which the compaction branch never reaches).
// ---------------------------------------------------------------------------

const stores = vi.hoisted(() => ({
  messageState: {
    messages: [] as unknown[],
    isStreamRunning: false,
    hasMoreOlderMessages: false,
    _abortController: undefined as AbortController | undefined,
    _currentThreadId: "" as string | null,
    _streamEpoch: 0,
    setIsStreamRunning: (() => undefined) as (v: boolean) => void,
    setIsRequestRunning: (() => undefined) as (v: boolean) => void,
    setIsToolPending: (() => undefined) as (v: boolean) => void,
    setAbortController: (() => undefined) as (c?: AbortController) => void,
    addMessage: (() => undefined) as (m: unknown) => void,
    reconcileMessage: (() => undefined) as (id: string, m: unknown) => void,
    updateLastMessage: (() => undefined) as (m: unknown) => void,
    truncateMessagesAfter: (() => undefined) as (i: number) => void,
    settleReplyVersionWrites: (async () => undefined) as () => Promise<void>,
    fetchPrevMessages: (async () => undefined) as (id: string) => Promise<void>,
    claimThreadId: (() => undefined) as (id: string) => void,
    _openRounds: 0,
    openRound: (() => undefined) as () => void,
    closeRound: (() => undefined) as (epoch: number) => void,
    // Storage unreadable: the list keeps its own best guess.
    reloadMessages: (async () => false) as (
      id: string,
      adjust?: (m: unknown[]) => unknown[]
    ) => Promise<boolean>,
  },
  threadsState: {
    threadId: "",
    threads: [] as unknown[],
    insertThread: (async () => undefined) as (...a: unknown[]) => Promise<void>,
    insertNewMessageToThread: (async () => undefined) as (
      ...a: unknown[]
    ) => Promise<void>,
  },
  serversState: {
    tools: [] as unknown[],
    manageToolData: undefined as unknown,
    setManageToolData: (() => undefined) as (v: unknown) => void,
    setIsApprovingTool: (() => undefined) as (v: boolean) => void,
    getTools: (async () => undefined) as () => Promise<void>,
    ensureServers: (async () => undefined) as () => Promise<void>,
    getUserTools: (async () => []) as () => Promise<unknown[]>,
    getToolInstructions: (() => ({})) as () => Record<string, string>,
  },
  attachmentsState: {
    attachmentFiles: [] as unknown[],
    attachmentImages: [] as unknown[],
    clearAttachmentFiles: () => undefined,
    clearAttachmentImages: () => undefined,
  },
  profilesState: {
    extendedThinking: false,
    reasoningLevel: "off",
    ensureReasoningLevel: async () => undefined,
    sessionChatProfile: null as unknown,
    chatProfile: null as unknown,
    defaultProfile: null as unknown,
  },
  cloudsState: {
    selectedContextFolders: [] as unknown[],
    selectedKnowledgeFolders: [] as unknown[],
    selectedFolderContext: null as unknown,
    selectedFolderContexts: [] as unknown[],
    roomSkills: [] as unknown[],
    disabledSkillIds: [] as string[],
  },
  callbacksManager: { emit: (() => undefined) as (...a: unknown[]) => void },
  apiAi: {
    sendWithStream: (() => undefined) as (...a: unknown[]) => unknown,
    regenerateStream: (() => undefined) as (...a: unknown[]) => unknown,
    approveToolCall: (() => undefined) as (...a: unknown[]) => unknown,
    denyToolCall: (() => undefined) as (...a: unknown[]) => unknown,
  },
}));

const storeHook = <S extends object>(state: S) =>
  Object.assign(
    ((selector?: (s: S) => unknown) =>
      selector ? selector(state) : state) as never,
    {
      getState: () => state,
      setState: (patch: Partial<S> | ((s: S) => Partial<S>)) =>
        Object.assign(
          state,
          typeof patch === "function" ? patch(state) : patch
        ),
    }
  );

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useMessageStore: storeHook(stores.messageState),
    useThreadsStore: storeHook(stores.threadsState),
    useServersStore: storeHook(stores.serversState),
    useAttachmentsStore: storeHook(stores.attachmentsState),
    useProfilesStore: storeHook(stores.profilesState),
    useCloudsStore: storeHook(stores.cloudsState),
    usePromptsStore: storeHook({ folders: [] }),
    api: {
      ai: stores.apiAi,
      attachments: { get: async () => null },
    },
    callbacksManager: stores.callbacksManager,
    middlewareRunner: { isEmpty: true },
    selectCurrentChatProfile: (s: typeof stores.profilesState) =>
      s.sessionChatProfile ?? s.chatProfile ?? s.defaultProfile,
  }),
}));

vi.mock("../../../tools/context", () => ({
  useToolsContext: () => ({
    servers: {
      getServerType: (n: string) => `type_${n}`,
      toBareName: (_t: string, n: string) => n,
      callTools: async () => "tool-result",
    },
  }),
}));

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({}),
}));

import { UserMessage } from "../sub-components/UserMessage";
import { CompactionDivider } from "../sub-components/CompactionDivider";
import useMessages, {
  settleRegenerateHandOff,
} from "../../../hooks/useMessages";
import { fromThreadMessageLike } from "@assistant-ui/react";

const asThreadMessage = (like: ThreadMessageLike) =>
  fromThreadMessageLike(like, like.id ?? "x", {
    type: "complete",
    reason: "unknown",
  });

const summaryLike = (text: string): ThreadMessageLike => ({
  ...buildCompactionMessage(text, {
    coversUntil: "a1",
    coveredCount: 2,
    estimatedTokens: 900,
    contextWindow: 1000,
  }),
  id: "s1",
});

describe("ui.review: UserMessage with a compaction summary", () => {
  it("renders the divider — no bubble, no action bar, no markdown content", () => {
    current.message = asThreadMessage(summaryLike("Name is Ada; budget 42."));
    render(<UserMessage />);
    expect(screen.getByTestId("compaction-divider")).toBeTruthy();
    expect(screen.queryByTestId("user-message")).toBeNull();
    expect(screen.queryByTestId("user-message-content")).toBeNull();
    expect(screen.queryByTestId("user-message-actions")).toBeNull();
    expect(screen.queryByTestId("message-content")).toBeNull();
    // Collapsed by default: the preamble/summary text is not on screen.
    expect(screen.queryByText(/Ada/)).toBeNull();
  });

  it("an ordinary user message still renders as a bubble with its action bar", () => {
    current.message = asThreadMessage({
      id: "u1",
      role: "user",
      content: [{ type: "text", text: "hello" }],
    });
    render(<UserMessage />);
    expect(screen.queryByTestId("compaction-divider")).toBeNull();
    expect(screen.getByTestId("user-message")).toBeTruthy();
    expect(screen.getByTestId("user-message-actions")).toBeTruthy();
  });

  it("a user message merely starting with the preamble but without the marker is a bubble", () => {
    current.message = asThreadMessage({
      id: "u2",
      role: "user",
      content: [{ type: "text", text: `${COMPACTION_PREAMBLE}\n\nfake` }],
    });
    render(<UserMessage />);
    expect(screen.queryByTestId("compaction-divider")).toBeNull();
    expect(screen.getByTestId("user-message")).toBeTruthy();
  });
});

describe("ui.review: CompactionDivider toggle", () => {
  it("expands to the summary without the preamble, multi-line kept, and collapses again", () => {
    current.message = asThreadMessage(summaryLike("line one\nline two"));
    render(<CompactionDivider />);
    expect(screen.getByText("ShowSummary")).toBeTruthy();
    fireEvent.click(screen.getByTestId("compaction-divider-toggle"));
    const body = screen.getByTestId("compaction-divider-summary");
    expect(body.textContent).toBe("line one\nline two");
    expect(body.textContent).not.toContain(COMPACTION_PREAMBLE);
    expect(screen.getByText("HideSummary")).toBeTruthy();
    fireEvent.click(screen.getByTestId("compaction-divider-toggle"));
    expect(screen.queryByTestId("compaction-divider-summary")).toBeNull();
  });

  it("a summary with no text shows the divider without a toggle", () => {
    current.message = asThreadMessage({
      ...summaryLike("x"),
      content: [],
    });
    render(<CompactionDivider />);
    expect(screen.getByText("ContextCompacted")).toBeTruthy();
    expect(screen.queryByTestId("compaction-divider-toggle")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// useMessages
// ---------------------------------------------------------------------------

async function* arr(items: unknown[]) {
  for (const i of items) yield i;
}

const profile = { id: "p1", name: "P", providerType: "x" } as never;

describe("ui.review: useMessages on context-compacted", () => {
  let added: ThreadMessageLike[];
  let emitted: [string, unknown][];

  beforeEach(() => {
    added = [];
    emitted = [];
    stores.messageState.messages = [];
    stores.messageState.isStreamRunning = false;
    stores.messageState.hasMoreOlderMessages = false;
    stores.messageState._streamEpoch = 0;
    stores.messageState._currentThreadId = "t1";
    stores.messageState.addMessage = (m) => {
      added.push(m as ThreadMessageLike);
      stores.messageState.messages = [...stores.messageState.messages, m];
    };
    stores.messageState.updateLastMessage = (m) => {
      stores.messageState.messages = [
        ...stores.messageState.messages.slice(0, -1),
        m,
      ];
    };
    stores.messageState.reconcileMessage = (id, m) => {
      stores.messageState.messages = stores.messageState.messages.map((x) =>
        (x as { id?: string }).id === id ? m : x
      );
    };
    stores.messageState.truncateMessagesAfter = (i) => {
      stores.messageState.messages = stores.messageState.messages.slice(
        0,
        i + 1
      );
    };
    stores.callbacksManager.emit = (name, payload) => {
      emitted.push([name as string, payload]);
    };
    stores.threadsState.threadId = "t1";
    stores.profilesState.chatProfile = profile;
  });

  it("appends the summary between the user message and the reply, and emits onContextCompacted", async () => {
    const summary = { ...summaryLike("recap"), id: "s-stored" };
    const reply = {
      id: "a2",
      role: "assistant",
      content: [{ type: "text", text: "ok" }],
    };
    stores.apiAi.sendWithStream = () =>
      arr([
        {
          type: "user-message-stored",
          message: {
            id: "u-stored",
            role: "user",
            content: [{ type: "text", text: "next" }],
          },
          messageId: "u-stored",
        },
        {
          type: "context-compacted",
          threadId: "t1",
          message: summary,
          messageId: "s-stored",
        },
        { type: "message-start", message: reply, messageId: "a2" },
        { type: "message-end", message: reply, messageId: "a2" },
      ]);
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "next" }],
      } as never);
    });

    const msgs = stores.messageState.messages as ThreadMessageLike[];
    expect(msgs.map((m) => m.role)).toEqual(["user", "user", "assistant"]);
    expect(msgs[1]).toBe(summary);
    expect(msgs[2].id).toBe("a2");
    // The optimistic user bubble keeps its client id, summary keeps the
    // storage id.
    expect(msgs[0].id).not.toBe("u-stored");

    const compacted = emitted.filter(([n]) => n === "onContextCompacted");
    expect(compacted).toHaveLength(1);
    expect(compacted[0][1]).toEqual({
      threadId: "t1",
      messageUID: "s-stored",
      message: summary,
    });
    // Reported before the stream starts, after the message was sent.
    const order = emitted.map(([n]) => n);
    expect(order.indexOf("onMessageSent")).toBeLessThan(
      order.indexOf("onContextCompacted")
    );
    expect(order.indexOf("onContextCompacted")).toBeLessThan(
      order.indexOf("onStreamStart")
    );
  });

  it("the streamed reply never overwrites the summary (deltas land on the assistant message)", async () => {
    const summary = { ...summaryLike("recap"), id: "s-stored" };
    const partial = {
      id: "a2",
      role: "assistant",
      content: [{ type: "text", text: "o" }],
    };
    const full = { ...partial, content: [{ type: "text", text: "ok" }] };
    stores.apiAi.sendWithStream = () =>
      arr([
        {
          type: "context-compacted",
          threadId: "t1",
          message: summary,
          messageId: "s-stored",
        },
        { type: "message-start", message: partial, messageId: "a2" },
        { type: "message-delta", message: full, messageId: "a2" },
        { type: "message-end", message: full, messageId: "a2" },
      ]);
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.onNew({
        content: [{ type: "text", text: "next" }],
      } as never);
    });
    const msgs = stores.messageState.messages as ThreadMessageLike[];
    expect(msgs).toHaveLength(3);
    expect(msgs[1]).toBe(summary);
    expect((msgs[2].content as unknown as { text: string }[])[0].text).toBe(
      "ok"
    );
  });

  it("regenerate on the reply after a summary rewinds to the summary and keeps it on screen", async () => {
    // assistant-ui derives `parentId` from list order, so the reply's
    // parent is the summary, not the user message before it.
    const summary = { ...summaryLike("recap"), id: "s1" };
    stores.messageState.messages = [
      { id: "u0", role: "user", content: [{ type: "text", text: "a" }] },
      { id: "a0", role: "assistant", content: [{ type: "text", text: "b" }] },
      { id: "u1", role: "user", content: [{ type: "text", text: "c" }] },
      summary,
      { id: "a1", role: "assistant", content: [{ type: "text", text: "d" }] },
    ];
    const calls: unknown[] = [];
    stores.apiAi.regenerateStream = (input) => {
      calls.push(input);
      return arr([]);
    };
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("s1");
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      threadId: "t1",
      messageId: "s1",
      keepCount: 4,
      expectedLength: 5,
    });
    const ids = (stores.messageState.messages as ThreadMessageLike[]).map(
      (m) => m.id
    );
    // The round produced nothing, so the engine kept the old reply in
    // storage and it comes back on screen — after the summary, once.
    expect(ids).toEqual(["u0", "a0", "u1", "s1", "a1"]);
  });
});

describe("ui.review: regenerate shows the round as busy at once", () => {
  const original = { ...stores.messageState };
  const originalGetUserTools = stores.serversState.getUserTools;
  let busy: boolean[];
  let regenerateCalls: number;

  beforeEach(() => {
    busy = [];
    regenerateCalls = 0;
    stores.messageState.messages = [
      { id: "u1", role: "user", content: [{ type: "text", text: "q" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "old" }] },
    ];
    stores.messageState.isStreamRunning = false;
    stores.messageState.hasMoreOlderMessages = false;
    stores.messageState._streamEpoch = 0;
    stores.messageState._currentThreadId = "t1";
    stores.messageState._abortController = undefined;
    stores.messageState.setIsStreamRunning = (v) => {
      busy.push(v);
      stores.messageState.isStreamRunning = v;
    };
    stores.messageState.setAbortController = (c) => {
      stores.messageState._abortController = c;
    };
    stores.messageState.addMessage = (m) => {
      stores.messageState.messages = [...stores.messageState.messages, m];
    };
    stores.messageState.truncateMessagesAfter = (i) => {
      stores.messageState.messages = stores.messageState.messages.slice(
        0,
        i + 1
      );
    };
    stores.apiAi.regenerateStream = () => {
      regenerateCalls += 1;
      return arr([]);
    };
    stores.threadsState.threadId = "t1";
    stores.profilesState.chatProfile = profile;
  });

  afterEach(() => {
    Object.assign(stores.messageState, original);
    stores.serversState.getUserTools = originalGetUserTools;
  });

  it("marks the round busy before the tool list is ready", async () => {
    let releaseTools!: () => void;
    stores.serversState.getUserTools = () =>
      new Promise((resolve) => {
        releaseTools = () => resolve([]);
      });
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.regenerate("u1");
    });
    // The old reply is gone and the round is already busy — the
    // "Analyzing" indicator has something to show while tools load.
    await vi.waitFor(() => expect(busy[0]).toBe(true));
    // The tool list is the last thing the round waits for.
    await vi.waitFor(() => expect(releaseTools).toBeTypeOf("function"));
    expect(regenerateCalls).toBe(0);

    await act(async () => {
      releaseTools();
      await pending;
    });
    expect(regenerateCalls).toBe(1);
  });

  it("puts the old reply back when Stop lands while the tool list loads", async () => {
    let releaseTools!: () => void;
    stores.serversState.getUserTools = () =>
      new Promise((resolve) => {
        releaseTools = () => resolve([]);
      });
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.regenerate("u1");
    });
    await vi.waitFor(() => expect(busy[0]).toBe(true));
    // The tool list is the last thing the round waits for.
    await vi.waitFor(() => expect(releaseTools).toBeTypeOf("function"));
    // What `stopMessage` does: abort, then drop the busy state.
    stores.messageState._abortController?.abort();
    stores.messageState.setIsStreamRunning(false);
    stores.messageState._abortController = undefined;

    await act(async () => {
      releaseTools();
      await pending;
    });
    expect(regenerateCalls).toBe(0);
    const ids = (stores.messageState.messages as ThreadMessageLike[]).map(
      (m) => m.id
    );
    expect(ids).toEqual(["u1", "a1"]);
    expect(stores.messageState.isStreamRunning).toBe(false);
  });
});

describe("ui.review: a regenerate leaves the screen where storage is", () => {
  const original = { ...stores.messageState };
  const originalGetUserTools = stores.serversState.getUserTools;
  const text = (t: string) => [{ type: "text", text: t }];
  const ids = () =>
    (stores.messageState.messages as ThreadMessageLike[]).map((m) => m.id);
  const summaryCovering = (id: string, coversUntil: string) => ({
    ...buildCompactionMessage("recap", {
      coversUntil,
      coveredCount: 2,
      estimatedTokens: 900,
      contextWindow: 1000,
    }),
    id,
  });
  let reloads: string[];

  beforeEach(() => {
    reloads = [];
    stores.messageState.isStreamRunning = false;
    stores.messageState.hasMoreOlderMessages = false;
    stores.messageState._streamEpoch = 0;
    stores.messageState._currentThreadId = "t1";
    stores.messageState._abortController = undefined;
    stores.messageState.setIsStreamRunning = (v) => {
      stores.messageState.isStreamRunning = v;
    };
    stores.messageState.setAbortController = (c) => {
      stores.messageState._abortController = c;
    };
    stores.messageState.addMessage = (m) => {
      stores.messageState.messages = [...stores.messageState.messages, m];
    };
    stores.messageState.updateLastMessage = (m) => {
      stores.messageState.messages = [
        ...stores.messageState.messages.slice(0, -1),
        m,
      ];
    };
    stores.messageState.truncateMessagesAfter = (i) => {
      stores.messageState.messages = stores.messageState.messages.slice(
        0,
        i + 1
      );
    };
    stores.threadsState.threadId = "t1";
    stores.profilesState.chatProfile = profile;
  });

  afterEach(() => {
    Object.assign(stores.messageState, original);
    stores.serversState.getUserTools = originalGetUserTools;
  });

  const stopMessage = () => {
    stores.messageState._abortController?.abort();
    stores.messageState.setIsStreamRunning(false);
    stores.messageState._abortController = undefined;
  };

  it("brings the later turns and summaries back when Stop lands while the tool list loads", async () => {
    const before = [
      { id: "u1", role: "user", content: text("q1") },
      { id: "a1", role: "assistant", content: text("r1") },
      { id: "u2", role: "user", content: text("q2") },
      summaryCovering("s2", "a1"),
      { id: "a2", role: "assistant", content: text("r2") },
    ];
    stores.messageState.messages = [...before];
    let releaseTools: (() => void) | undefined;
    stores.serversState.getUserTools = () =>
      new Promise((resolve) => (releaseTools = () => resolve([])));
    let regenerateCalls = 0;
    stores.apiAi.regenerateStream = () => {
      regenerateCalls += 1;
      return arr([]);
    };
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.regenerate("u1");
    });
    await vi.waitFor(() => expect(ids()).toEqual(["u1"]));
    // The tool list is the last thing the round waits for.
    await vi.waitFor(() => expect(releaseTools).toBeTypeOf("function"));
    stopMessage();
    await act(async () => {
      releaseTools?.();
      await pending;
    });
    // The engine never ran: storage still holds every turn, and so does
    // the screen.
    expect(regenerateCalls).toBe(0);
    expect(ids()).toEqual(["u1", "a1", "u2", "s2", "a2"]);
  });

  it("keeps on screen the summaries the engine keeps", async () => {
    // A later round's summary that covers only turns before the re-rolled
    // one: the engine keeps it in the history it sends.
    stores.messageState.messages = [
      { id: "u0", role: "user", content: text("q0") },
      { id: "a0", role: "assistant", content: text("r0") },
      { id: "u1", role: "user", content: text("q1") },
      { id: "a1", role: "assistant", content: text("r1") },
      { id: "u2", role: "user", content: text("q2") },
      summaryCovering("s2", "a0"),
      { id: "a2", role: "assistant", content: text("r2") },
    ];
    const reply = { id: "n1", role: "assistant", content: text("new") };
    stores.apiAi.regenerateStream = () =>
      arr([
        { type: "message-start", message: reply, messageId: "n1" },
        { type: "message-end", message: reply, messageId: "n1" },
      ]);
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });
    expect(ids()).toEqual(["u0", "a0", "u1", "s2", "n1"]);
  });

  it("drops from screen a summary that ends on the re-rolled question", async () => {
    // The engine drops it: kept, it would fold the question away.
    stores.messageState.messages = [
      { id: "u0", role: "user", content: text("q0") },
      { id: "a0", role: "assistant", content: text("r0") },
      { id: "u1", role: "user", content: text("q1") },
      { id: "a1", role: "assistant", content: text("r1") },
      { id: "u2", role: "user", content: text("q2") },
      summaryCovering("s2", "u1"),
      { id: "a2", role: "assistant", content: text("r2") },
    ];
    const reply = { id: "n1", role: "assistant", content: text("new") };
    stores.apiAi.regenerateStream = () =>
      arr([
        { type: "message-start", message: reply, messageId: "n1" },
        { type: "message-end", message: reply, messageId: "n1" },
      ]);
    const { result } = renderHook(() => useMessages({ isReady: true }));
    await act(async () => {
      await result.current.regenerate("u1");
    });
    expect(ids()).toEqual(["u0", "a0", "u1", "n1"]);
  });

  it("shows what storage holds when Stop drops the reply's first event", async () => {
    stores.messageState.messages = [
      { id: "u1", role: "user", content: text("q") },
      { id: "a1", role: "assistant", content: text("old") },
    ];
    const reply = { id: "n1", role: "assistant", content: text("ne") };
    let releaseFirst: () => void = () => undefined;
    const firstGate = new Promise<void>((r) => (releaseFirst = r));
    let started = false;
    stores.apiAi.regenerateStream = () =>
      (async function* () {
        started = true;
        // The engine has stored the new reply and is retiring the old one
        // as this event leaves; Stop lands before the list reads it.
        await firstGate;
        yield { type: "message-start", message: reply, messageId: "n1" };
      })();
    // Read on a server still deleting the replaced row: both are there.
    stores.messageState.reloadMessages = async (threadId, adjust) => {
      reloads.push(threadId);
      const stored = [
        { id: "u1-stored", role: "user", content: text("q") },
        { id: "a1", role: "assistant", content: text("old") },
        reply,
      ];
      stores.messageState.messages = adjust ? adjust(stored) : stored;
      return true;
    };
    const { result } = renderHook(() => useMessages({ isReady: true }));

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.regenerate("u1");
    });
    await vi.waitFor(() => expect(ids()).toEqual(["u1"]));
    // The round reached the engine.
    await vi.waitFor(() => expect(started).toBe(true));
    stopMessage();
    await act(async () => {
      releaseFirst();
      await pending;
    });
    expect(reloads).toEqual(["t1"]);
    // Not the old reply under the id of a deleted row.
    expect(ids()).toEqual(["u1-stored", "n1"]);
  });
});

describe("settleRegenerateHandOff", () => {
  const msg = (id: string, role: string, extra: object = {}) =>
    ({ id, role, content: [{ type: "text", text: id }], ...extra }) as never;

  it("drops the replaced reply once a new reply exists", () => {
    const stored = [msg("u1", "user"), msg("a1", "assistant"), msg("n1", "assistant")];
    expect(settleRegenerateHandOff(stored, "a1").map((m) => m.id)).toEqual([
      "u1",
      "n1",
    ]);
  });

  it("drops the empty shell of a round stopped before its first token", () => {
    const shell = {
      id: "n1",
      role: "assistant",
      content: [],
      status: { type: "incomplete", reason: "cancelled" },
    } as never;
    const stored = [msg("u1", "user"), msg("a1", "assistant"), shell];
    expect(settleRegenerateHandOff(stored, "a1").map((m) => m.id)).toEqual([
      "u1",
      "a1",
    ]);
  });

  it("drops an empty new reply the server has not marked cancelled yet", () => {
    const shell = { id: "n1", role: "assistant", content: [] } as never;
    const stored = [msg("u1", "user"), msg("a1", "assistant"), shell];
    expect(settleRegenerateHandOff(stored, "a1").map((m) => m.id)).toEqual([
      "u1",
      "a1",
    ]);
  });

  it("keeps an empty reply that completed, as the engine does", () => {
    const empty = {
      id: "n1",
      role: "assistant",
      content: [],
      status: { type: "complete", reason: "stop" },
    } as never;
    const stored = [msg("u1", "user"), msg("a1", "assistant"), empty];
    expect(settleRegenerateHandOff(stored, "a1").map((m) => m.id)).toEqual([
      "u1",
      "n1",
    ]);
  });

  it("keeps a stopped reply that has a tool call, as the engine does", () => {
    const partial = {
      id: "n1",
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "c1", toolName: "x", args: {} }],
      status: { type: "incomplete", reason: "cancelled" },
    } as never;
    const stored = [msg("u1", "user"), msg("a1", "assistant"), partial];
    expect(settleRegenerateHandOff(stored, "a1").map((m) => m.id)).toEqual([
      "u1",
      "n1",
    ]);
  });

  it("keeps an errored empty reply for Retry to throw away", () => {
    const errored = {
      id: "n1",
      role: "assistant",
      content: [],
      status: { type: "incomplete", reason: "error" },
    } as never;
    const stored = [msg("u1", "user"), msg("a1", "assistant"), errored];
    expect(settleRegenerateHandOff(stored, "a1").map((m) => m.id)).toEqual([
      "u1",
      "n1",
    ]);
  });

  it("leaves a settled thread alone", () => {
    const stored = [msg("u1", "user"), msg("n1", "assistant")];
    expect(settleRegenerateHandOff(stored, "a1")).toBe(stored);
    const kept = [msg("u1", "user"), msg("a1", "assistant"), msg("u2", "user")];
    expect(settleRegenerateHandOff(kept, "a1")).toBe(kept);
  });
});
