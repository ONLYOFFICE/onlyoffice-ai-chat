import { useEffect, type RefObject } from "react";

export type FollowImageLoadsProps = {
  /** The message viewport — the scroll container itself. */
  viewportRef: RefObject<HTMLDivElement | null>;
};

const isCollapsed = (el: HTMLElement) =>
  el.clientHeight === 0 && el.scrollHeight === 0;

/** The same test the runtime's autoscroll uses for "scrolled to the end". */
const isAtEnd = (el: HTMLElement) =>
  Math.abs(el.scrollHeight - el.scrollTop - el.clientHeight) < 1 ||
  el.scrollHeight <= el.clientHeight;

/**
 * Keeps a following reader at the end of the thread when a picture in it
 * finishes loading.
 *
 * The runtime's autoscroll reacts to DOM mutations and to the viewport's
 * own size, not to its content growing: an `<img>` is inserted while its
 * bytes are still on the way (a generated image hydrates its stored ref
 * first), measures nothing, and grows the thread by its full height once
 * it loads, which is no mutation. The reply under a generated image then
 * stayed below the fold until the reader scrolled.
 *
 * Image `load` events do not bubble, so they are caught in the capture
 * phase on the viewport. "Following" is read from the last scroll, as the
 * growth itself fires no scroll event: a reader who scrolled up to read is
 * left where they are. A chat the host has hidden (`display: none`) is
 * left alone too.
 *
 * Renders nothing.
 */
export const FollowImageLoads = ({ viewportRef }: FollowImageLoadsProps) => {
  useEffect(() => {
    const scroller = viewportRef.current;
    if (!scroller) return;

    let following = isAtEnd(scroller);

    const onScroll = () => {
      if (isCollapsed(scroller)) return;
      following = isAtEnd(scroller);
    };

    const onLoad = (event: Event) => {
      if (!(event.target instanceof HTMLImageElement)) return;
      if (!following || isCollapsed(scroller)) return;
      scroller.scrollTop = scroller.scrollHeight;
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("load", onLoad, true);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("load", onLoad, true);
    };
  }, [viewportRef]);

  return null;
};
