import { describe, expect, it, vi } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { AppContext } from "../../../app-context";
import type { ServerAPI } from "../../providers/ApiProvider";
import { createMessageStore } from "../create-message-store";
import {
  buildCompactionMessage,
  isCompactionMessage,
} from "../../../core/actions/compaction";
import { PAGE_SIZE, isDescendingPage } from "../../../core/storage";

/**
 * Review tests (ui-review agent): a thread opened from storage with a
 * compaction summary in the middle — with and without pagination — must
 * keep the summary in storage order, and the descending-page probe must
 * not be misled by it.
 */

type Msg = ThreadMessageLike & { id: string; createdAt: Date };

const ctx = () =>
  ({
    callbacksManager: { emit: vi.fn() },
  }) as unknown as AppContext;

const user = (id: string, t: number, contextEntityId?: string): Msg => ({
  id,
  role: "user",
  content: [{ type: "text", text: id }],
  createdAt: new Date(t),
  ...(contextEntityId ? { metadata: { custom: { contextEntityId } } } : {}),
});

const assistant = (id: string, t: number): Msg => ({
  id,
  role: "assistant",
  content: [{ type: "text", text: id }],
  createdAt: new Date(t),
});

const summary = (id: string, t: number, coversUntil: string): Msg => ({
  ...(buildCompactionMessage(`recap ${id}`, {
    coversUntil,
    coveredCount: 2,
    estimatedTokens: 900,
    contextWindow: 1000,
    compactedAt: t,
  }) as Msg),
  id,
  createdAt: new Date(t),
});

/**
 * Thread of `rounds` user/assistant pairs (ids u0/a0, u1/a1, …) with a
 * summary inserted after the user message of each round in `compactAt`,
 * the way the engine stores it.
 */
function thread(rounds: number, compactAt: number[], ctxId?: string): Msg[] {
  const out: Msg[] = [];
  let t = 1_000;
  let lastAssistant = "";
  for (let r = 0; r < rounds; r++) {
    out.push(user(`u${r}`, t++, ctxId));
    if (compactAt.includes(r)) {
      out.push(summary(`s${r}`, t++, lastAssistant));
    }
    out.push(assistant(`a${r}`, t++));
    lastAssistant = `a${r}`;
  }
  return out;
}

/** Keyset-paged backend double (both directions), or one ignoring `direction`. */
function pagedApi(history: Msg[], opts: { ignoreDirection?: boolean } = {}) {
  const readMessages = vi.fn(
    async (
      _threadId: string,
      count?: number,
      cursor?: { id: string },
      direction?: "asc" | "desc"
    ) => {
      if (direction === "desc" && !opts.ignoreDirection) {
        const end = cursor
          ? history.findIndex((m) => m.id === cursor.id)
          : history.length;
        const start = Math.max(0, end - (count ?? history.length));
        return history.slice(start, end).reverse();
      }
      const from = cursor
        ? history.findIndex((m) => m.id === cursor.id) + 1
        : 0;
      return history.slice(from, count ? from + count : undefined);
    }
  );
  return {
    api: { threads: { readMessages } } as unknown as ServerAPI,
    readMessages,
  };
}

const ids = (ms: ThreadMessageLike[]) => ms.map((m) => m.id);

