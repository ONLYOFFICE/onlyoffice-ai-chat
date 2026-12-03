import { type ThreadMessageLike, useAuiState } from "@assistant-ui/react";
import {
  formatStepCost,
  formatStepDuration,
  getUsageDebug,
  readStepRecords,
  summarizeStepRecords,
} from "../../../../core/providers/usage";
import type { StepRecord } from "../../../../core/providers/usage";
import { useI18n } from "../../../providers/LocalesProvider";

type Translate = ReturnType<typeof useI18n>["t"];

/**
 * One round (or the headline of a reply) as a line of text. The arrows stand
 * for the prompt and the output so the line needs no words for them; the
 * parts a provider did not report are left out rather than shown as zeros.
 */
const describeRecord = (round: StepRecord, t: Translate): string => {
  const { usage, stats = {} } = round;
  const count = (n: number) => n.toLocaleString();

  const cache: string[] = [];
  // A zero read is worth showing — it says the cache was missed. A zero
  // write says nothing: most providers never report a write at all.
  if (stats.cacheReadTokens !== undefined) {
    cache.push(`${t("UsageCacheRead")} ${count(stats.cacheReadTokens)}`);
  }
  if (stats.cacheWriteTokens) {
    cache.push(`${t("UsageCacheWrite")} ${count(stats.cacheWriteTokens)}`);
  }

  const parts = [
    `↑ ${count(usage.inputTokens)}${cache.length ? ` (${cache.join(", ")})` : ""}`,
    `↓ ${count(usage.outputTokens)}${
      stats.reasoningTokens
        ? ` (${t("UsageReasoning")} ${count(stats.reasoningTokens)})`
        : ""
    }`,
  ];
  if (stats.cost !== undefined) {
    parts.push(formatStepCost(stats.cost, stats.costUnit));
  }
  if (stats.durationMs !== undefined) {
    parts.push(
      `${formatStepDuration(stats.durationMs)}${
        stats.firstTokenMs !== undefined
          ? ` (${t("UsageFirstToken")} ${formatStepDuration(stats.firstTokenMs)})`
          : ""
      }`
    );
  }
  if (stats.model) parts.push(stats.model);
  return parts.join(" · ");
};

const LINE_CLASS =
  "mt-[4px] text-[12px] leading-[16px] text-[var(--text-tertiary)] select-text";

/**
 * What the requests behind an assistant reply spent, shown under the reply
 * while the usage debug mode is on (`WidgetConfig.debugUsage`): the headline
 * on one line, and each provider round on a line of its own when the reply
 * took more than one.
 *
 * Renders nothing for a reply that is still streaming (its last round has
 * not reported yet) and for one whose provider reported no usage.
 */
const MessageUsage = () => {
  const { t } = useI18n();
  const message = useAuiState((s) => s.message);

  // Read per render, not subscribed to: the switch is a module global a
  // host sets once, before the chat is on screen, as the log level is.
  if (!getUsageDebug()) return null;
  if (message.status?.type === "running") return null;

  const rounds = readStepRecords(message as unknown as ThreadMessageLike);
  const total = summarizeStepRecords(rounds);
  if (!total) return null;

  if (rounds.length === 1) {
    return (
      <div
        className={LINE_CLASS}
        aria-label={t("UsageStats")}
        data-testid="assistant-message-usage"
      >
        {describeRecord(total, t)}
      </div>
    );
  }

  return (
    <details
      className={LINE_CLASS}
      aria-label={t("UsageStats")}
      data-testid="assistant-message-usage"
    >
      <summary className="cursor-pointer">{describeRecord(total, t)}</summary>
      <ol className="mt-[2px] ps-[16px]">
        {rounds.map((round, i) => (
          // Rounds are only ever appended, so the position is a stable key.
          <li key={i} data-testid="assistant-message-usage-round">
            {t("UsageRound").replace("{{number}}", String(i + 1))}:{" "}
            {describeRecord(round, t)}
          </li>
        ))}
      </ol>
    </details>
  );
};

export { MessageUsage };
