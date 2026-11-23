import { MessagePrimitive, useAuiState } from "@assistant-ui/react";
import { memo, useState } from "react";
import { compactionSummaryOf } from "../../../../core/actions/compaction";
import { cn } from "../../../../shared/utils";
import { useI18n } from "../../../providers/LocalesProvider";

/**
 * How a compaction summary is drawn in the thread: a muted divider saying
 * the earlier turns were folded, with the summary itself behind a toggle.
 * The message keeps user role in storage (that is what the model reads),
 * so `UserMessage` hands it over here instead of drawing a bubble — and
 * there is no action bar: a summary is not something to copy, edit or
 * save as a prompt.
 */
const CompactionDivider = memo(() => {
  const message = useAuiState((s) => s.message);
  const { t, isRTL } = useI18n();
  const [open, setOpen] = useState(false);
  const summary = compactionSummaryOf(message);

  return (
    <MessagePrimitive.Root asChild>
      <div
        dir={isRTL ? "rtl" : "ltr"}
        data-role="user"
        data-testid="compaction-divider"
        className="mx-auto flex w-full max-w-[var(--thread-max-width)] flex-col gap-[6px] px-[var(--thread-padding-x)] py-[8px]"
      >
        <div className="flex items-center gap-[8px] text-[12px] text-[var(--text-tertiary)]">
          <span className="h-px flex-1 bg-[var(--border-divider)]" />
          <span className="shrink-0">{t("ContextCompacted")}</span>
          {summary ? (
            <button
              type="button"
              data-testid="compaction-divider-toggle"
              className="shrink-0 cursor-pointer underline decoration-dotted underline-offset-2 hover:text-[var(--text-normal)]"
              onClick={() => setOpen((v) => !v)}
            >
              {t(open ? "HideSummary" : "ShowSummary")}
            </button>
          ) : null}
          <span className="h-px flex-1 bg-[var(--border-divider)]" />
        </div>
        {open ? (
          <div
            data-testid="compaction-divider-summary"
            className={cn(
              "whitespace-pre-wrap rounded-[8px] border border-[var(--border-divider)] px-[12px] py-[8px] text-[13px] text-[var(--text-tertiary)] select-text"
            )}
          >
            {summary}
          </div>
        ) : null}
      </div>
    </MessagePrimitive.Root>
  );
});

export { CompactionDivider };
