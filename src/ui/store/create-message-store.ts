import { closeInterruptedHostCalls } from "../../shared/host-call";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { AppContext } from "../../app-context";
import { isCompactionMessage } from "../../core/actions/compaction/history";
import { selectReplyVersion } from "../../core/services/ai/reply-versions";
import {
  PAGE_SIZE,
  drainPages,
  isDescendingPage,
  messagesCursorOf,
} from "../../core/storage";
import type { ServerAPI } from "../providers/ApiProvider";
import { reportStoreError } from "./report-error";

/**
 * Zustand state for the message list of the currently active thread.
 *
 * Manages the in-memory message array, streaming/request flags, and
 * operations for appending, updating, fetching, and clearing messages.
 */
export interface MessageStoreState {
  /** Ordered list of messages in the active thread. */
  messages: ThreadMessageLike[];
  /** `true` while the provider is actively streaming a response. */
  isStreamRunning: boolean;
  /** `true` while a request (stream or non-stream) is in flight. */
  isRequestRunning: boolean;
  /**
   * `true` while at least one tool call is executing, plus a short grace
   * window after it completes. While set, the chat UI suppresses the
   * "Analyzing…" indicator so the tool's own spinner is the sole loading
   * affordance.
   */
  isToolPending: boolean;
  /**
   * Internal tracker for the thread whose messages are loaded; used to
   * discard stale fetches. Starts as `null` (a sentinel no real `threadId`
   * can equal — including the empty "new chat" id `""`) so the first sync
   * always fetches, while remounts with the same thread are no-ops.
   */
  _currentThreadId: string | null;
  /**
   * Context scope (agent workspace) of the loaded thread, derived from the
   * `metadata.custom.contextEntityId` stamp on its last user message once
   * `fetchPrevMessages` settles:
   * - `undefined` — unknown (nothing loaded yet, a fetch is in flight, or
   *   the list is the local echo of a just-created thread) — consumers
   *   must not act on it;
   * - `null` — the thread carries no context stamp (plain conversation);
   * - string — the context entity the conversation last ran against.
   */
  threadContextEntityId?: string | null;
  /**
   * Monotonic epoch of the message list's identity. A streaming round
   * captures it when it starts; {@link orphanStreams} bumps it whenever
   * the active thread changes underneath the store, telling any in-flight
   * round that it no longer owns the list and must stop writing display
   * updates into it.
   */
  _streamEpoch: number;
  /**
   * Detach any in-flight streaming round from this store: bump
   * {@link _streamEpoch} (rounds drop their display writes once it moves)
   * and reset the busy flags so the newly shown thread does not inherit
   * the orphaned round's "streaming" composer state. The orphaned round
   * itself keeps draining in the background — its output is persisted by
   * the engine and shows up when its thread is opened again.
   */
  orphanStreams: () => void;
  /**
   * Rounds of the shown list that have not finished yet. Unlike
   * `isStreamRunning`, which Stop clears at once, a round stays open until
   * it has drained its stream and made its last write to the list (the
   * "stopped" stamp, a regenerate's reconcile with storage). The version
   * picker waits for it: a switch made meanwhile would be overwritten by
   * those writes, on screen and in storage. {@link orphanStreams} resets it,
   * since an orphaned round writes into the list no more.
   */
  _openRounds: number;
  /** Count a round of the shown list as open (see {@link _openRounds}). */
  openRound: () => void;
  /**
   * Close a round opened with {@link openRound}. Ignored for a round of an
   * earlier epoch: {@link orphanStreams} already dropped it from the count.
   *
   * @param epoch - The {@link _streamEpoch} the round started in.
   */
  closeRound: (epoch: number) => void;
  /**
   * Read the shown thread from storage again and show what storage holds,
   * passed through `adjust` first. Used after a round whose outcome the
   * list cannot know (a regenerate stopped before its reply reached the
   * screen). Applied only while the list is still the one this call
   * started from: a round started or a thread opened meanwhile wins.
   *
   * @param threadId - The thread to read; must be the shown one.
   * @param adjust - Maps the stored messages to the list shown.
   * @returns Whether the read was applied.
   */
  reloadMessages: (
    threadId: string,
    adjust?: (messages: ThreadMessageLike[]) => ThreadMessageLike[]
  ) => Promise<boolean>;
  /** Abort controller for the in-flight streaming request, if any. */
  _abortController?: AbortController;
  /** Set the streaming flag. */
  setIsStreamRunning: (value: boolean) => void;
  /** Set the request-in-flight flag. */
  setIsRequestRunning: (value: boolean) => void;
  /** Set the tool-pending flag. */
  setIsToolPending: (value: boolean) => void;
  /** Replace the abort controller used by `stopMessage`. */
  setAbortController: (controller: AbortController | undefined) => void;
  /** Append a message to the end of the list. Never modifies existing messages. */
  addMessage: (message: ThreadMessageLike) => void;
  /**
   * Replace the message whose `id` matches, in place, preserving its
   * position. No-op if none matches. Used to reconcile an optimistically
   * rendered user message with the storage-authoritative version. The
   * replacement MUST keep the same `id`: assistant-ui keys its message
   * repository on `id`, so changing it would orphan the optimistic node
   * and fork a phantom branch.
   */
  reconcileMessage: (id: string, message: ThreadMessageLike) => void;
  /** Replace the last message in the list (used during streaming updates). */
  updateLastMessage: (message: ThreadMessageLike) => void;
  /**
   * Drop every message after `index`, keeping `messages[0..index]`.
   * Used by the regenerate flow to discard the previous assistant reply
   * (and any trailing tool-call hops) before re-streaming.
   */
  truncateMessagesAfter: (index: number) => void;
  /**
   * Show another version of a regenerated reply (the `‹ 1/2 ›` picker).
   * The chosen version becomes the message's content — on screen at once,
   * and in storage right after, so the next round sends it as history.
   * No-op while a round streams or is still winding down after Stop (see
   * {@link _openRounds}), for an unknown id, for a reply that is
   * not the thread's last message (the turns after it answered the version
   * shown — the thread is linear and has no branch to move them to), or
   * for the version already shown. A failed write puts the previous
   * version back and is reported on `onError`.
   *
   * @param messageId - Storage id of the assistant message.
   * @param index - Zero-based position of the version to show.
   */
  selectReplyVersion: (messageId: string, index: number) => Promise<void>;
  /**
   * Resolves once every version switch made so far is stored. A new round
   * awaits it before the engine reads the thread, so the round answers the
   * version on screen rather than the one a still-pending write replaces.
   * Never rejects — a failed switch is rolled back and reported on its own.
   */
  settleReplyVersionWrites: () => Promise<void>;
  /**
   * Whether the loaded window may be preceded by older messages. Always
   * `false` without pagination — then the list is the whole thread.
   */
  hasMoreOlderMessages: boolean;
  /** `true` while {@link loadOlderMessages} is on the wire. */
  isLoadingOlderMessages: boolean;
  /**
   * Prepend the page of messages immediately older than the window. The
   * view calls this as the user approaches the top of the list; the
   * scroll position is the caller's to preserve. No-op without
   * pagination, without a loaded thread, or once the thread's beginning
   * is reached. Concurrent callers share one in-flight request.
   */
  loadOlderMessages: () => Promise<void>;
  /** Load persisted messages for the given thread from the core threads engine. */
  fetchPrevMessages: (threadId: string) => Promise<void>;
  /**
   * Mark the in-memory `messages` array as already in sync with `threadId`,
   * without reloading from storage. Used by the streaming path: the engine
   * has just created a new thread and populated the local list as the
   * response streamed, so a follow-up fetch would only race with the local
   * state and risk reordering.
   */
  claimThreadId: (threadId: string) => void;
  /** Abort the current stream and notify listeners via the callbacks manager. */
  stopMessage: () => void;
  /** Remove all messages from the store. */
  clearMessages: () => void;
}

