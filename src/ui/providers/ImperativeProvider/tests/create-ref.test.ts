import { describe, expect, it, vi, beforeEach } from "vitest";

import { createWidgetRef } from "../create-ref";
import type { Stores } from "../../../store/create-stores";
import type Servers from "../../../tools/servers";
import type { ChatEventBus } from "../../EventsProvider";

function makeStores() {
  const messageState = {
    stopMessage: vi.fn(),
    isStreamRunning: false,
  };
  const threadsState = {
    onSwitchToThread: vi.fn(),
    onSwitchToNewThread: vi.fn(),
    onDeleteThread: vi.fn(),
    onRenameThread: vi.fn(),
    onClearThreadHistory: vi.fn().mockResolvedValue(undefined),
    onDownloadThread: vi.fn().mockResolvedValue(undefined),
    onExportThread: vi.fn().mockResolvedValue(undefined),
    threads: [{ threadId: "t1", title: "Title 1" }],
    threadId: "t1",
    initThreads: vi.fn().mockResolvedValue(undefined),
  };
  const routerState = {
    goToChat: vi.fn(),
    goToSettings: vi.fn(),
    setCurrentPage: vi.fn(),
    openHistory: vi.fn().mockResolvedValue(undefined),
    currentPage: "chat",
  };
  const profilesState = {
    profiles: [{ id: "p1", name: "P" }],
    getProfileById: vi.fn((id: string) =>
      id === "p1" ? { id: "p1", name: "P" } : null
    ),
    // The catalogue knows one more profile than the assigned ones.
    loadProfileById: vi.fn(async (id: string) =>
      id === "p1" || id === "p2" ? { id, name: id.toUpperCase() } : null
    ),
    setChatProfile: vi.fn().mockResolvedValue(undefined),
    reloadProfiles: vi.fn().mockResolvedValue(undefined),
    reloadCurrentChat: vi.fn(),
    reloadModelAssignment: vi.fn(),
    reloadExtendedThinking: vi.fn(),
  };
  const serversState = {
    reload: vi.fn().mockResolvedValue(undefined),
  };
  const api = {
    threads: {
      getById: vi.fn().mockResolvedValue(null),
    },
  };

  return {
    states: {
      messageState,
      threadsState,
      routerState,
      profilesState,
      serversState,
      api,
    },
    stores: {
      useMessageStore: { getState: () => messageState },
      useThreadsStore: { getState: () => threadsState },
      useRouter: { getState: () => routerState },
      useProfilesStore: { getState: () => profilesState },
      useServersStore: { getState: () => serversState },
      api,
    } as unknown as Stores,
  };
}

