import { useLayoutEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { LoadingDots } from "../loading-dots";
import type { Progress } from "../../../shared/tool-progress";

// How close to the bottom the log counts as following the newest step.
const STICK_THRESHOLD = 8;

const LINE_COLOR = "var(--chat-message-tool-call-progress-line-color)";
const STEP_COLOR = "var(--chat-message-tool-call-progress-step-color)";
const CURRENT_COLOR = "var(--chat-message-tool-call-progress-current-color)";
const PANEL_COLOR = "var(--chat-message-tool-call-body-background-color)";

// Share of `total` done; a progress without a total says nothing a reader
// can use as a share.
const percentOf = ({ progress, total }: Progress): string | undefined =>
  total !== undefined && total > 0
    ? `${Math.min(100, Math.max(0, Math.round((progress / total) * 100)))}%`
    : undefined;

// The label of an entry without a message: its share, or the bare progress
// value when the tool gave no total.
const numbersOf = (entry: Progress): string =>
  percentOf(entry) ?? String(entry.progress);

// Stable keys: an entry is its message and how many entries before it carry
// the same one. Updating the numbers of the last entry keeps its key, so
// only a new step fades in.
const keysOf = (entries: readonly Progress[]): string[] => {
  const seen = new Map<string, number>();
  return entries.map(({ message = "" }) => {
    const n = seen.get(message) ?? 0;
    seen.set(message, n + 1);
    return `${n}:${message}`;
  });
};

/**
 * The MCP-shaped progress a running tool reports (`artifact.progress`, see
 * `shared/tool-progress`) as a thread hanging off the tool-card header: a
 * hairline down from the tool glyph's centre, a dot per finished step (one
 * per message), a pulsing ring on the current (last) one, with the share
 * done when the tool gives a total. The line sits under the 24px glyph
 * (start margin 11px) and the step text lines up with the header label
 * (24px glyph + 10px gap).
 *
 * The whole log is kept and scrolls inside a panel about five steps tall
 * (the tool card body's background), so a long run does not push the reply
 * down. The box follows the newest step
 * until the reader scrolls up, and again once they scroll back down.
 */
export const ProgressThread = ({
  entries,
}: {
  entries: readonly Progress[];
}) => {
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const lastIndex = entries.length - 1;
  const keys = keysOf(entries);
  const last = entries[lastIndex];

  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (box && stickRef.current) box.scrollTop = box.scrollHeight;
  }, [entries.length, last?.message, last?.progress]);

  return (
    <div
      ref={scrollRef}
      data-testid="tool-call-progress"
      onScroll={(event) => {
        const box = event.currentTarget;
        stickRef.current =
          box.scrollHeight - box.scrollTop - box.clientHeight <= STICK_THRESHOLD;
      }}
      // A panel like the tool card's body, so the log scrolls inside a
      // surface rather than being cut off in the open. No start padding: the
      // hairline stays under the header glyph. The vertical padding keeps
      // the current step's pulse inside the clipped box.
      className="mt-[4px] max-h-[calc(5lh+40px)] overflow-y-auto overflow-x-hidden rounded-[12px] py-[8px] pe-[12px]"
      style={{ background: PANEL_COLOR }}
    >
      <div
        className="ms-[11px] flex flex-col gap-[4px] border-s py-[2px] ps-[22px]"
        style={{ borderColor: LINE_COLOR }}
      >
        {entries.map((entry, index) => {
          const isCurrent = index === lastIndex;
          const percent = isCurrent ? percentOf(entry) : undefined;
          const label = entry.message ?? numbersOf(entry);
          return (
            <motion.div
              key={keys[index]}
              data-testid="tool-call-progress-step"
              data-current={isCurrent || undefined}
              initial={reduceMotion ? false : { opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              // Not clipped itself: the marker hangs outside its start edge.
              // A finished step's text is truncated in the span below.
              className="relative min-w-0"
              style={{ color: isCurrent ? CURRENT_COLOR : STEP_COLOR }}
            >
              <span
                aria-hidden="true"
                // Centred on the hairline and on the first line, whatever
                // line height the message gives the step (`lh`).
                className="absolute -start-[26px] top-[0.5lh] size-[7px] -translate-y-1/2 rounded-full border"
                style={{
                  borderColor: isCurrent ? CURRENT_COLOR : STEP_COLOR,
                  background: isCurrent ? PANEL_COLOR : STEP_COLOR,
                }}
              >
                {isCurrent && !reduceMotion ? (
                  <motion.span
                    className="absolute inset-[-1px] rounded-full border"
                    style={{ borderColor: CURRENT_COLOR }}
                    animate={{ scale: [1, 2.2], opacity: [0.6, 0] }}
                    transition={{
                      duration: 1.4,
                      repeat: Infinity,
                      ease: "easeOut",
                    }}
                  />
                ) : null}
              </span>
              {isCurrent ? (
                label
              ) : (
                <span className="block truncate">{label}</span>
              )}
              {isCurrent ? <LoadingDots /> : null}
              {percent && entry.message ? (
                <span
                  data-testid="tool-call-progress-percent"
                  className="ms-[6px] tabular-nums"
                  style={{ color: STEP_COLOR }}
                >
                  {percent}
                </span>
              ) : null}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
};

export default ProgressThread;
