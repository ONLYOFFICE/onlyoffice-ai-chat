// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { createRef } from "react";

import {
  SCROLLBAR_WIDTH_VAR,
  TrackScrollbarWidth,
} from "../sub-components/TrackScrollbarWidth";

/** jsdom has no layout: the outer and inner widths are set by hand. */
const makeViewport = (offsetWidth: number, clientWidth: number) => {
  const el = document.createElement("div") as HTMLDivElement;
  let outer = offsetWidth;
  let inner = clientWidth;
  Object.defineProperty(el, "offsetWidth", {
    get: () => outer,
    configurable: true,
  });
  Object.defineProperty(el, "clientWidth", {
    get: () => inner,
    configurable: true,
  });
  document.body.appendChild(el);
  return {
    el,
    resize: (nextOuter: number, nextInner: number) => {
      outer = nextOuter;
      inner = nextInner;
    },
  };
};

/** Captures the observer callbacks so a resize can be fired by hand. */
let observed: { callback: () => void; disconnected: boolean }[] = [];

class FakeResizeObserver {
  private entry: { callback: () => void; disconnected: boolean };
  constructor(callback: () => void) {
    this.entry = { callback, disconnected: false };
    observed.push(this.entry);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.entry.disconnected = true;
  }
}

const fireResize = () =>
  act(() => {
    observed.filter((o) => !o.disconnected).forEach((o) => o.callback());
  });

const mount = (viewport: HTMLDivElement) => {
  const ref = createRef<HTMLDivElement>();
  (ref as { current: HTMLDivElement | null }).current = viewport;
  return render(<TrackScrollbarWidth viewportRef={ref} />);
};

const original = globalThis.ResizeObserver;

beforeEach(() => {
  observed = [];
  globalThis.ResizeObserver =
    FakeResizeObserver as unknown as typeof ResizeObserver;
});

afterEach(() => {
  globalThis.ResizeObserver = original;
  document.body.innerHTML = "";
});

describe("TrackScrollbarWidth", () => {
  it("publishes 0px while the viewport does not scroll", () => {
    const { el } = makeViewport(400, 400);
    mount(el);
    expect(el.style.getPropertyValue(SCROLLBAR_WIDTH_VAR)).toBe("0px");
  });

  it("publishes the scrollbar width once the thread overflows", () => {
    const viewport = makeViewport(400, 400);
    mount(viewport.el);

    viewport.resize(400, 392);
    fireResize();

    expect(viewport.el.style.getPropertyValue(SCROLLBAR_WIDTH_VAR)).toBe(
      "8px"
    );
  });

  it("drops back to 0px when the scrollbar goes away", () => {
    const viewport = makeViewport(400, 389);
    mount(viewport.el);
    expect(viewport.el.style.getPropertyValue(SCROLLBAR_WIDTH_VAR)).toBe(
      "11px"
    );

    viewport.resize(400, 400);
    fireResize();

    expect(viewport.el.style.getPropertyValue(SCROLLBAR_WIDTH_VAR)).toBe(
      "0px"
    );
  });

  it("measures 0px for a viewport the host has hidden", () => {
    const viewport = makeViewport(400, 392);
    mount(viewport.el);

    viewport.resize(0, 0);
    fireResize();

    expect(viewport.el.style.getPropertyValue(SCROLLBAR_WIDTH_VAR)).toBe(
      "0px"
    );
  });

  it("stops observing and clears the property on unmount", () => {
    const { el } = makeViewport(400, 392);
    const { unmount } = mount(el);

    unmount();

    expect(observed.every((o) => o.disconnected)).toBe(true);
    expect(el.style.getPropertyValue(SCROLLBAR_WIDTH_VAR)).toBe("");
  });
});
