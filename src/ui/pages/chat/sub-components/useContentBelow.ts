import { useEffect, useState, type RefObject } from "react";

/**
 * How far below the visible part the thread has to go on before the
 * scroll-to-bottom button is worth showing. A few pixels, not one: see
 * `useContentBelow`.
 */
export const CONTENT_BELOW_THRESHOLD_PX = 4;

/** How much of the thread lies below what the viewport shows. */
export const contentBelow = (el: HTMLElement) =>
  el.scrollHeight - el.clientHeight - el.scrollTop;

/**
 * Whether the thread goes on below what the viewport shows, by more than
 * `threshold` pixels.
 *
 * The runtime's "at the bottom" test allows one pixel. On send it pins the
 * new user message to the top and reserves the room under it from
 * `offsetTop` / `offsetHeight`, which are whole CSS pixels; with the page
 * zoomed (200%) the layout falls on fractions of a pixel, the reserve is
 * rounded off by more than that pixel, and the runtime reports the reader
 * as not at the bottom of a thread with nothing left to scroll - the
 * scroll-to-bottom button showed right after the first question. The
 * viewport's own geometry is the answer to "is there anything below".
 *
 * Re-read on scroll, on a resize of the viewport and on any change of the
 * thread inside it (a message streaming in, a picture loading), once a
 * frame at most.
 */
export const useContentBelow = (
  viewportRef: RefObject<HTMLElement | null>,
  threshold = CONTENT_BELOW_THRESHOLD_PX
) => {
  const [hasContentBelow, setHasContentBelow] = useState(false);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    let frame: number | null = null;
    const measure = () => {
      frame = null;
      setHasContentBelow(contentBelow(viewport) > threshold);
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(measure);
    };

    measure();
    viewport.addEventListener("scroll", schedule, { passive: true });
    // A picture that finishes loading grows the thread with no mutation;
    // `load` does not bubble, so it is caught in the capture phase.
    viewport.addEventListener("load", schedule, true);
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    resizeObserver?.observe(viewport);
    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(schedule);
    mutationObserver?.observe(viewport, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      viewport.removeEventListener("scroll", schedule);
      viewport.removeEventListener("load", schedule, true);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [viewportRef, threshold]);

  return hasContentBelow;
};
