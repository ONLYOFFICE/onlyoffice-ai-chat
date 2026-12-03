import { useAuiState } from "@assistant-ui/react";
import {
  Children,
  createContext,
  useContext,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from "react";
import { isToolCallSettled } from "../../../core/services/ai/stream";
import { ASK_USER_TOOL } from "../../../shared/ask-user";
import {
  isProgramPart,
  readProgramCaller,
} from "../../../shared/programmatic-tools";
import { useI18n } from "../../providers/LocalesProvider";
import { Icon } from "../icon";
import { LoadingDots } from "../loading-dots";

// Same muted aside as a single tool-call header.
const HEADER_COLOR = "var(--text-tertiary)";
// A group of one is just the call itself.
const MIN_GROUP_SIZE = 2;

/**
 * Set by {@link ToolGroup} around the calls it wraps: `"open"` while the
 * group's list is shown, `"collapsed"` while only its header is.
 */
const ToolGroupContext = createContext<"open" | "collapsed" | null>(null);

/**
 * Whether the tool call being rendered sits inside a {@link ToolGroup}, so
 * `ToolFallback` renders as a compact row of the group's list instead of a
 * standalone header with its own glyph.
 */
export const useIsInToolGroup = (): boolean =>
  useContext(ToolGroupContext) !== null;

/**
 * Whether the tool call sits inside a {@link ToolGroup} that is closed. Its
 * row is hidden then, but what the call produced for the reader (pictures,
 * a host's rendering) still shows under the group's header.
 */
export const useIsInCollapsedToolGroup = (): boolean =>
  useContext(ToolGroupContext) === "collapsed";

type ToolCallPart = {
  type?: string;
  toolName?: string;
  toolCallId?: string;
  result?: unknown;
  artifact?: unknown;
};

/**
 * Calls whose card must not sit in a group: a clarifying question waits for
 * the user's answer, and a generated image is the answer itself.
 */
const standsAlone = (part: ToolCallPart): boolean => {
  const toolName = part.toolName ?? "";
  return toolName === ASK_USER_TOOL || /(^|_)generate_image$/.test(toolName);
};

const hasErrorResult = (part: ToolCallPart): boolean => {
  try {
    const r =
      typeof part.result === "string" ? JSON.parse(part.result) : part.result;
    return Boolean((r as { data?: { error?: unknown } } | null)?.data?.error);
  } catch {
    return false;
  }
};

type ToolGroupCardProps = PropsWithChildren<{
  /** Calls the header counts. */
  count: number;
  /** A call awaits its result, or the reply may still add to the group. */
  isRunning: boolean;
  /** Some call came back with an error. */
  hasError: boolean;
}>;

/**
 * A run of tool calls: one "N actions" row opening to their list — or, for
 * a run of one, the call as it is. Both go through the same elements (a
 * lone call's are `display: contents`), so the first call is not remounted
 * when a second one arrives and the run becomes a group.
 */
const ToolGroupCard = ({
  count,
  isRunning,
  hasError,
  children,
}: ToolGroupCardProps) => {
  const { t, isRTL } = useI18n();
  // `undefined` until the reader toggles the row. Until then the group is
  // open while its calls run — their progress is worth seeing — and closes
  // once they are done.
  const [isOpenByUser, setIsOpenByUser] = useState<boolean>();
  const isGroup = count >= MIN_GROUP_SIZE;
  const isCollapsed = !(isOpenByUser ?? isRunning);

  return (
    <div
      data-testid={isGroup ? "tool-group" : undefined}
      data-count={isGroup ? count : undefined}
      className={isGroup ? "my-[8px] flex w-full flex-col" : "contents"}
    >
      {isGroup ? (
        <div
          data-testid="tool-group-header"
          role="button"
          aria-expanded={!isCollapsed}
          className="flex cursor-pointer items-center gap-[10px]"
          onClick={() => setIsOpenByUser(isCollapsed)}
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
            {t("ToolGroupActions").replace("{{count}}", String(count))}
            {isRunning ? <LoadingDots /> : null}
          </span>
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
      ) : null}
      {/* The calls stay mounted while collapsed: each then draws only what
          it produced for the reader (see `useIsInCollapsedToolGroup`), so a
          picture a tool returned is not lost behind a closed group. Closed,
          the spacing is each result's own, so a group without pictures
          takes no room under its header. */}
      <div
        data-testid={
          !isGroup
            ? undefined
            : isCollapsed
              ? "tool-group-results"
              : "tool-group-list"
        }
        className={
          !isGroup
            ? "contents"
            : isCollapsed
              ? "flex flex-col"
              : "mt-[8px] flex flex-col divide-y divide-[var(--chat-message-tool-call-pre-border-color)] rounded-[8px] border border-[var(--chat-message-tool-call-pre-border-color)] px-[12px]"
        }
      >
        <ToolGroupContext.Provider
          value={!isGroup ? null : isCollapsed ? "collapsed" : "open"}
        >
          {children}
        </ToolGroupContext.Provider>
      </div>
    </div>
  );
};

/**
 * Folds the tool calls that follow one another in a reply under one
 * "N actions" line, so a multi-step turn does not read as a wall of
 * technical logs (`MessagePrimitive.Content`'s `ToolGroup`). Expanding it
 * lists each call as a row; each row expands to the usual source /
 * arguments / result details. Pictures the calls returned show under the
 * line whether it is open or not.
 *
 * A clarifying question and an image generation never fold (see
 * {@link standsAlone}): they stay where they are and split the run in two.
 * A call a program made neither counts nor splits. A run of one renders as
 * the call itself.
 */
export const ToolGroup = ({
  startIndex,
  endIndex,
  children,
}: PropsWithChildren<{ startIndex: number; endIndex: number }>) => {
  const message = useAuiState((s) => s.message);
  const content = message.content as readonly ToolCallPart[];
  const statusType = message.status?.type;
  const isMessageRunning = statusType === "running";
  // A call without a result is still on its way only while the reply is: a
  // stopped or failed one never gets it. `requires-action` is a call paused
  // on the user (the approval dialog), which only the last reply can be.
  const awaitsResults =
    isMessageRunning ||
    (statusType === "requires-action" && message.isLast !== false);

  const out: ReactNode[] = [];
  let run: { nodes: ReactNode[]; parts: ToolCallPart[]; key: string } | null =
    null;

  const closeRun = (isTail: boolean) => {
    if (!run) return;
    const { nodes, parts, key } = run;
    run = null;
    out.push(
      <ToolGroupCard
        key={`group:${key}`}
        count={parts.length}
        // Running while any call awaits its result, or while the turn is
        // still streaming and this run is its tail — the next call may be
        // on its way.
        isRunning={
          (awaitsResults && parts.some((part) => !isToolCallSettled(part))) ||
          (isTail && isMessageRunning && endIndex === content.length - 1)
        }
        hasError={parts.some(hasErrorResult)}
      >
        {nodes}
      </ToolGroupCard>
    );
  };

  // A call a program made is drawn inside its program's card (see
  // `ToolCall`), not where it stands: it is no action of its own.
  const isFoldedIntoProgram = (part: ToolCallPart): boolean => {
    const caller = readProgramCaller(part);
    return (
      caller !== undefined &&
      content.some(
        (other) =>
          other.type === "tool-call" &&
          other.toolCallId === caller &&
          isProgramPart(other)
      )
    );
  };

  Children.toArray(children).forEach((node, offset) => {
    const index = startIndex + offset;
    const part = content[index];
    if (part && isFoldedIntoProgram(part)) {
      // Renders nothing; kept in place so its part stays mounted.
      (run?.nodes ?? out).push(node);
      return;
    }
    if (!part || standsAlone(part)) {
      closeRun(false);
      out.push(node);
      return;
    }
    run ??= { nodes: [], parts: [], key: part.toolCallId ?? String(index) };
    run.nodes.push(node);
    run.parts.push(part);
  });
  closeRun(true);

  return <>{out}</>;
};