describe("ui.review: readWindow with a compaction summary mid-thread", () => {
  it("non-paginated: the summary stays between the round's user message and its reply", async () => {
    const history = thread(4, [2]);
    const { api } = pagedApi(history);
    const store = createMessageStore({ ctx: ctx(), api });
    await store.getState().fetchPrevMessages("t1");
    const { messages, hasMoreOlderMessages } = store.getState();
    expect(ids(messages)).toEqual(ids(history));
    expect(ids(messages).slice(4, 7)).toEqual(["u2", "s2", "a2"]);
    expect(isCompactionMessage(messages[5])).toBe(true);
    expect(hasMoreOlderMessages).toBe(false);
  });

  it("paginated short thread: descending page is reversed into storage order", async () => {
    const history = thread(4, [2]);
    const { api, readMessages } = pagedApi(history);
    const store = createMessageStore({
      ctx: ctx(),
      api,
      getPagination: () => true,
    });
    await store.getState().fetchPrevMessages("t1");
    expect(readMessages).toHaveBeenCalledTimes(1);
    expect(readMessages.mock.calls[0][3]).toBe("desc");
    expect(ids(store.getState().messages)).toEqual(ids(history));
    expect(store.getState().hasMoreOlderMessages).toBe(false);
  });

  it("paginated: summary as the newest message (compaction round, reply not stored yet) is still read as a descending page", async () => {
    // Stream stopped after the summary was stored and before the reply.
    const history = thread(3, []).concat([
      user("u3", 9_000),
      summary("s3", 9_001, "a2"),
    ]);
    const { api } = pagedApi(history);
    const desc = [...history].reverse();
    expect(isDescendingPage(desc)).toBe(true);
    const store = createMessageStore({
      ctx: ctx(),
      api,
      getPagination: () => true,
    });
    await store.getState().fetchPrevMessages("t1");
    expect(ids(store.getState().messages)).toEqual(ids(history));
  });

  it("paginated: a summary sharing the user message's timestamp (second-precision backend) keeps its order", async () => {
    const history: Msg[] = [
      user("u0", 1_000),
      assistant("a0", 2_000),
      user("u1", 3_000),
      summary("s1", 3_000, "a0"),
    ];
    const { api } = pagedApi(history);
    const store = createMessageStore({
      ctx: ctx(),
      api,
      getPagination: () => true,
    });
    await store.getState().fetchPrevMessages("t1");
    expect(ids(store.getState().messages)).toEqual(["u0", "a0", "u1", "s1"]);
  });

  it("paginated long thread: summaries on both sides of the page boundary land in order after loadOlderMessages", async () => {
    // 80 rounds = 160 messages + 2 summaries = 162 > PAGE_SIZE.
    const history = thread(80, [10, 70]);
    expect(history.length).toBeGreaterThan(PAGE_SIZE);
    const { api } = pagedApi(history);
    const store = createMessageStore({
      ctx: ctx(),
      api,
      getPagination: () => true,
    });
    await store.getState().fetchPrevMessages("t1");
    let state = store.getState();
    expect(state.messages).toHaveLength(PAGE_SIZE);
    expect(state.hasMoreOlderMessages).toBe(true);
    expect(ids(state.messages)).toEqual(ids(history.slice(-PAGE_SIZE)));
    // The newer summary is in the first window, right after u70.
    const i70 = ids(state.messages).indexOf("u70");
    expect(state.messages[i70 + 1].id).toBe("s70");
    expect(state.messages.some((m) => m.id === "s10")).toBe(false);

    await store.getState().loadOlderMessages();
    state = store.getState();
    expect(ids(state.messages)).toEqual(ids(history));
    expect(state.hasMoreOlderMessages).toBe(false);
    const i10 = ids(state.messages).indexOf("u10");
    expect(state.messages[i10 + 1].id).toBe("s10");
    expect(state.messages.filter(isCompactionMessage)).toHaveLength(2);
  });

  it("paginated, backend ignoring `direction`: full forward read, summary in order", async () => {
    const history = thread(60, [30]);
    expect(history.length).toBeGreaterThan(PAGE_SIZE);
    const { api } = pagedApi(history, { ignoreDirection: true });
    const store = createMessageStore({
      ctx: ctx(),
      api,
      getPagination: () => true,
    });
    await store.getState().fetchPrevMessages("t1");
    expect(ids(store.getState().messages)).toEqual(ids(history));
    expect(store.getState().hasMoreOlderMessages).toBe(false);
  });

  it("paginated, backend ignoring `direction`, short thread with a summary: not reversed", async () => {
    const history = thread(4, [2]);
    const { api } = pagedApi(history, { ignoreDirection: true });
    const store = createMessageStore({
      ctx: ctx(),
      api,
      getPagination: () => true,
    });
    await store.getState().fetchPrevMessages("t1");
    expect(ids(store.getState().messages)).toEqual(ids(history));
  });
});

describe("ui.review: thread context derivation skips the compaction summary", () => {
  it("a thread whose newest user-role message is a summary keeps the round's context", async () => {
    // The summary is stored after the round's user message with no
    // `contextEntityId` stamp; reopening the thread must not read it as
    // "plain conversation" and reset the host's scope.
    const history = thread(3, [2], "agent-7");
    history.pop(); // reply of the compaction round not stored (stopped)
    expect(isCompactionMessage(history[history.length - 1])).toBe(true);
    const { api } = pagedApi(history);
    const store = createMessageStore({ ctx: ctx(), api });
    await store.getState().fetchPrevMessages("t1");
    expect(store.getState().threadContextEntityId).toBe("agent-7");
  });

  it("…also when the summary is followed by the round's reply", async () => {
    const history = thread(3, [2], "agent-7");
    const { api } = pagedApi(history);
    const store = createMessageStore({ ctx: ctx(), api });
    await store.getState().fetchPrevMessages("t1");
    expect(store.getState().threadContextEntityId).toBe("agent-7");
  });

  it("a thread with only a summary among user-role messages has no context", async () => {
    const history: Msg[] = [summary("s0", 1_000, "gone")];
    const { api } = pagedApi(history);
    const store = createMessageStore({ ctx: ctx(), api });
    await store.getState().fetchPrevMessages("t1");
    expect(store.getState().threadContextEntityId).toBeNull();
  });
});
