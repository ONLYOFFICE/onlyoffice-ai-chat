// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import { useGatedOpen } from "../useGatedOpen";

/** Lets the `ensure` chain inside the hook settle. */
const tick = () => new Promise((r) => setTimeout(r, 0));

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("useGatedOpen", () => {
  it("starts closed and opens only once the read resolves", async () => {
    const d = deferred();
    const ensure = vi.fn(() => d.promise);
    const { result } = renderHook(() => useGatedOpen(ensure));
    expect(result.current.open).toBe(false);

    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
    });
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(result.current.open).toBe(false);

    await act(async () => {
      d.resolve();
      await tick();
    });
    expect(result.current.open).toBe(true);
  });

  it("ignores a second click while the read is pending", async () => {
    const d = deferred();
    const ensure = vi.fn(() => d.promise);
    const { result } = renderHook(() => useGatedOpen(ensure));

    await act(async () => {
      result.current.onOpenChange(true);
      result.current.onOpenChange(true);
      await tick();
    });
    expect(ensure).toHaveBeenCalledTimes(1);

    await act(async () => {
      d.resolve();
      await tick();
    });
    expect(result.current.open).toBe(true);
  });

  it("closes at once, and a close while pending cancels the open", async () => {
    const d = deferred();
    const ensure = vi.fn(() => d.promise);
    const { result } = renderHook(() => useGatedOpen(ensure));

    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
      result.current.onOpenChange(false);
    });
    expect(result.current.open).toBe(false);

    await act(async () => {
      d.resolve();
      await tick();
    });
    // The read that was pending when the menu closed does not reopen it.
    expect(result.current.open).toBe(false);

    // A loaded trigger: resolve at once, so the menu opens on the next click.
    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
    });
    expect(result.current.open).toBe(true);
    act(() => result.current.onOpenChange(false));
    expect(result.current.open).toBe(false);
  });

  it("after a close and reopen, waits for the reopen's own read", async () => {
    const first = deferred();
    const second = deferred();
    const ensure = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useGatedOpen(ensure));

    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
      result.current.onOpenChange(false);
      result.current.onOpenChange(true);
      await tick();
    });
    expect(ensure).toHaveBeenCalledTimes(2);

    await act(async () => {
      first.resolve();
      await tick();
    });
    // The read started before the close does not open the menu.
    expect(result.current.open).toBe(false);

    await act(async () => {
      second.resolve();
      await tick();
    });
    expect(result.current.open).toBe(true);
  });

  it("opens on a rejected read too", async () => {
    const ensure = vi.fn(() => Promise.reject(new Error("offline")));
    const { result } = renderHook(() => useGatedOpen(ensure));

    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
    });
    expect(result.current.open).toBe(true);
  });

  it("opens under StrictMode, which runs the mount effect twice", async () => {
    const ensure = vi.fn(() => Promise.resolve());
    const { result } = renderHook(() => useGatedOpen(ensure), {
      wrapper: StrictMode,
    });

    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
    });
    expect(result.current.open).toBe(true);
  });

  it("does not set state after unmount", async () => {
    const d = deferred();
    const ensure = vi.fn(() => d.promise);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useGatedOpen(ensure));

    await act(async () => {
      result.current.onOpenChange(true);
      await tick();
    });
    unmount();
    await act(async () => {
      d.resolve();
      await tick();
    });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
