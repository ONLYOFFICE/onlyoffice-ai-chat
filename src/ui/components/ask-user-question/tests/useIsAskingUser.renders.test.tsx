// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import type { ThreadMessageLike } from "@assistant-ui/react";

// Real stores, so a component re-renders exactly when what it selects
// changes — the thing under test.
const { useMessageStore, useServersStore } = await vi.hoisted(async () => {
  const { create: createStore } = await import("zustand");
  return {
    useMessageStore: createStore(() => ({
      _currentThreadId: "t1" as string | null,
      isStreamRunning: false,
      isRequestRunning: false,
      messages: [] as ThreadMessageLike[],
    })),
    useServersStore: createStore(() => ({
      pendingQuestion: undefined as unknown,
    })),
  };
});

vi.mock("../../../store/context", () => ({
  useStores: () => ({ useMessageStore, useServersStore }),
}));

import { useIsAskingUser } from "..";
import { AskUserAnswerContext } from "../context";

describe("useIsAskingUser", () => {
  it("does not re-render its user for every chunk of a reply", () => {
    let renders = 0;
    const Probe = () => {
      renders += 1;
      useIsAskingUser();
      return null;
    };
    render(
      <AskUserAnswerContext.Provider value={vi.fn()}>
        <Probe />
      </AskUserAnswerContext.Provider>
    );
    act(() => useMessageStore.setState({ isStreamRunning: true }));
    const before = renders;

    for (let i = 1; i <= 20; i += 1) {
      act(() =>
        useMessageStore.setState({
          // What a streaming round does on every chunk.
          isRequestRunning: i % 2 === 0,
          messages: [
            {
              id: "a1",
              role: "assistant",
              content: [{ type: "text", text: "x".repeat(i) }],
            },
          ],
        })
      );
    }

    expect(renders).toBe(before);
  });
});
