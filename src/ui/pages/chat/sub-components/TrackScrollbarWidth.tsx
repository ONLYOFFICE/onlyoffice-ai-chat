import { useEffect, type RefObject } from "react";

export type TrackScrollbarWidthProps = {
  /** The scroll container whose scrollbar is measured. */
  viewportRef: RefObject<HTMLDivElement | null>;
};

/** The custom property the measured width is published under. */
export const SCROLLBAR_WIDTH_VAR = "--thread-scrollbar-width";

/**
 * Publishes the width of the scroll container's own scrollbar as
 * `--thread-scrollbar-width` on the container, `0px` while it has none.
 *
 * The thread column is centred inside the scroll container, the composer
 * below it is centred in the full panel. A classic scrollbar (Windows,
 * Linux, the desktop editors) takes its width out of the container's
 * content box the moment the thread overflows, so the column's centre
 * moved by half of it and the messages stopped lining up with the
 * composer. `Thread.css` pads the container's start edge by this width,
 * as far as the space beside the column allows, to keep both centred on
 * the same line. Overlay scrollbars (macOS) take no room and measure 0.
 *
 * The container's content box shrinks and grows as the scrollbar comes
 * and goes, which is what the resize observer reports. The containers
 * this is used on have no border, so the difference between the outer
 * and the inner width is the scrollbar alone.
 *
 * Renders nothing.
 */
export const TrackScrollbarWidth = ({
  viewportRef,
}: TrackScrollbarWidthProps) => {
  useEffect(() => {
    const scroller = viewportRef.current;
    if (!scroller) return;

    let published = -1;
    const measure = () => {
      const width = Math.max(0, scroller.offsetWidth - scroller.clientWidth);
      if (width === published) return;
      published = width;
      scroller.style.setProperty(SCROLLBAR_WIDTH_VAR, `${width}px`);
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      scroller.style.removeProperty(SCROLLBAR_WIDTH_VAR);
    };
  }, [viewportRef]);

  return null;
};
