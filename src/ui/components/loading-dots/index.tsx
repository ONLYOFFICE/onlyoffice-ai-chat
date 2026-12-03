import { useEffect, useState } from "react";

/** How long each frame (".", "..", "...") stays on screen. */
const STEP_MS = 400;
const DOT_COUNT = 3;

const prefersReducedMotion = (): boolean => {
  try {
    return (
      typeof window !== "undefined" &&
      !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
};

/**
 * Dots trailing a running block's label, typed out one by one and reset
 * (`.` → `..` → `...` → `.`) — a "still working" cue that catches the eye
 * better than a fade. Hidden dots keep their width, so whatever follows
 * the label (the elapsed time) does not jitter. With reduced motion all
 * three stay on. Decorative, so it's hidden from assistive tech.
 *
 * Shared by the tool-call header and the reasoning ("Thinking") header so the
 * two read as the same kind of aside.
 */
export const LoadingDots = () => {
  const [reduceMotion] = useState(prefersReducedMotion);
  const [visible, setVisible] = useState(reduceMotion ? DOT_COUNT : 1);

  useEffect(() => {
    if (reduceMotion) return;
    const id = setInterval(
      () => setVisible((n) => (n % DOT_COUNT) + 1),
      STEP_MS
    );
    return () => clearInterval(id);
  }, [reduceMotion]);

  return (
    <span aria-hidden="true" data-testid="loading-dots">
      {Array.from({ length: DOT_COUNT }, (_, i) => (
        <span key={i} className={i < visible ? undefined : "invisible"}>
          .
        </span>
      ))}
    </span>
  );
};

export default LoadingDots;
