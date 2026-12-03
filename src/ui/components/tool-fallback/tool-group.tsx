import { useAuiState } from "@assistant-ui/react";
import {
  createContext,
  useContext,
  useState,
  type PropsWithChildren,
} from "react";
import { useI18n } from "../../providers/LocalesProvider";
import {
  readPartialToolIntent,
  readToolIntent,
} from "../../../shared/tool-intent";
import { Icon } from "../icon";
import { LoadingDots } from "../loading-dots";
import { useToolSourceResolver } from "./use-tool-source";

/**
 * When every call in a finished group went to one source, label the group with
 * the model's description of its last step ("Checked file order · 7 actions")
 * instead of a bare "DocSpace: 7". Closer to a real summary, but the last step
 * doesn't always describe the whole run — flip to `false` to always use the
 * per-source label.
 */
const LABEL_SINGLE_SOURCE_WITH_INTENT = true;

// Built-in tools all resolve to the "ONLYOFFICE" source; name the web ones
// after what they do instead.
const WEB_TOOLS = new Set(["web_search", "web_crawling"]);

// Same muted aside as a single tool-call header.
const HEADER_COLOR = "var(--text-tertiary)";

/**
 * Set by {@link ToolGroup} around the calls it wraps, so `ToolFallback`
 * renders as a compact row of the group's list instead of a standalone
 * header with its own glyph.
 */
const ToolGroupContext = createContext(false);

export const useIsInToolGroup = () => useContext(ToolGroupContext);

type ToolCallPart = {
  type: "tool-call";
  toolName: string;
  argsText?: string;
  result?: unknown;
};

const toToolCallParts = (parts: readonly unknown[]): ToolCallPart[] =>
  parts.filter(
    (p) => (p as { type?: string } | null)?.type === "tool-call"
  ) as ToolCallPart[];

/** The model's one-line `aiChatIntent` for a call, if it streamed in. */
const readIntent = (argsText: string | undefined): string | undefined => {
  if (!argsText) return undefined;
  try {
    const parsed = JSON.parse(argsText) as {
      args?: Record<string, unknown>;
    } | null;
    const inner = (parsed?.args ?? parsed) as Record<string, unknown> | null;
    return readToolIntent(inner);
  } catch {
    return readPartialToolIntent(argsText);
  }
};

const trimIntent = (intent: string | undefined) =>
  intent?.replace(/[.…\s]+$/, "") || undefined;

/**
 * Wraps a run of consecutive tool calls in one collapsible block, so a
 * multi-step turn reads as a single "N actions" line instead of a wall of
 * technical logs. Expanding it lists each call as a row; each row expands to
 * the usual source / arguments / result details.
 *
 * A lone call, or a run containing image generation (whose picture *is* the
 * answer and must stay visible), renders unwrapped.
 */
export const ToolGroup = ({
  startIndex,
  endIndex,
  children,
}: PropsWithChildren<{ startIndex: number; endIndex: number }>) => {
  const { t, isRTL } = useI18n();
  const [isCollapsed, setIsCollapsed] = useState(true);
  const resolveSource = useToolSourceResolver();

  const message = useAuiState((s) => s.message);
  const parts = toToolCallParts(
    message.content.slice(startIndex, endIndex + 1)
  );

  const count = parts.length;
  const hasImageGeneration = parts.some((p) =>
    /(^|_)generate_image$/.test(p.toolName)
  );

  if (count < 2 || hasImageGeneration) return <>{children}</>;

  // Running while any call awaits its result, or while the turn is still
  // streaming and this run is its tail — the next call may be on its way.
  const pending = parts.find((p) => p.result === undefined);
  const isTail = endIndex === message.content.length - 1;
  const isRunning =
    pending !== undefined || (message.status?.type === "running" && isTail);

  const hasError = parts.some((p) => {
    try {
      const r = typeof p.result === "string" ? JSON.parse(p.result) : p.result;
      return Boolean((r as { data?: { error?: unknown } } | null)?.data?.error);
    } catch {
      return false;
    }
  });

  const current = pending ?? parts[parts.length - 1];
  // Finished: "DocSpace: 5 · Web search: 2", in order of first use.
  const bySource = new Map<string, number>();
  for (const p of parts) {
    const { name, sourceLabel } = resolveSource(p.toolName);
    const key = WEB_TOOLS.has(name) ? t("WebSearch") : sourceLabel;
    bySource.set(key, (bySource.get(key) ?? 0) + 1);
  }
  const sourceSummary = [...bySource]
    .map(([source, n]) => `${source}: ${n}`)
    .join(" · ");
  const lastIntent = trimIntent(readIntent(current.argsText));

  const label = isRunning
    ? (lastIntent ?? t("ToolGroupRunning"))
    : LABEL_SINGLE_SOURCE_WITH_INTENT && bySource.size === 1 && lastIntent
      ? t("ToolGroupSingleSource")
          .replace("{{intent}}", lastIntent)
          .replace("{{count}}", String(count))
      : sourceSummary;

  return (
    <div
      data-testid="tool-group"
      data-count={count}
      className="my-[8px] flex w-full flex-col gap-[8px]"
    >
      <div
        data-testid="tool-group-header"
        role="button"
        aria-expanded={!isCollapsed}
        className="flex cursor-pointer items-center gap-[10px]"
        onClick={() => setIsCollapsed(!isCollapsed)}
      >
        {hasError && !isRunning ? (
          <Icon name="status.error" size={16} noColor />
        ) : (
          <Icon name="code" size={24} color={HEADER_COLOR} isStroke />
        )}
        <span
          data-testid="tool-group-label"
          className="min-w-0 truncate font-normal text-[var(--text-tertiary)]"
        >
          {label}
          {isRunning ? <LoadingDots /> : null}
        </span>
        {isRunning ? (
          <span
            data-testid="tool-group-count"
            className="shrink-0 text-[var(--text-tertiary)]"
          >
            {count}
          </span>
        ) : null}
        {/* Right while collapsed, down while open — like each row inside. */}
        <span
          className={`shrink-0 ${isRTL && isCollapsed ? "rotate-180" : ""}`}
        >
          <Icon
            name={isCollapsed ? "arrow.right" : "arrow.bottom"}
            size={16}
            width={8}
            height={8}
            color={HEADER_COLOR}
            isStroke
          />
        </span>
      </div>
      {isCollapsed ? null : (
        <div
          data-testid="tool-group-list"
          className="flex flex-col divide-y divide-[var(--chat-message-tool-call-pre-border-color)] rounded-[8px] border border-[var(--chat-message-tool-call-pre-border-color)] px-[12px]"
        >
          <ToolGroupContext.Provider value={true}>
            {children}
          </ToolGroupContext.Provider>
        </div>
      )}
    </div>
  );
};
