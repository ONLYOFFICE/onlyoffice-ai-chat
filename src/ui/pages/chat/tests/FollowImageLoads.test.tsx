// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { createRef } from "react";

import { FollowImageLoads } from "../sub-components/FollowImageLoads";

/**
 * A scroll container with settable metrics: jsdom has no layout, and it
 * does not clamp `scrollTop` to the scrollable range the way a browser
 * does, so the clamp is modelled here.
 */
const makeViewport = ({
  scrollHeight,
  clientHeight,
  scrollTop,
}: {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}) => {
  const el = document.createElement("div") as HTMLDivElement;
  let height = scrollHeight;
  let client = clientHeight;
  let top = 0;
  Object.defineProperty(el, "scrollHeight", {
    get: () => height,
    configurable: true,
  });
  Object.defineProperty(el, "clientHeight", {
    get: () => client,
    configurable: true,
  });
  Object.defineProperty(el, "scrollTop", {
    get: () => top,
    set: (value: number) => {
      top = Math.min(Math.max(0, value), Math.max(0, height - client));
    },
    configurable: true,
  });
  el.scrollTop = scrollTop;
  const img = document.createElement("img");
  el.appendChild(img);
  document.body.appendChild(el);
  return {
    el,
    img,
    /** The content grows, as a loaded picture makes it: no scroll event. */
    grow: (by: number) => {
      height += by;
    },
    collapse: () => {
      height = 0;
      client = 0;
    },
  };
};

const mount = (viewport: HTMLDivElement) => {
  const ref = createRef<HTMLDivElement>();
  (ref as { current: HTMLDivElement | null }).current = viewport;
  return render(<FollowImageLoads viewportRef={ref} />);
};

/** `load` does not bubble: dispatched on the image as the browser does. */
const load = (img: HTMLImageElement) =>
  act(() => {
    img.dispatchEvent(new Event("load"));
  });

const scroll = (el: HTMLDivElement, top: number) =>
  act(() => {
    el.scrollTop = top;
    el.dispatchEvent(new Event("scroll"));
  });

afterEach(() => {
  document.body.innerHTML = "";
});

describe("FollowImageLoads", () => {
  it("keeps a reader at the end when a picture loads and grows the thread", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    mount(v.el);

    v.grow(680);
    load(v.img);

    expect(v.el.scrollTop).toBe(1680 - 400);
  });

  it("follows after the runtime scrolled to the end", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 0,
    });
    mount(v.el);
    scroll(v.el, 600);

    v.grow(300);
    load(v.img);

    expect(v.el.scrollTop).toBe(900);
  });

  it("leaves a reader who scrolled up where they are", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    mount(v.el);
    scroll(v.el, 200);

    v.grow(680);
    load(v.img);

    expect(v.el.scrollTop).toBe(200);
  });

  it("ignores loads of anything but an image", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    const frame = document.createElement("iframe");
    v.el.appendChild(frame);
    mount(v.el);

    v.grow(300);
    act(() => {
      frame.dispatchEvent(new Event("load"));
    });

    expect(v.el.scrollTop).toBe(600);
  });

  it("does nothing while the host hides the chat", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    mount(v.el);
    v.collapse();
    // A scroll event read while collapsed must not change what was known.
    scroll(v.el, 0);

    load(v.img);

    expect(v.el.scrollTop).toBe(0);
  });

  it("stops listening once unmounted", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    const { unmount } = mount(v.el);
    unmount();

    v.grow(300);
    load(v.img);

    expect(v.el.scrollTop).toBe(600);
  });
});
