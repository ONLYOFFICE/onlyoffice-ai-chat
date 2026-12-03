import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import { useState } from "react";
import { readToolIntent } from "../../../shared/tool-intent";
import { cn } from "../../../shared/utils";
import { useI18n } from "../../providers/LocalesProvider";
import { Icon } from "../icon";
import { LoadingDots } from "../loading-dots";
import useCopyToClipboard from "../markdown/hooks/useCopyToClipboard";
import { ToolFallback } from "./index";

const HEADER_COLOR = "var(--text-tertiary)";
const BODY_COLOR = "var(--chat-message-tool-call-name-color)";
// Calls listed before "Show more": a program can make dozens.
const SHOWN_CALLS = 3;

const PRE_CLASS =
  "max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]";

/** A tool call a program made, as the message stores it. */
type ProgramCall = {
  toolCallId?: string;
  toolName: string;
  args?: unknown;
  argsText?: string;
  result?: unknown;
  artifact?: unknown;
};

type ProgramCardProps = {
  /** The code the model wrote. */
  code: string;
  /** What the program printed; `undefined` while it runs. */
  result?: unknown;
  /** The program failed or never finished. */
  isError?: boolean;
  /** The tool calls the program made, in order. */
  calls: readonly ProgramCall[];
};

/** The model's one-line label of a call, without the dots it may end on. */
const intentOf = (call: ProgramCall | undefined): string | undefined => {
  if (!call?.args || typeof call.args !== "object") return undefined;
  return readToolIntent(call.args as Record<string, unknown>)?.replace(
    /[.…\s]+$/,
    ""
  );
};

/**
 * A program the model wrote and the provider ran (see
 * `shared/programmatic-tools`), drawn as one row of the reply. The tool
 * calls the program made are folded into it: a program can make dozens,
 * and listed in the reply they would bury the answer. Opened, the row
 * shows those calls as the cards they would have been, then the code and
 * the output.
 */
const ProgramCard = ({ code, result, isError, calls }: ProgramCardProps) => {
  const { t, isRTL } = useI18n();
  const [isCollapsed, setIsCollapsed] = useState(true);
  const [isCodeCollapsed, setIsCodeCollapsed] = useState(true);
  const [showAllCalls, setShowAllCalls] = useState(false);
  const { isCopied: isCodeCopied, copyToClipboard: copyCode } =
    useCopyToClipboard({ copiedDuration: 2000 });
  const { isCopied: isOutputCopied, copyToClipboard: copyOutput } =
    useCopyToClipboard({ copiedDuration: 2000 });

  const isRunning = result === undefined;
  const count = t("ProgramCalls").replace("{{count}}", String(calls.length));
  // Running, the row says what the program is doing right now: the intent
  // of the call it made last. Done, it says how much it did.
  const detail = isRunning
    ? (intentOf(calls[calls.length - 1]) ?? (calls.length ? count : undefined))
    : calls.length
      ? count
      : undefined;
  const title = isError ? t("ProgramNotFinished") : t("Program");
  const label = detail ? `${title} · ${detail}` : title;

  const output =
    typeof result === "string" ? result : JSON.stringify(result, null, 2);
  const shownCalls = showAllCalls ? calls : calls.slice(0, SHOWN_CALLS);
  const hiddenCalls = calls.length - shownCalls.length;

  const chevron = (collapsed: boolean, color: string) => (
    <span className={isRTL && collapsed ? "rotate-180" : ""}>
      <Icon
        name={collapsed ? "arrow.right" : "arrow.bottom"}
        size={16}
        width={8}
        height={8}
        color={color}
        isStroke
      />
    </span>
  );

  return (
    <div data-testid="program-call" className="my-[8px] flex w-full flex-col">
      <div
        data-testid="program-call-header"
        className={cn(
          "flex items-center gap-[10px]",
          !isRunning && "cursor-pointer"
        )}
        onClick={() => {
          // Still running: no toggle is shown, as on a tool call's row.
          if (!isRunning) setIsCollapsed(!isCollapsed);
        }}
      >
        {isError ? (
          <Icon name="status.error" size={16} noColor />
        ) : (
          <Icon name="code" size={24} color={HEADER_COLOR} isStroke />
        )}
        <span
          data-testid="program-call-label"
          className="min-w-0 truncate font-normal text-[var(--text-tertiary)]"
        >
          {label}
          {isRunning ? <LoadingDots /> : null}
        </span>
        {isRunning ? null : chevron(isCollapsed, HEADER_COLOR)}
      </div>
      {!isCollapsed ? (
        <div
          data-testid="program-call-body"
          className="ms-[11px] flex flex-col border-s border-[var(--chat-message-tool-call-progress-line-color)] ps-[20px]"
        >
          {shownCalls.map((call, index) => (
            <ToolFallback
              key={call.toolCallId ?? index}
              {...(call as unknown as ToolCallMessagePartProps)}
            />
          ))}
          {hiddenCalls > 0 ? (
            <button
              type="button"
              data-testid="program-call-show-more"
              className="my-[4px] cursor-pointer self-start text-[var(--chat-message-link-color)]"
              onClick={() => setShowAllCalls(true)}
            >
              {t("ShowMoreCalls").replace("{{count}}", String(hiddenCalls))}
            </button>
          ) : null}
          <div className="mt-[8px] flex flex-col gap-[8px] rounded-[12px] bg-[var(--chat-message-tool-call-body-background-color)] px-[12px] py-[8px]">
            <div>
              <p
                data-testid="program-call-code-header"
                className="flex cursor-pointer flex-row items-center justify-between font-bold text-[var(--chat-message-tool-call-header-color)]"
                onClick={() => setIsCodeCollapsed(!isCodeCollapsed)}
              >
                {t("Code")}
                <span className="flex flex-row items-center gap-[8px]">
                  <span
                    data-testid="program-call-copy-code-button"
                    className="cursor-pointer"
                    onClick={(event) => {
                      // The row under the button toggles the code.
                      event.stopPropagation();
                      copyCode(code);
                    }}
                  >
                    <Icon
                      name={isCodeCopied ? "checked" : "btn-copy"}
                      size={24}
                      color={BODY_COLOR}
                      isStroke
                    />
                  </span>
                  {chevron(isCodeCollapsed, BODY_COLOR)}
                </span>
              </p>
              {!isCodeCollapsed ? (
                <pre data-testid="program-call-code" className={PRE_CLASS}>
                  {code}
                </pre>
              ) : null}
            </div>
            <div>
              <p className="flex flex-row items-center justify-between font-bold text-[var(--chat-message-tool-call-header-color)]">
                {t("ProgramOutput")}
                <span
                  data-testid="program-call-copy-output-button"
                  className="cursor-pointer"
                  onClick={() => copyOutput(output)}
                >
                  <Icon
                    name={isOutputCopied ? "checked" : "btn-copy"}
                    size={24}
                    color={BODY_COLOR}
                    isStroke
                  />
                </span>
              </p>
              <pre data-testid="program-call-output" className={PRE_CLASS}>
                {output}
              </pre>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export { ProgramCard };
