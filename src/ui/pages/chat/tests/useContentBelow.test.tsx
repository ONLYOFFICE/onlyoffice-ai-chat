// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createRef, type RefObject } from "react";

import {
  contentBelow,
  useContentBelow,
} from "../sub-components/useContentBelow";

/** A scroll container with settable metrics: jsdom has no layout. */
const makeViewport = (metrics: {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}) => {
  const el = document.createElement("div");
  const state = { ...metrics };
  for (const key of ["scrollHeight", "clientHeight", "scrollTop"] as const) {
    Object.defineProperty(el, key, {
      get: () => state[key],
      set: (value: number) => {
        state[key] = value;
      },
      configurable: true,
    });
  }
  document.body.appendChild(el);
  return { el, state };
};

const refTo = (el: HTMLDivElement) => {
  const ref = createRef<HTMLDivElement>() as RefObject<HTMLDivElement | null>;
  (ref as { current: HTMLDivElement | null }).current = el;
  return ref;
};

describe("useContentBelow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("sees nothing below a thread that fits the viewport", () => {
    const { el } = makeViewport({
      scrollHeight: 400,
      clientHeight: 600,
      scrollTop: 0,
    });
    const { result } = renderHook(() => useContentBelow(refTo(el)));
    expect(result.current).toBe(false);
  });

  // A zoomed page: the runtime rounds its reserve under the pinned user
  // message off by more than its one-pixel slack, so it takes the reader as
  // not at the bottom; the viewport is within a pixel and a half of its end.
  it("sees nothing below when the end is a fraction of a few pixels away", () => {
    const { el } = makeViewport({
      scrollHeight: 1201.5,
      clientHeight: 600,
      scrollTop: 600,
    });
    expect(contentBelow(el)).toBe(1.5);
    const { result } = renderHook(() => useContentBelow(refTo(el)));
    expect(result.current).toBe(false);
  });

  it("sees the thread below once the reader scrolls up, and nothing once back at the end", () => {
    const { el, state } = makeViewport({
      scrollHeight: 1200,
      clientHeight: 600,
      scrollTop: 600,
    });
    const { result } = renderHook(() => useContentBelow(refTo(el)));
    expect(result.current).toBe(false);

    state.scrollTop = 200;
    act(() => {
      el.dispatchEvent(new Event("scroll"));
      vi.runAllTimers();
    });
    expect(result.current).toBe(true);

    state.scrollTop = 600;
    act(() => {
      el.dispatchEvent(new Event("scroll"));
      vi.runAllTimers();
    });
    expect(result.current).toBe(false);
  });

  it("sees a picture that loads below the end of the thread", () => {
    const { el, state } = makeViewport({
      scrollHeight: 1200,
      clientHeight: 600,
      scrollTop: 600,
    });
    const img = document.createElement("img");
    el.appendChild(img);
    const { result } = renderHook(() => useContentBelow(refTo(el)));
    expect(result.current).toBe(false);

    state.scrollHeight = 1500;
    act(() => {
      img.dispatchEvent(new Event("load"));
      vi.runAllTimers();
    });
    expect(result.current).toBe(true);
  });
});