/** Drain the async title-resolution chain inside download/export. */
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("createWidgetRef", () => {
  beforeEach(() => vi.clearAllMocks());

  function build() {
    const { stores, states } = makeStores();
    const callbacks = {
      onNew: vi.fn(),
      approveToolCall: vi.fn(),
      denyToolCall: vi.fn(),
    };
    const callbacksRef = { current: callbacks };
    const select = vi.fn(
      () =>
        states.profilesState.profiles[0] as ReturnType<
          typeof states.profilesState.getProfileById
        >
    ) as unknown as Parameters<typeof createWidgetRef>[1];
    const eventBus = { emit: vi.fn() } as unknown as ChatEventBus;
    const composerBridgeRef: {
      current: { setText: ((text: string) => void) | null };
    } = { current: { setText: vi.fn() } };
    const ref = createWidgetRef(
      stores,
      select,
      callbacksRef,
      {} as Servers,
      eventBus,
      composerBridgeRef
    );
    return { ref, states, callbacks, eventBus, composerBridgeRef };
  }

  it("sendMessage delegates to callbacks.onNew with options", () => {
    const { ref, callbacks } = build();
    ref.sendMessage("hi", { files: [], images: [] });
    expect(callbacks.onNew).toHaveBeenCalledWith("hi", [], []);
  });

  it("setComposerText delegates to the composer bridge", () => {
    const { ref, composerBridgeRef } = build();
    ref.setComposerText("draft");
    expect(composerBridgeRef.current.setText).toHaveBeenCalledWith("draft");
  });

  it("setComposerText is a no-op when no composer is mounted", () => {
    const { ref, composerBridgeRef } = build();
    composerBridgeRef.current.setText = null;
    expect(() => ref.setComposerText("draft")).not.toThrow();
  });

  it("stopStreaming/isStreaming delegate to message store", () => {
    const { ref, states } = build();
    states.messageState.isStreamRunning = true;
    expect(ref.isStreaming()).toBe(true);
    ref.stopStreaming();
    expect(states.messageState.stopMessage).toHaveBeenCalled();
  });

  it("thread navigation delegates to threads store", () => {
    const { ref, states } = build();
    ref.switchThread("t1");
    expect(states.threadsState.onSwitchToThread).toHaveBeenCalledWith("t1");

    const id = ref.createThread();
    expect(states.threadsState.onSwitchToNewThread).toHaveBeenCalled();
    expect(id).toBe("t1");

    ref.deleteThread("t1");
    expect(states.threadsState.onDeleteThread).toHaveBeenCalledWith("t1");

    ref.renameThread("t1", "Renamed");
    expect(states.threadsState.onRenameThread).toHaveBeenCalledWith(
      "t1",
      "Renamed"
    );
  });

  it("clearHistory awaits threads store", async () => {
    const { ref, states } = build();
    await ref.clearHistory("t1");
    expect(states.threadsState.onClearThreadHistory).toHaveBeenCalledWith("t1");
  });

  it("downloadThread looks up title from threads", async () => {
    const { ref, states } = build();
    ref.downloadThread("t1");
    await flush();
    expect(states.threadsState.onDownloadThread).toHaveBeenCalledWith(
      "t1",
      "Title 1"
    );
  });

  it("exportThread looks up title and forwards the format id", async () => {
    const { ref, states } = build();
    ref.exportThread("t1", "pdf");
    await flush();
    expect(states.threadsState.onExportThread).toHaveBeenCalledWith(
      "t1",
      "pdf",
      "Title 1"
    );
  });

  it("downloadThread passes undefined title for unknown thread", async () => {
    const { ref, states } = build();
    ref.downloadThread("missing");
    await flush();
    // The in-memory list misses the thread — the storage fallback ran.
    expect(states.api.threads.getById).toHaveBeenCalledWith("missing");
    expect(states.threadsState.onDownloadThread).toHaveBeenCalledWith(
      "missing",
      undefined
    );
  });

  it("downloadThread recovers the title from storage when not loaded", async () => {
    const { ref, states } = build();
    states.api.threads.getById.mockResolvedValueOnce({
      threadId: "t9",
      title: "Stored Title",
    });
    ref.downloadThread("t9");
    await flush();
    expect(states.threadsState.onDownloadThread).toHaveBeenCalledWith(
      "t9",
      "Stored Title"
    );
  });

  it("getThreads / getCurrentThreadId expose state", () => {
    const { ref } = build();
    expect(ref.getThreads()).toEqual([{ threadId: "t1", title: "Title 1" }]);
    expect(ref.getCurrentThreadId()).toBe("t1");
  });

  it("navigation hooks open chat/settings/history", () => {
    const { ref, states } = build();
    ref.openChat();
    expect(states.routerState.goToChat).toHaveBeenCalled();
    ref.openSettings();
    expect(states.routerState.goToSettings).toHaveBeenCalled();
    ref.openHistory();
    // The router reads the threads first, so the ref goes through it.
    expect(states.routerState.openHistory).toHaveBeenCalledTimes(1);
    expect(states.routerState.setCurrentPage).not.toHaveBeenCalled();
    expect(ref.getCurrentPage()).toBe("chat");
  });

  it("getProfiles / setChatProfile / getCurrentProfile work", async () => {
    const { ref, states } = build();
    expect(ref.getProfiles()).toEqual(states.profilesState.profiles);
    ref.setChatProfile("p1");
    await flush();
    expect(states.profilesState.setChatProfile).toHaveBeenCalled();
    ref.setChatProfile("missing");
    await flush();
    expect(states.profilesState.setChatProfile).toHaveBeenCalledTimes(1);
    // A profile the chat has not loaded yet is looked up in the catalogue.
    ref.setChatProfile("p2");
    await flush();
    expect(states.profilesState.setChatProfile).toHaveBeenLastCalledWith({
      id: "p2",
      name: "P2",
    });
    expect(ref.getCurrentProfile()).toEqual({ id: "p1", name: "P" });
  });

  it("approveToolCall/denyToolCall delegate to callbacksRef", () => {
    const { ref, callbacks } = build();
    ref.approveToolCall({ allowAlways: true });
    expect(callbacks.approveToolCall).toHaveBeenCalledWith(true);
    ref.approveToolCall();
    expect(callbacks.approveToolCall).toHaveBeenLastCalledWith(false);
    ref.denyToolCall();
    expect(callbacks.denyToolCall).toHaveBeenCalled();
  });

  it("update* methods refresh stores", async () => {
    const { ref, states } = build();
    await ref.updateProfiles();
    expect(states.profilesState.reloadProfiles).toHaveBeenCalled();
    await ref.updateThreads();
    expect(states.threadsState.initThreads).toHaveBeenCalled();
    ref.updateCurrentChat();
    expect(states.profilesState.reloadCurrentChat).toHaveBeenCalled();
    ref.updateModelAssignment();
    expect(states.profilesState.reloadModelAssignment).toHaveBeenCalled();
    await ref.updateMCPServer();
    expect(states.serversState.reload).toHaveBeenCalled();
    ref.updateExtendedThinking();
    expect(states.profilesState.reloadExtendedThinking).toHaveBeenCalled();
  });

  it("updateWebSearch emits web-search-changed", () => {
    const { ref, eventBus } = build();
    ref.updateWebSearch();
    expect(eventBus.emit).toHaveBeenCalledWith("web-search-changed");
  });
});
