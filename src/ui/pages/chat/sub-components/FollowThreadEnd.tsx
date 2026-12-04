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

/**
 * How long after a window resize a scroll nobody asked for still counts as
 * a clamp: the host may lay the panel out taller and back within one frame,
 * leaving the viewport's metrics exactly as they were before.
 */
const RESIZE_WINDOW_MS = 500;

/**
 * Keys typed into a field move its caret, not the thread, so they are not
 * a sign of the reader scrolling.
 */
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** `MouseEvent.button` of the primary button, the one that drags a scrollbar. */
const PRIMARY_BUTTON = 0;

/** The primary button's bit in `MouseEvent.buttons`. */
const PRIMARY_BUTTONS_BIT = 1;

const isCollapsed = (el: HTMLElement) =>
  el.clientHeight === 0 && el.scrollHeight === 0;

const isAtEnd = (el: HTMLElement) =>
  contentBelow(el) <= CONTENT_BELOW_THRESHOLD_PX;

const isEditable = (target: EventTarget | null) =>
  target instanceof Element && target.closest(EDITABLE_SELECTOR) !== null;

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
 * So a scroll that follows input — wheel, touch, a pointer on the viewport
 * or its scrollbar, focus moving into it, a key pressed anywhere in the
 * document outside a field — is the reader's. Keys are listened for on the
 * document because after a click on message text focus stays on the body,
 * and PageUp or the arrows still scroll the thread.
 * A scroll with no input before it is undone in the same frame only when
 * it looks like a clamp: the viewport changed height since the last
 * scroll, or the window was just resized. Otherwise it came from something
 * that sends no input to the page — find-in-page, a screen reader — and it
 * is the reader's as well. The content's height is no sign of a clamp:
 * content growing never moves the offset, and content shrinking clamps it
 * to the new end, where the reader stays followed anyway. While a reply
 * streams it changes all the time, and taking it as a clamp would undo a
 * find-in-page jump whose scroll event shares a frame with a new token.
 * Writing the offset back to the end is also what puts the runtime back on
 * track: its next scroll event reads "at bottom" and it resumes following.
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
    const doc = scroller.ownerDocument;
    const view = doc.defaultView;

    // Where the viewport is at mount, not an assumed end: a host may have
    // restored a scrolled-up position with no scroll event after it.
    let following = isAtEnd(scroller);
    let pointerHeld = false;
    let touching = false;
    let lastGestureAt = Number.NEGATIVE_INFINITY;
    let lastResizeAt = Number.NEGATIVE_INFINITY;
    let seenClientHeight = scroller.clientHeight;

    const noteGesture = () => {
      lastGestureAt = Date.now();
    };
    const byReader = () =>
      pointerHeld || touching || Date.now() - lastGestureAt < GESTURE_WINDOW_MS;

    const noteResize = () => {
      lastResizeAt = Date.now();
    };
    /** Whether the viewport was resized since the last scroll, which a clamp needs. */
    const takeRelayout = () => {
      const changed =
        scroller.clientHeight !== seenClientHeight ||
        Date.now() - lastResizeAt < RESIZE_WINDOW_MS;
      seenClientHeight = scroller.clientHeight;
      return changed;
    };

    const pinToEnd = () => {
      scroller.scrollTop = scroller.scrollHeight;
    };

    const onScroll = () => {
      if (isCollapsed(scroller)) return;
      const atEnd = isAtEnd(scroller);
      const relaidOut = takeRelayout();
      if (byReader()) {
        following = atEnd;
        return;
      }
      if (atEnd) {
        following = true;
        return;
      }
      if (!following) return;
      if (relaidOut) pinToEnd();
      else following = false;
    };

    const onLoad = (event: Event) => {
      if (!(event.target instanceof HTMLImageElement)) return;
      if (!following || isCollapsed(scroller)) return;
      pinToEnd();
    };

    // A scrollbar drag is the primary button held on the viewport itself; it
    // may be released anywhere, so the release is listened for on the window.
    const onPointerDown = (event: MouseEvent) => {
      noteGesture();
      if (event.button === PRIMARY_BUTTON) pointerHeld = true;
    };
    const onPointerUp = () => {
      if (!pointerHeld) return;
      pointerHeld = false;
      noteGesture();
    };
    // The release can still go unseen: a context menu (ctrl+click on macOS)
    // takes it, or it lands outside the frame the chat lives in. A held flag
    // left behind would read every later clamp as the reader's, so it is
    // dropped as soon as anything shows the button is no longer down.
    const dropPointer = () => {
      pointerHeld = false;
    };
    const onPointerMove = (event: MouseEvent) => {
      if (pointerHeld && (event.buttons & PRIMARY_BUTTONS_BIT) === 0) {
        dropPointer();
      }
    };
    const onVisibilityChange = () => {
      if (doc.visibilityState === "hidden") dropPointer();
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isEditable(event.target)) noteGesture();
    };

    const gestures = ["wheel", "touchmove", "focusin"] as const;
    for (const type of gestures) {
      scroller.addEventListener(type, noteGesture, { passive: true });
    }
    // Captured so a handler that stops propagation cannot hide the key.
    doc.addEventListener("keydown", onKeyDown, { capture: true });
    view?.addEventListener("resize", noteResize, { passive: true });
    scroller.addEventListener("pointerdown", onPointerDown, { passive: true });
    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchEnd, { passive: true });
    view?.addEventListener("pointerup", onPointerUp, { passive: true });
    view?.addEventListener("pointercancel", onPointerUp, { passive: true });
    view?.addEventListener("pointermove", onPointerMove, { passive: true });
    view?.addEventListener("contextmenu", dropPointer, { passive: true });
    view?.addEventListener("blur", dropPointer, { passive: true });
    doc.addEventListener("visibilitychange", onVisibilityChange, {
      passive: true,
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // `load` does not bubble, so it is caught in the capture phase.
    scroller.addEventListener("load", onLoad, true);

    return () => {
      for (const type of gestures) {
        scroller.removeEventListener(type, noteGesture);
      }
      doc.removeEventListener("keydown", onKeyDown, { capture: true });
      view?.removeEventListener("resize", noteResize);
      scroller.removeEventListener("pointerdown", onPointerDown);
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
      view?.removeEventListener("pointerup", onPointerUp);
      view?.removeEventListener("pointercancel", onPointerUp);
      view?.removeEventListener("pointermove", onPointerMove);
      view?.removeEventListener("contextmenu", dropPointer);
      view?.removeEventListener("blur", dropPointer);
      doc.removeEventListener("visibilitychange", onVisibilityChange);
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("load", onLoad, true);
    };
  }, [viewportRef]);

  return null;
};

export { FollowThreadEnd };
export type { FollowThreadEndProps };
