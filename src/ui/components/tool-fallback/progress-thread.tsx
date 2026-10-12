import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useI18n } from "../../providers/LocalesProvider";
import { LoadingDots } from "../loading-dots";
import type { Progress } from "../../../shared/tool-progress";

// Steps shown before the "earlier steps" toggle: the current one and the
// two before it, enough to see the tool moving without pushing the reply.
const VISIBLE_STEPS = 3;

const LINE_COLOR = "var(--chat-message-tool-call-progress-line-color)";
const STEP_COLOR = "var(--chat-message-tool-call-progress-step-color)";
const CURRENT_COLOR = "var(--chat-message-tool-call-progress-current-color)";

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

// Keys that survive the log dropping its oldest entries: an entry is its
// message and how many entries before it carry the same one. Updating the
// numbers of the last entry keeps its key, so only a new step fades in.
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
 */
export const ProgressThread = ({
  entries,
}: {
  entries: readonly Progress[];
}) => {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const [showAll, setShowAll] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  // The toggle goes away once used; keyboard focus moves to the thread it
  // revealed instead of falling back to the page.
  useEffect(() => {
    if (showAll) threadRef.current?.focus();
  }, [showAll]);

  const hidden = showAll ? 0 : Math.max(0, entries.length - VISIBLE_STEPS);
  const lastIndex = entries.length - 1;
  const keys = keysOf(entries);

  return (
    <div
      ref={threadRef}
      tabIndex={-1}
      data-testid="tool-call-progress"
      className="ms-[11px] flex flex-col gap-[4px] border-s py-[2px] ps-[22px] outline-none"
      style={{ borderColor: LINE_COLOR }}
    >
      {hidden > 0 ? (
        <button
          type="button"
          data-testid="tool-call-progress-earlier"
          onClick={() => setShowAll(true)}
          className="self-start cursor-pointer text-start underline decoration-dotted underline-offset-[3px]"
          style={{ color: STEP_COLOR }}
        >
          {t("ToolCallProgressEarlier").replace("{{count}}", String(hidden))}
        </button>
      ) : null}
      {entries.slice(hidden).map((entry, i) => {
        const index = hidden + i;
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
              // Centred on the first line (the widget's line height is 1.3333em).
              className="absolute -start-[26px] top-[0.6667em] size-[7px] -translate-y-1/2 rounded-full border"
              style={{
                borderColor: isCurrent ? CURRENT_COLOR : STEP_COLOR,
                background: isCurrent ? "var(--background-normal)" : STEP_COLOR,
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
  );
};

export default ProgressThread;
