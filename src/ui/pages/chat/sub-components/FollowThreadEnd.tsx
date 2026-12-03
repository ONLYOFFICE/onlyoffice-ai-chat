import { useEffect, type RefObject } from "react";
import { CONTENT_BELOW_THRESHOLD_PX, contentBelow } from "./useContentBelow";

type FollowThreadEndProps = {
  /** The message viewport — the scroll container itself. */
  viewportRef: RefObject<HTMLDivElement | null>;
};

/**
 * How long after an input event a scroll still counts as the reader's own.
 * It only has to cover the start of the movement: once a gesture has taken
 * the reader away from the end, nothing is pulled back until they return.
 */
const GESTURE_WINDOW_MS = 500;

const isCollapsed = (el: HTMLElement) =>
  el.clientHeight === 0 && el.scrollHeight === 0;

const isAtEnd = (el: HTMLElement) =>
  contentBelow(el) <= CONTENT_BELOW_THRESHOLD_PX;

/**
 * Keeps a reader who follows the thread at its end until they scroll away
 * themselves.
 *
 * The runtime's autoscroll decides "the reader scrolled up" from offsets
 * alone: `scrollTop` dropped while the content did not shrink. A host's
 * layout can produce exactly that while its window is resized — the panel
 * laid out taller for a moment and then shorter within one frame: the
 * browser clamps `scrollTop` to the taller box and keeps it, and the
 * runtime reads the clamp as the reader leaving (the desktop editors run
 * into this easily).
 * It stops following for the rest of the answer: the panel keeps showing
 * whatever was at its top, the reply grows out of sight below and the
 * scroll-to-bottom button shows.
 *
 * So following is ended here only by input — wheel, touch, keys, a
 * pointer on the viewport or its scrollbar, focus moving into it — and a
 * scroll nobody asked for that leaves a following reader above the end is
 * undone in the same frame. Writing the offset back to the end is also
 * what puts the runtime back on track: its next scroll event reads "at
 * bottom" and it resumes following.
 *
 * A picture finishing its load grows the thread with no mutation and no
 * scroll event, which the runtime does not see at all (a generated image
 * hydrates its stored ref first and measures nothing until its bytes
 * arrive), so a following reader is kept at the end then as well.
 *
 * A chat the host has hidden (`display: none`) is left alone.
 *
 * Renders nothing.
 */
const FollowThreadEnd = ({ viewportRef }: FollowThreadEndProps) => {
  useEffect(() => {
    const scroller = viewportRef.current;
    if (!scroller) return;
    const view = scroller.ownerDocument.defaultView;

    let following = true;
    let pointerHeld = false;
    let touching = false;
    let lastGestureAt = Number.NEGATIVE_INFINITY;

    const noteGesture = () => {
      lastGestureAt = Date.now();
    };
    const byReader = () =>
      pointerHeld || touching || Date.now() - lastGestureAt < GESTURE_WINDOW_MS;

    const pinToEnd = () => {
      scroller.scrollTop = scroller.scrollHeight;
    };

    const onScroll = () => {
      if (isCollapsed(scroller)) return;
      const atEnd = isAtEnd(scroller);
      if (byReader()) {
        following = atEnd;
        return;
      }
      if (atEnd) {
        following = true;
        return;
      }
      if (following) pinToEnd();
    };

    const onLoad = (event: Event) => {
      if (!(event.target instanceof HTMLImageElement)) return;
      if (!following || isCollapsed(scroller)) return;
      pinToEnd();
    };

    // A scrollbar drag is a pointer held on the viewport itself; it may be
    // released anywhere, so the release is listened for on the window.
    const onPointerDown = () => {
      pointerHeld = true;
      noteGesture();
    };
    const onPointerUp = () => {
      if (!pointerHeld) return;
      pointerHeld = false;
      noteGesture();
    };
    // A fling keeps scrolling after the finger is lifted; the window from
    // the lift covers the part of it that decides where the reader is.
    const onTouchStart = () => {
      touching = true;
      noteGesture();
    };
    const onTouchEnd = () => {
      touching = false;
      noteGesture();
    };

    const gestures = ["wheel", "touchmove", "keydown", "focusin"] as const;
    for (const type of gestures) {
      scroller.addEventListener(type, noteGesture, { passive: true });
    }
    scroller.addEventListener("pointerdown", onPointerDown, { passive: true });
    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchEnd, { passive: true });
    view?.addEventListener("pointerup", onPointerUp, { passive: true });
    view?.addEventListener("pointercancel", onPointerUp, { passive: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // `load` does not bubble, so it is caught in the capture phase.
    scroller.addEventListener("load", onLoad, true);

    return () => {
      for (const type of gestures) {
        scroller.removeEventListener(type, noteGesture);
      }
      scroller.removeEventListener("pointerdown", onPointerDown);
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
      view?.removeEventListener("pointerup", onPointerUp);
      view?.removeEventListener("pointercancel", onPointerUp);
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("load", onLoad, true);
    };
  }, [viewportRef]);

  return null;
};

export { FollowThreadEnd };
export type { FollowThreadEndProps };