// The LAST user message decides the thread's context: a stamped message
// marks an agent round, a later unstamped one marks the return to a plain
// conversation — so absence on the newest user message means "no context".
// A compaction summary is stored with user role but carries no stamp and is
// not something the user sent, so it is skipped: otherwise every thread
// reopened after a compaction round would read as a plain conversation.
function deriveThreadContext(messages: ThreadMessageLike[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== "user" || isCompactionMessage(message)) continue;
    const value = message.metadata?.custom?.["contextEntityId"];
    return typeof value === "string" ? value : null;
  }
  return null;
}

export function createMessageStore(deps: {
  ctx: AppContext;
  api: ServerAPI;
  /** Lazy global pagination switch — mirrors `WidgetConfig.enablePagination`. */
  getPagination?: () => boolean;
}): UseBoundStore<StoreApi<MessageStoreState>> {
  const { ctx, api, getPagination } = deps;

  const paginated = () => getPagination?.() ?? false;

  /**
   * Read the thread's full history: with pagination on, in cursor pages
   * of {@link PAGE_SIZE} (bounded requests, same complete result);
   * otherwise one unbounded read — the pre-pagination behavior.
   */
  const readAllMessages = async (
    threadId: string
  ): Promise<ThreadMessageLike[]> =>
    (paginated()
      ? await drainPages(
          (count, cursor) => api.threads.readMessages(threadId, count, cursor),
          messagesCursorOf,
          (m) => m.id ?? ""
        )
      : await api.threads.readMessages(threadId)
    ).map(closeInterruptedHostCalls);

  /**
   * Open the thread on its newest page instead of loading everything: a
   * chat is read from the end, so the tail is the only part needed to
   * render, and older pages follow the user's scroll.
   *
   * Falls back to the full read when the backend answers the descending
   * request with an ascending page — a storage adapter that ignores
   * `direction`. Without the fallback such a host would silently open
   * every thread at its beginning.
   */
  const readWindow = async (
    threadId: string
  ): Promise<{ messages: ThreadMessageLike[]; hasMoreOlder: boolean }> => {
    if (!paginated()) {
      return { messages: await readAllMessages(threadId), hasMoreOlder: false };
    }
    const page = await api.threads.readMessages(
      threadId,
      PAGE_SIZE,
      undefined,
      "desc"
    );
    // A short page is the whole thread — ordering is the only open
    // question, and reversing an already-ascending short page would
    // scramble it, so check before trusting the direction.
    if (!isDescendingPage(page)) {
      if (page.length < PAGE_SIZE) {
        return {
          messages: page.map(closeInterruptedHostCalls),
          hasMoreOlder: false,
        };
      }
      return { messages: await readAllMessages(threadId), hasMoreOlder: false };
    }
    return {
      messages: [...page].reverse().map(closeInterruptedHostCalls),
      hasMoreOlder: page.length === PAGE_SIZE,
    };
  };

  // Coalesces concurrent `loadOlderMessages` callers onto ONE in-flight
  // request: the scroll sentinel can fire again while the previous page
  // is still on the wire, and two overlapping reads from the same cursor
  // would fetch the same window twice.
  let loadOlderInFlight: Promise<void> | null = null;

  // Version switches write the whole message, so two quick clicks must
  // land in click order — against a remote adapter two concurrent writes
  // may not, and the stored version would then disagree with the screen.
  let versionWrites: Promise<void> = Promise.resolve();

  return create<MessageStoreState>((set, get) => ({
    messages: [],
    hasMoreOlderMessages: false,
    isLoadingOlderMessages: false,
    isStreamRunning: false,
    isRequestRunning: false,
    isToolPending: false,
    _currentThreadId: null,
    threadContextEntityId: undefined,
    _streamEpoch: 0,
    _openRounds: 0,
    _abortController: undefined,

    orphanStreams: () => {
      set((s) => ({
        _streamEpoch: s._streamEpoch + 1,
        _openRounds: 0,
        isStreamRunning: false,
        isRequestRunning: false,
        isToolPending: false,
      }));
    },

    openRound: () => set((s) => ({ _openRounds: s._openRounds + 1 })),

    closeRound: (epoch) =>
      set((s) =>
        s._streamEpoch !== epoch || s._openRounds === 0
          ? s
          : { _openRounds: s._openRounds - 1 }
      ),

    reloadMessages: async (threadId, adjust) => {
      const before = get();
      if (!threadId || before._currentThreadId !== threadId) return false;
      let loaded: { messages: ThreadMessageLike[]; hasMoreOlder: boolean };
      try {
        loaded = await readWindow(threadId);
      } catch (error) {
        reportStoreError(ctx.callbacksManager, "messages:load", error);
        return false;
      }
      const after = get();
      // Any write to the list replaces the array, so an unchanged
      // reference means nothing happened to it while storage was read.
      if (
        after.messages !== before.messages ||
        after._streamEpoch !== before._streamEpoch ||
        after._currentThreadId !== threadId ||
        after.isStreamRunning
      ) {
        return false;
      }
      const messages = adjust ? adjust(loaded.messages) : loaded.messages;
      set({
        messages,
        hasMoreOlderMessages: loaded.hasMoreOlder,
        threadContextEntityId: deriveThreadContext(messages),
      });
      return true;
    },

    fetchPrevMessages: async (threadId: string) => {
      // Loading a thread from storage makes this store show that thread's
      // authoritative state — a round still streaming into the previous
      // list (e.g. an image generation running when the user switches
      // threads) must detach first, or its tail would surface as orphaned
      // messages inside the freshly loaded thread.
      get().orphanStreams();
      set({
        _currentThreadId: threadId,
        threadContextEntityId: undefined,
        hasMoreOlderMessages: false,
        isLoadingOlderMessages: false,
      });
      // A new chat has no thread yet: nothing to read, and a server asked
      // for the messages of no thread answers 400. The store is claimed
      // for the empty id all the same, so the `useMessages` effect does
      // not fetch again on a remount.
      if (!threadId) {
        set({ messages: [] });
        return;
      }
      let loaded: { messages: ThreadMessageLike[]; hasMoreOlder: boolean };
      try {
        loaded = await readWindow(threadId);
      } catch (error) {
        // Called without an await both from the thread switch and from the
        // `useMessages` effect — see `reportStoreError`. The previous
        // thread's messages are left in place rather than replaced by an
        // empty list, which would read as a lost history.
        reportStoreError(ctx.callbacksManager, "messages:load", error);
        return;
      }
      const current = get();
      if (current._currentThreadId !== threadId) {
        return;
      }
      set({
        messages: loaded.messages,
        hasMoreOlderMessages: loaded.hasMoreOlder,
        threadContextEntityId: deriveThreadContext(loaded.messages),
      });
    },

    loadOlderMessages: () => {
      if (loadOlderInFlight) return loadOlderInFlight;
      const { messages, hasMoreOlderMessages, _currentThreadId } = get();
      if (!paginated() || !hasMoreOlderMessages) return Promise.resolve();
      const oldest = messages[0];
      const threadId = _currentThreadId;
      if (!oldest || threadId === null) return Promise.resolve();
      loadOlderInFlight = (async () => {
        set({ isLoadingOlderMessages: true });
        try {
          const page = await api.threads.readMessages(
            threadId,
            PAGE_SIZE,
            messagesCursorOf(oldest),
            "desc"
          );
          // The user switched threads while the page was in flight — this
          // window belongs to a list that is no longer shown.
          if (get()._currentThreadId !== threadId) return;
          const known = new Set(get().messages.map((m) => m.id));
          const fresh = page
            .filter((m) => !known.has(m.id))
            .map(closeInterruptedHostCalls);
          set((state) => ({
            // The page runs newest-first; the list is chronological.
            messages: [...[...fresh].reverse(), ...state.messages],
            // Stop at a short page, and stop when the page brought
            // nothing new — a backend ignoring the cursor keeps handing
            // back the same slice and would loop forever.
            hasMoreOlderMessages: page.length === PAGE_SIZE && fresh.length > 0,
          }));
        } catch (error) {
          // Leave the window in place: a failed scroll-up must not read
          // as "the thread starts here", so `hasMoreOlderMessages` stays
          // on and the next scroll retries.
          reportStoreError(ctx.callbacksManager, "messages:load-older", error);
        } finally {
          set({ isLoadingOlderMessages: false });
          loadOlderInFlight = null;
        }
      })();
      return loadOlderInFlight;
    },

    claimThreadId: (threadId) => {
      // The local echo of a just-created thread: the host's own state is
      // the source of truth for its context, so keep it "unknown" here.
      set({ _currentThreadId: threadId, threadContextEntityId: undefined });
    },

    setIsStreamRunning: (value) => set({ isStreamRunning: value }),
    setIsRequestRunning: (value) => set({ isRequestRunning: value }),
    setIsToolPending: (value) => set({ isToolPending: value }),
    setAbortController: (controller) => set({ _abortController: controller }),

    addMessage: (message) => {
      // Always append — never touch existing messages. An errored
      // ("incomplete") turn stays in the thread untouched when the next
      // message arrives, so previous turns can't vanish.
      set((s) => ({ messages: [...s.messages, message] }));
    },

    reconcileMessage: (id, message) => {
      set((s) => {
        const idx = s.messages.findIndex((m) => m.id === id);
        // Not found: the optimistic bubble was already truncated (e.g.
        // navigated away). Leave the list untouched rather than appending
        // a stray duplicate.
        if (idx === -1) return s;
        const next = s.messages.slice();
        next[idx] = message;
        return { messages: next };
      });
    },

    updateLastMessage: (message) => {
      const { messages } = get();
      set({ messages: [...messages.slice(0, -1), message] });
    },

    truncateMessagesAfter: (index) => {
      const { messages } = get();
      if (index < 0 || index >= messages.length - 1) return;
      set({ messages: messages.slice(0, index + 1) });
    },

    selectReplyVersion: (messageId, index) => {
      const { messages, isStreamRunning, _openRounds } = get();
      // Not while a round is still writing the list, Stop pressed or not.
      if (isStreamRunning || _openRounds > 0) return Promise.resolve();
      const current = messages[messages.length - 1];
      if (current?.id !== messageId) return Promise.resolve();
      const next = selectReplyVersion(current, index);
      if (next === current) return Promise.resolve();

      get().reconcileMessage(messageId, next);
      const { id, createdAt, ...body } = next;
      void id;
      void createdAt;
      versionWrites = versionWrites.then(async () => {
        try {
          await api.threads.updateMessage(messageId, body);
        } catch (error) {
          // Put the previous version back only while the list still shows
          // this switch — a later click or a reload owns it otherwise.
          set((s) => ({
            messages: s.messages.map((m) => (m === next ? current : m)),
          }));
          reportStoreError(
            ctx.callbacksManager,
            "messages:select-version",
            error
          );
        }
      });
      return versionWrites;
    },

    settleReplyVersionWrites: () => versionWrites,

    stopMessage: () => {
      const { _abortController } = get();
      _abortController?.abort();
      set({
        isStreamRunning: false,
        isRequestRunning: false,
        isToolPending: false,
        _abortController: undefined,
      });
      ctx.callbacksManager.emit("onStreamStop", {
        threadId: get()._currentThreadId ?? "",
        messageUID: "",
      });
    },

    clearMessages: () => {
      set({
        messages: [],
        hasMoreOlderMessages: false,
        threadContextEntityId: undefined,
      });
    },
  }));
}
