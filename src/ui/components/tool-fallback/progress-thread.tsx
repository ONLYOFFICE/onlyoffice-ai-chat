import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useI18n } from "../../providers/LocalesProvider";
import { LoadingDots } from "../loading-dots";

// Steps shown before the "earlier steps" toggle: the current one and the
// two before it, enough to see the tool moving without pushing the reply.
const VISIBLE_STEPS = 3;

const LINE_COLOR = "var(--chat-message-tool-call-progress-line-color)";
const STEP_COLOR = "var(--chat-message-tool-call-progress-step-color)";
const CURRENT_COLOR = "var(--chat-message-tool-call-progress-current-color)";

/**
 * The steps a running tool reports (`artifact.progress`, see
 * `shared/tool-progress`) as a thread hanging off the tool-card header: a hairline down from the tool glyph's centre, a dot per finished
 * step, a pulsing ring on the current (last) one. The line sits under the
 * 24px glyph (start margin 11px) and the step text lines up with the
 * header label (24px glyph + 10px gap).
 */
export const ProgressThread = ({ steps }: { steps: readonly string[] }) => {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const [showAll, setShowAll] = useState(false);

  const hidden = showAll ? 0 : Math.max(0, steps.length - VISIBLE_STEPS);
  const lastIndex = steps.length - 1;

  return (
    <div
      data-testid="tool-call-progress"
      className="ms-[11px] flex flex-col gap-[4px] border-s py-[2px] ps-[22px]"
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
      {steps.slice(hidden).map((step, i) => {
        const index = hidden + i;
        const isCurrent = index === lastIndex;
        return (
          <motion.div
            // Steps only ever append, so the index is a stable key and only
            // the newcomer fades in.
            key={index}
            data-testid="tool-call-progress-step"
            data-current={isCurrent || undefined}
            initial={reduceMotion ? false : { opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className={`relative min-w-0 ${isCurrent ? "" : "truncate"}`}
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
            {step}
            {isCurrent ? <LoadingDots /> : null}
          </motion.div>
        );
      })}
    </div>
  );
};

export default ProgressThread;
