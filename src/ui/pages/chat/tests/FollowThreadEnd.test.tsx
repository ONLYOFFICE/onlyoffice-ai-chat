// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { createRef } from "react";

import { FollowThreadEnd } from "../sub-components/FollowThreadEnd";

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
  const clamp = () => {
    top = Math.min(Math.max(0, top), Math.max(0, height - client));
  };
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
      top = value;
      clamp();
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
    /** The viewport is laid out at a new height; the offset is clamped. */
    resize: (to: number) => {
      client = to;
      clamp();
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
  return render(<FollowThreadEnd viewportRef={ref} />);
};

/** `load` does not bubble: dispatched on the image as the browser does. */
const load = (img: HTMLImageElement) =>
  act(() => {
    img.dispatchEvent(new Event("load"));
  });

/** A scroll nobody asked for: the runtime, a clamp, the host's layout. */
const scroll = (el: HTMLDivElement, top?: number) =>
  act(() => {
    if (top !== undefined) el.scrollTop = top;
    el.dispatchEvent(new Event("scroll"));
  });

/** The reader turning the wheel, and the scroll it causes. */
const wheel = (el: HTMLDivElement, top: number) => {
  act(() => {
    el.dispatchEvent(new Event("wheel"));
  });
  scroll(el, top);
};

/** A button pressed on the viewport; `0` is the primary one. */
const press = (el: HTMLDivElement, button: number) =>
  act(() => {
    el.dispatchEvent(
      new MouseEvent("pointerdown", { button, buttons: 1 << button })
    );
  });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("FollowThreadEnd", () => {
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

  it("leaves a viewport mounted above the end where it is", () => {
    // A position the host restored, with no scroll event after the mount.
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 200,
    });
    mount(v.el);

    v.grow(300);
    load(v.img);

    expect(v.el.scrollTop).toBe(200);
  });

  it("follows after the runtime scrolled to the end", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 0,
    });
    mount(v.el);
    wheel(v.el, 100);
    vi.advanceTimersByTime(1000);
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
    wheel(v.el, 200);

    v.grow(680);
    load(v.img);

    expect(v.el.scrollTop).toBe(200);
  });

  it("takes a scrollbar drag released outside the viewport as the reader's", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    mount(v.el);
    press(v.el, 0);
    vi.advanceTimersByTime(2000);
    // The panel is resized while the thumb is dragged, so only the held
    // button tells this scroll from a clamp.
    v.resize(380);
    scroll(v.el, 200);
    act(() => {
      window.dispatchEvent(new MouseEvent("pointerup"));
    });

    expect(v.el.scrollTop).toBe(200);
  });

  it("does not take a right-click as a drag that holds off the clamp fix", () => {
    // The context menu takes the release: no pointerup ever arrives.
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);
    press(v.el, 2);
    vi.advanceTimersByTime(2000);

    v.resize(800);
    v.resize(400);
    scroll(v.el);

    expect(v.el.scrollTop).toBe(2000 - 400);
  });

  it.each([
    [
      "the context menu opened",
      () => window.dispatchEvent(new MouseEvent("contextmenu")),
    ],
    ["the window lost focus", () => window.dispatchEvent(new Event("blur"))],
    [
      "the pointer moved with no button down",
      () => window.dispatchEvent(new MouseEvent("pointermove", { buttons: 0 })),
    ],
  ])("drops a held button whose release went unseen once %s", (_, signal) => {
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);
    press(v.el, 0);
    act(signal);
    vi.advanceTimersByTime(2000);

    v.resize(800);
    v.resize(400);
    scroll(v.el);

    expect(v.el.scrollTop).toBe(2000 - 400);
  });

  it("keeps a drag held while the pointer moves with the button down", () => {
    const v = makeViewport({
      scrollHeight: 1000,
      clientHeight: 400,
      scrollTop: 600,
    });
    mount(v.el);
    press(v.el, 0);
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { buttons: 1 }));
    });
    vi.advanceTimersByTime(2000);
    v.resize(380);
    scroll(v.el, 200);

    expect(v.el.scrollTop).toBe(200);
  });

  it("leaves a find-in-page jump that shares a frame with a streamed token", () => {
    // One coalesced scroll event sees both the jump and the grown content.
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);

    v.grow(40);
    scroll(v.el, 300);

    expect(v.el.scrollTop).toBe(300);
  });

  it("puts a following reader back at the end when a resize clamps the offset", () => {
    // Laid out taller for a moment and then back shorter within one frame:
    // the clamp to the taller box survives, and it reads as a scroll up.
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);

    v.resize(800);
    v.resize(400);
    scroll(v.el);

    expect(v.el.scrollTop).toBe(2000 - 400);
  });

  it("does not pull back a reader who scrolled away before the resize", () => {
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);
    wheel(v.el, 300);
    vi.advanceTimersByTime(1000);

    v.resize(400);
    scroll(v.el, 250);

    expect(v.el.scrollTop).toBe(250);
  });

  it("follows again once the reader is back at the end", () => {
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);
    wheel(v.el, 300);
    wheel(v.el, 1400);
    vi.advanceTimersByTime(1000);

    v.resize(800);
    v.resize(400);
    scroll(v.el);

    expect(v.el.scrollTop).toBe(2000 - 400);
  });

  it("takes a key pressed while focus is on the body as the reader's", () => {
    // After a click on message text focus stays on the body: PageUp scrolls
    // the thread although the key never reaches the viewport.
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "PageUp", bubbles: true })
      );
    });
    scroll(v.el, 800);

    v.grow(300);
    load(v.img);

    expect(v.el.scrollTop).toBe(800);
  });

  it("leaves a scroll with no input and no layout change to the reader", () => {
    // Find-in-page and screen readers scroll without sending input events.
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);

    scroll(v.el, 300);
    v.grow(300);
    load(v.img);

    expect(v.el.scrollTop).toBe(300);
  });

  it("does not take typing in a field as the reader scrolling", () => {
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    mount(v.el);
    act(() => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", bubbles: true })
      );
    });

    v.resize(800);
    v.resize(400);
    scroll(v.el);

    expect(v.el.scrollTop).toBe(2000 - 400);
  });

  it("undoes a clamp that leaves the viewport at its old height during a window resize", () => {
    const v = makeViewport({
      scrollHeight: 2000,
      clientHeight: 600,
      scrollTop: 1400,
    });
    mount(v.el);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    v.resize(800);
    v.resize(600);
    scroll(v.el);

    expect(v.el.scrollTop).toBe(2000 - 600);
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
    v.resize(800);
    v.resize(400);
    scroll(v.el);

    // Only the clamp to the taller box: nothing put it back at the end.
    expect(v.el.scrollTop).toBe(500);
  });
});
