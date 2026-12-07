import {
  ActionBarPrimitive,
  MessagePrimitive,
  type ThreadMessageLike,
  useAuiState,
} from "@assistant-ui/react";
import type { ChatErrorPayload } from "../../../../core/services";
import { getReplyVersionPosition } from "../../../../core/services/ai/reply-versions";
import { motion } from "framer-motion";
import {
  isValidElement,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import type { TranslationKey } from "../../../providers/LocalesProvider/generated-types";
import { usePlatform } from "../../../providers/PlatformProvider/context";
import { useComponents } from "../../../providers/ComponentsProvider";
import { Icon } from "../../../components/icon";
import { LoadingDots } from "../../../components/loading-dots";
import { MarkdownContent, MarkdownText } from "../../../components/markdown";
import { ToolCall } from "../../../components/tool-fallback/tool-call";
import { GeneratedImagePart } from "../../../components/generated-image";
import { AskUserQuestionCall } from "../../../components/ask-user-question";
import { ASK_USER_TOOL } from "../../../../shared/ask-user";
import { ToolGroup } from "../../../components/tool-fallback/tool-group";
import {
  cn,
  convertMessagesToMd,
  getMessageTitleFromMd,
} from "../../../../shared/utils";
import {
  HIDDEN_UNTIL_HOVER_CLASS,
  MESSAGE_HOVER_GROUP_CLASS,
} from "./message-actions-reveal";
import { getMessageText, removeSpecialCharacter } from "../../../../utils";
import logger from "../../../../shared/logger";
import { useStores } from "../../../store/context";
import {
  useWidgetConfig,
  type ChatErrorOverride,
} from "../../../../widget-config";
import type { AssistantAction } from "../assistant-actions";
import { MessageUsage } from "./MessageUsage";

// The reasoning header reads as the same muted aside as a tool call: glyph,
// label, chevron — no chip background, no status glyph of its own.
const REASONING_COLOR = "var(--text-tertiary)";

/**
 * A whole number of seconds as the locale writes it in short form — `12s`,
 * `1m 5s` in English; other locales get their own narrow unit names.
 *
 * @param totalSec - Non-negative whole seconds.
 * @param locale   - The widget's current locale.
 */
const formatThinkingDuration = (totalSec: number, locale: string): string => {
  const part = (value: number, unit: "minute" | "second") => {
    try {
      return new Intl.NumberFormat(locale, {
        style: "unit",
        unit,
        unitDisplay: "narrow",
      }).format(value);
    } catch {
      // An unknown locale tag or an engine without unit formatting.
      return `${value}${unit === "minute" ? "m" : "s"}`;
    }
  };
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (minutes === 0) return part(seconds, "second");
  if (seconds === 0) return part(minutes, "minute");
  return `${part(minutes, "minute")} ${part(seconds, "second")}`;
};

/**
 * How long a reasoning block has been thinking, measured on this client:
 * parts carry no timestamps, so the clock starts when the block is first
 * seen running and stops when it resolves.
 *
 * @param isRunning - Whether the block is still streaming.
 * @returns `elapsedSec` — live whole seconds while running; `durationSec` —
 *   the final figure once it resolves, or `null` for a block never seen
 *   running (one loaded from history).
 */
const useThinkingTimer = (isRunning: boolean) => {
  const [startedAt, setStartedAt] = useState<number | null>(() =>
    isRunning ? Date.now() : null
  );
  const [now, setNow] = useState(() => Date.now());
  const [durationMs, setDurationMs] = useState<number | null>(null);

  useEffect(() => {
    if (!isRunning) {
      if (startedAt !== null && durationMs === null) {
        setDurationMs(Date.now() - startedAt);
      }
      return;
    }
    // Running again after a pause: the block keeps its original start, and
    // its total is settled anew when it resolves for good.
    if (durationMs !== null) setDurationMs(null);
    if (startedAt === null) {
      setStartedAt(Date.now());
      return;
    }
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isRunning, startedAt, durationMs]);

  return {
    elapsedSec:
      isRunning && startedAt !== null
        ? Math.max(0, Math.floor((now - startedAt) / 1000))
        : 0,
    durationSec:
      durationMs === null ? null : Math.max(1, Math.round(durationMs / 1000)),
  };
};

const ThinkingMarkdownText = memo(
  ({
    text,
    type,
    parentId,
    status,
  }: {
    text: string;
    type: string;
    parentId?: string;
    status?: { type?: string };
  }) => {
    const { t, isRTL, locale } = useI18n();
    const [isCollapsed, setIsCollapsed] = useState(true);
    const { useMessageStore } = useStores();
    const isStreamRunning = useMessageStore((s) => s.isStreamRunning);
    const isLastMessage = useAuiState((s) => s.message.isLast);

    // A finalized reasoning part carries the provider's signature in
    // `parentId` (see the reasoning handling in the openai/anthropic streams);
    // while the block is still streaming that field is absent. Not every
    // ending stamps one — Gemini and Mistral never do, nor does Stop
    // mid-thought — so the block also counts as resolved once anything
    // follows it (assistant-ui marks every part but the message's last
    // `complete`) or its reply stops streaming. Otherwise its clock would
    // run on through the answer, or forever. Running state shows as dots
    // trailing the label — the same cue a running tool call gets — plus
    // the time spent so far; a resolved one reads "Thought for …".
    const isRunning =
      !parentId &&
      status?.type !== "complete" &&
      isStreamRunning &&
      isLastMessage !== false;
    const { elapsedSec, durationSec } = useThinkingTimer(isRunning);

    return (
      <>
        {type === "reasoning" ? (
          <div
            data-testid="assistant-reasoning"
            className="my-[8px] flex w-full flex-col gap-[8px]"
          >
            {/* Unlike a tool call, this row stays interactive while running:
                the thinking already streamed so far is worth reading before
                the block closes. */}
            <div
              data-testid="assistant-reasoning-toggle"
              className="flex items-center gap-[10px] cursor-pointer"
              onClick={() => setIsCollapsed((val) => !val)}
            >
              <Icon name="btn-thinking" size={24} />
              <span
                data-testid="assistant-reasoning-label"
                className="min-w-0 truncate font-normal text-[var(--text-tertiary)]"
              >
                {isRunning ? (
                  <>
                    {t("Thinking")}
                    <LoadingDots />
                    {elapsedSec > 0 ? (
                      <span
                        data-testid="assistant-reasoning-elapsed"
                        className="ms-[4px] tabular-nums"
                      >
                        {formatThinkingDuration(elapsedSec, locale)}
                      </span>
                    ) : null}
                  </>
                ) : durationSec !== null ? (
                  t("ThoughtFor").replace("{{duration}}", () =>
                    formatThinkingDuration(durationSec, locale)
                  )
                ) : (
                  t("Thinking")
                )}
              </span>
              <span className={isRTL && isCollapsed ? "rotate-180" : ""}>
                <Icon
                  name={!isCollapsed ? "arrow.bottom" : "arrow.right"}
                  size={16}
                  width={8}
                  height={8}
                  color={REASONING_COLOR}
                  isStroke
                />
              </span>
            </div>
            {!isCollapsed && (
              <div
                data-testid="assistant-reasoning-content"
                className="ps-[12px] ms-[13px] border-l-[var(--border-divider)] border-l-[1px]"
              >
                <MarkdownContent>{text}</MarkdownContent>
              </div>
            )}
          </div>
        ) : (
          <MarkdownContent>{text}</MarkdownContent>
        )}
      </>
    );
  }
);

// The note's wording per error code. Connection-like failures share one
// sentence; a code missing here (a provider-specific one) reads as a
// generic interruption, with the provider's own words in the tooltip.
const INTERRUPTION_KEYS: Record<string, string> = {
  insufficient_funds: "ChatInterrupted.insufficient_funds",
  rate_limit: "ChatInterrupted.rate_limit",
  network: "ChatInterrupted.network",
  timeout: "ChatInterrupted.network",
  server: "ChatInterrupted.network",
  auth: "ChatInterrupted.auth",
  model_not_found: "ChatInterrupted.model_not_found",
  bad_request: "ChatInterrupted.bad_request",
  context_length_exceeded: "ChatInterrupted.context_length_exceeded",
  aborted: "ChatInterrupted.aborted",
};

// Errors a repeat of the same request cannot fix: the request itself, the
// key or the model is the problem. Their note offers no Retry.
const NOT_RETRYABLE_CODES = new Set([
  "auth",
  "model_not_found",
  "bad_request",
  "context_length_exceeded",
]);

/**
 * What happened to an errored answer, under whatever part of it arrived: a
 * past-tense sentence ("Response interrupted: ...") that stays in the
 * history as an event. It is the red error box, or - when the host says so
 * (`ChatErrorOverride.appearance: "note"`), for an answer a money state cut
 * short - a muted line with a pause icon and a Retry link. That state is
 * not shown here but above the composer (`WidgetConfig.composerNotice`),
 * which goes away with the state while this line stays.
 *
 * Retry sits on the last answer only, for errors a repeat can fix, and not
 * while the composer notice blocks sending. It replays the turn through the
 * regenerate path, replacing the interrupted answer together with its error;
 * a new message from the user leaves the error in place without Retry.
 */
const MessageError = () => {
  const { t } = useI18n();
  const { Button } = useComponents();
  const { formatChatError, composerNotice } = useWidgetConfig();
  const { useThreadsStore, useProfilesStore, selectCurrentChatProfile } =
    useStores();
  const threadId = useThreadsStore((s) => s.threadId);
  const providerType = useProfilesStore(
    (s) => selectCurrentChatProfile(s)?.providerType
  );
  const message = useAuiState((s) => s.message);
  const status = message.status as
    | { type?: string; reason?: string; error?: ChatErrorPayload | unknown }
    | undefined;

  if (status?.type !== "incomplete" || status?.reason !== "error") return null;

  const payload = status.error as ChatErrorPayload | undefined;
  // Defensive: tolerate older payloads (string / Error) that pre-date
  // engine-side normalization. Shouldn't happen in-process from this
  // version onward, but keep the UI useful if a stale host proxies an
  // un-normalized event.
  const code =
    payload && typeof payload === "object" && typeof payload.code === "string"
      ? payload.code
      : "unknown";
  const fallback =
    payload &&
    typeof payload === "object" &&
    typeof payload.message === "string"
      ? payload.message
      : typeof payload === "string"
        ? payload
        : t("Error");
  const defaultTitle = t(
    (INTERRUPTION_KEYS[code] ?? "ChatInterrupted.unknown") as TranslationKey
  );
  const defaultDescription = code;

  // Host override: rewrites the note's text and its action, never its
  // layout or ARIA role. A throw must not take the chat down with it — log
  // and fall back to the defaults.
  let override: ChatErrorOverride | null = null;
  if (formatChatError) {
    // Hand over a payload that is always well-formed, even when a stale
    // host proxied a string / code-less object: `code` and `message` are
    // the resolved values above, so a host can branch on `payload.code`
    // unconditionally.
    const normalized: ChatErrorPayload = {
      ...(payload && typeof payload === "object" ? payload : null),
      code,
      message: fallback,
    };
    try {
      override =
        formatChatError(normalized, {
          threadId: threadId || undefined,
          providerType,
          defaultTitle,
          defaultDescription,
        }) ?? null;
    } catch (err) {
      logger.error("WidgetConfig.formatChatError failed:", err);
      override = null;
    }
  }

  const title = override?.title ?? defaultTitle;
  // `action` distinguishes three host intents that `??` would collapse:
  // absent (keep the default Retry), explicitly null (no button — the error
  // is not retryable), or an object (relabel and/or take over the click).
  const action = override?.action;
  const onAction = action?.onClick;
  const isBlocked = !!composerNotice?.blocksSending;
  // The built-in Retry: last answer only, a retryable error, sending open.
  // A host action is the host's call, but still only on the last answer.
  const hasAction =
    action !== null &&
    message.isLast !== false &&
    (onAction ? true : !NOT_RETRYABLE_CODES.has(code) && !isBlocked);
  const actionText = action?.text ?? t("Retry");

  // Shown only when the host gives one: the default sentence stands alone,
  // with the provider's own words in the title's tooltip.
  const description = override?.description;
  // The provider's own words, when the sentence is generic.
  const titleHint = fallback !== title ? fallback : undefined;
  const runHostAction = () => {
    try {
      onAction?.();
    } catch (err) {
      logger.error("ChatErrorOverride.action.onClick failed:", err);
    }
  };

  if (override?.appearance === "note") {
    const linkClassName =
      "inline-flex shrink-0 cursor-pointer items-center gap-[4px] font-semibold text-[var(--chat-message-interrupted-action-color)] hover:underline disabled:cursor-default disabled:opacity-50";
    const linkContent = (
      <>
        <Icon
          name="btn-reset"
          size={16}
          isStroke
          color="var(--chat-message-interrupted-action-color)"
        />
        {actionText}
      </>
    );

    return (
      <div
        role="alert"
        data-testid="chat-error"
        data-error-code={code}
        data-appearance="note"
        className="flex flex-wrap items-center gap-x-[16px] gap-y-[4px] text-[var(--chat-message-interrupted-color)]"
      >
        <span className="inline-flex min-w-0 items-center gap-[6px]">
          <Icon
            name="status.paused"
            size={16}
            isStroke
            color="var(--chat-message-interrupted-color)"
            className="shrink-0"
          />
          <span data-testid="chat-error-title" title={titleHint}>
            {title}
          </span>
        </span>
        {/* Same two paths as the box's buttons, drawn as links. */}
        {hasAction &&
          (onAction ? (
            <button
              type="button"
              className={linkClassName}
              data-testid="chat-error-action-button"
              onClick={runHostAction}
            >
              {linkContent}
            </button>
          ) : (
            <ActionBarPrimitive.Reload asChild>
              <button
                type="button"
                className={linkClassName}
                data-testid="chat-error-retry-button"
              >
                {linkContent}
              </button>
            </ActionBarPrimitive.Reload>
          ))}
      </div>
    );
  }

  return (
    // Every built-in theme fills the block and leaves the border
    // transparent. The border is still painted so a host can outline the box
    // through `customTheme` without the widget needing a second layout.
    <div
      role="alert"
      data-testid="chat-error"
      data-error-code={code}
      className="bg-[var(--chat-message-error-background-color)] border border-[var(--chat-message-error-border-color)] rounded-[4px] px-[12px] py-[8px] flex items-center gap-[12px]"
    >
      <div className="min-w-0 flex-1">
        <div
          data-testid="chat-error-title"
          className="text-[var(--chat-message-error-color)] font-semibold"
          title={titleHint}
        >
          {title}
        </div>
        {description && (
          <div
            data-testid="chat-error-description"
            className="text-[var(--chat-message-error-color)] leading-[var(--lh-16)] font-normal opacity-60 mt-[2px]"
          >
            {description}
          </div>
        )}
      </div>
      {/* Two button paths, because only the built-in retry needs assistant-ui:
          the Reload primitive supplies the regenerate wiring and disables
          itself mid-round, which a host-owned click neither has nor wants. */}
      {hasAction &&
        (onAction ? (
          <Button
            variant="default"
            className="shrink-0"
            data-testid="chat-error-action-button"
            onClick={runHostAction}
          >
            {actionText}
          </Button>
        ) : (
          // Retry replays the errored turn through the regenerate path: the
          // failed assistant message is dropped and the last user message is
          // re-run from stored history, so nothing is appended and the box
          // disappears.
          <ActionBarPrimitive.Reload asChild>
            <Button
              variant="default"
              className="shrink-0"
              data-testid="chat-error-retry-button"
            >
              {actionText}
            </Button>
          </ActionBarPrimitive.Reload>
        ))}
    </div>
  );
};

const CustomActionButton = ({
  action,
  message,
}: {
  action: AssistantAction;
  message: ThreadMessageLike;
}) => {
  const { IconButton, TooltipIconButton } = useComponents();

  const text = getMessageText(message);
  const markdown = convertMessagesToMd([message]);
  const ctx = { text, message, markdown };

  if (action.isVisible && !action.isVisible(ctx)) return null;

  const onClick = () => {
    try {
      const result = action.onClick(ctx);
      if (result && typeof (result as Promise<unknown>).then === "function") {
        (result as Promise<unknown>).catch((err) => {
          logger.error(`AssistantAction "${action.id}" failed:`, err);
        });
      }
    } catch (err) {
      logger.error(`AssistantAction "${action.id}" failed:`, err);
    }
  };

  return (
    <div>
      <TooltipIconButton tooltip={action.tooltip}>
        {typeof action.icon === "string" ? (
          <IconButton
            iconName={action.icon}
            size={24}
            onClick={onClick}
            isStroke
            data-testid={`assistant-action-${action.id}`}
          />
        ) : isValidElement(action.icon) ? (
          <button
            type="button"
            data-testid={`assistant-action-${action.id}`}
            onClick={onClick}
            aria-label={action.tooltip}
            className="bg-transparent border-0 p-0 cursor-pointer"
          >
            {action.icon}
          </button>
        ) : null}
      </TooltipIconButton>
    </div>
  );
};

const PlatformCopyButton = ({ text }: { text: string }) => {
  const { IconButton, TooltipIconButton } = useComponents();
  const { t } = useI18n();
  const { chatMessageActionsIconSize = 24 } = useWidgetConfig();
  const platform = usePlatform();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    []
  );

  const onClick = useCallback(() => {
    if (!text || !platform.copyToClipboard) return;
    void Promise.resolve(
      platform.copyToClipboard(text, { format: "markdown" })
    ).then(() => {
      setCopied(true);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), 3000);
    });
  }, [platform, text]);

  return (
    <TooltipIconButton
      tooltip={copied ? t("Copied") : t("CopyToClipboard")}
      onClick={onClick}
    >
      {copied ? (
        // `disableHover`, not `disabled`: the latter paints a not-allowed
        // cursor over a button the user just used successfully. The tooltip
        // reports the result instead.
        <IconButton
          iconName="checked"
          size={chatMessageActionsIconSize}
          isStroke
          color="var(--icon-gray-secondary)"
          disableHover
          data-testid="assistant-message-copied-indicator"
        />
      ) : (
        <IconButton
          iconName="btn-copy"
          size={chatMessageActionsIconSize}
          isStroke
          color="var(--icon-gray-secondary)"
          data-testid="assistant-message-copy-button"
        />
      )}
    </TooltipIconButton>
  );
};

/**
 * Copy button for runtimes without a platform clipboard: assistant-ui owns
 * the copied state, so it is read off the assistant store (rather than the
 * legacy `MessageState`, which does not carry `isCopied`) to drive both the
 * icon and the tooltip from one value.
 */
const RuntimeCopyButton = () => {
  const { IconButton, TooltipIconButton } = useComponents();
  const { t } = useI18n();
  const { chatMessageActionsIconSize = 24 } = useWidgetConfig();
  const isCopied = useAuiState((s) => s.message.isCopied);

  return (
    <ActionBarPrimitive.Copy asChild>
      <TooltipIconButton
        tooltip={isCopied ? t("Copied") : t("CopyToClipboard")}
      >
        {isCopied ? (
          // `disableHover`, not `disabled`: see PlatformCopyButton.
          <IconButton
            iconName="checked"
            size={chatMessageActionsIconSize}
            isStroke
            color="var(--icon-gray-secondary)"
            disableHover
            data-testid="assistant-message-copied-indicator"
          />
        ) : (
          <IconButton
            iconName="btn-copy"
            size={chatMessageActionsIconSize}
            isStroke
            color="var(--icon-gray-secondary)"
            data-testid="assistant-message-copy-button"
          />
        )}
      </TooltipIconButton>
    </ActionBarPrimitive.Copy>
  );
};

/**
 * Leaf file name of the first attachment on a message, without its extension,
 * for use as a fallback export title. Mirrors the attachment block forms
 * `UserMessage` renders: the ref form (a JSON `mimeType` carrying `title` /
 * `path`) and the legacy inline form (a JSON `mimeType` carrying `path`).
 *
 * @param message - The user turn that preceded the reply, if any.
 * @returns A sanitized title, or `""` when the message has no named file.
 */
const getAttachmentTitle = (message?: ThreadMessageLike): string => {
  if (!message || !Array.isArray(message.content)) return "";

  for (const part of message.content) {
    if (!part || typeof part !== "object" || !("type" in part)) continue;
    if (part.type !== "file" || !("mimeType" in part)) continue;

    let raw: unknown;
    try {
      const meta = JSON.parse(part.mimeType);
      raw = typeof meta.title === "string" ? meta.title : (meta.path ?? "");
    } catch {
      // Not a marker block: `mimeType` holds an ordinary media type
      // (`image/png`, …) for every attachment that is not one of the two
      // JSON forms, and that is what throws here. The parse *is* the
      // discriminator, so this is the normal path for a plain attachment
      // and must stay silent — logging it would warn on every send.
      continue;
    }
    if (typeof raw !== "string" || raw.length === 0) continue;

    // `path` may be a full local path; keep the leaf, then drop the extension
    // so the export format supplies its own.
    const leaf = raw.split(/[\\/]/).pop() ?? raw;
    const dot = leaf.lastIndexOf(".");
    const base = dot > 0 ? leaf.slice(0, dot) : leaf;

    const title = removeSpecialCharacter(base).trim().substring(0, 30);
    if (title.length > 0) return title;
  }

  return "";
};

/**
 * Where the shown version of a reply sits, when the picker may step
 * through them: only on the thread's last message — the turns after an
 * older reply answered the version it shows, and the linear thread has
 * nowhere to move them.
 */
const getPickableVersionPosition = (
  message: Parameters<typeof getReplyVersionPosition>[0] & { isLast?: boolean }
) => (message.isLast ? getReplyVersionPosition(message) : null);

/**
 * `‹ 2/3 ›` — steps through the versions Regenerate kept of this reply.
 * Renders nothing for a reply with a single version or one that is not
 * the thread's last message. The arrows point the reading direction, so
 * they swap sides with it in RTL.
 */
const ReplyVersionPicker = () => {
  const { IconButton, TooltipIconButton } = useComponents();
  const { t, isRTL } = useI18n();
  const { useMessageStore } = useStores();
  const selectVersion = useMessageStore((s) => s.selectReplyVersion);
  // A round still writing the list, Stop pressed or not, would overwrite
  // the switch (see `selectReplyVersion`), so the arrows wait for it.
  const isBusy = useMessageStore(
    (s) => s.isStreamRunning || (s._openRounds ?? 0) > 0
  );
  const message = useAuiState((s) => s.message);
  const position = getPickableVersionPosition(message);

  if (!position || !message.id) return null;
  const { index, total } = position;
  const messageId = message.id;

  return (
    <div data-testid="assistant-message-versions" className="flex items-center">
      <TooltipIconButton tooltip={t("PreviousResponse")}>
        <IconButton
          iconName="arrow.right"
          size={24}
          width={12}
          height={12}
          isStroke
          color="var(--icon-gray-secondary)"
          className={isRTL ? undefined : "rotate-180"}
          aria-label={t("PreviousResponse")}
          disabled={isBusy || index === 0}
          onClick={() => void selectVersion(messageId, index - 1)}
          data-testid="assistant-message-version-prev"
        />
      </TooltipIconButton>
      <span
        data-testid="assistant-message-version-label"
        className="min-w-[28px] text-center text-fs-12 tabular-nums text-[var(--text-tertiary)]"
      >
        {index + 1}/{total}
      </span>
      <TooltipIconButton tooltip={t("NextResponse")}>
        <IconButton
          iconName="arrow.right"
          size={24}
          width={12}
          height={12}
          isStroke
          color="var(--icon-gray-secondary)"
          className={isRTL ? "rotate-180" : undefined}
          aria-label={t("NextResponse")}
          disabled={isBusy || index === total - 1}
          onClick={() => void selectVersion(messageId, index + 1)}
          data-testid="assistant-message-version-next"
        />
      </TooltipIconButton>
    </div>
  );
};

const AssistantActionBar = () => {
  const { IconButton, TooltipIconButton } = useComponents();
  const { t } = useI18n();
  const { useMessageStore } = useStores();
  const isStreamRunning = useMessageStore((s) => s.isStreamRunning);
  const platform = usePlatform();
  const { assistantActions, chatMessageActionsIconSize = 24 } =
    useWidgetConfig();

  const message = useAuiState((s) => s.message);

  if (message.status?.type === "incomplete" && message.status?.error) {
    // An errored regeneration still carries the versions it replaced —
    // without the picker they would be out of reach until a Retry works.
    if (!getPickableVersionPosition(message)) return null;
    return (
      <ActionBarPrimitive.Root
        hidden={isStreamRunning}
        data-testid="assistant-message-actions"
        className="col-span-2 col-start-2 row-start-2 mt-[4px] flex h-fit items-center self-start gap-[var(--chat-assistant-message-actions-gap,2px)]"
      >
        <ReplyVersionPicker />
      </ActionBarPrimitive.Root>
    );
  }

  // A tool call without a `result` hasn't resolved yet — typically the
  // round is paused on the approval dialog. The stream has already ended
  // (`isStreamRunning` is false), but the reply isn't finished: it resumes
  // once the user allows or denies (deny writes a result too).
  const hasUnresolvedToolCall = message.content.some(
    (p) => p.type === "tool-call" && p.result === undefined
  );

  const onDownload = async () => {
    if (!platform.file?.saveAsFile) return;

    // Read the messages snapshot lazily so the action bar doesn't
    // re-subscribe to the whole `messages` array on every streaming token.
    // `message.parentId` is the user turn's message id (a uuid), not an
    // array index — resolve it by id. Fall back to saving just this reply
    // if the parent can't be found.
    const messages = useMessageStore.getState().messages;
    const parentMessage = messages.find((m) => m.id === message.parentId);

    const exported = parentMessage ? [parentMessage, message] : [message];

    // In debug-export mode this carries the tool calls and reasoning too.
    const mdValue = convertMessagesToMd(exported);

    // An attachment-only send carries an empty text part, so the Markdown
    // starts with a bare `## ` and yields no title — name the file after the
    // attached document instead of handing the host a bare `.docx`.
    // The title is always derived from the prose-only rendering: a debug
    // export can open with a tool-call or reasoning block, which would
    // otherwise name the file after a JSON fragment.
    const title =
      getMessageTitleFromMd(
        convertMessagesToMd(exported, { verbose: false })
      ) ||
      getAttachmentTitle(parentMessage) ||
      removeSpecialCharacter(t("ChatExport"));

    await platform.file.saveAsFile(mdValue, `${title}.docx`);
  };

  return (
    <ActionBarPrimitive.Root
      hidden={isStreamRunning || hasUnresolvedToolCall}
      data-testid="assistant-message-actions"
      // The latest reply keeps its actions on screen; earlier ones show them
      // on hover only, so a long thread isn't a column of icon rows.
      className={cn(
        "col-span-2 col-start-2 row-start-2 mt-[4px] flex h-fit items-center self-start gap-[var(--chat-assistant-message-actions-gap,2px)]",
        !message.isLast && HIDDEN_UNTIL_HOVER_CLASS
      )}
    >
      <ReplyVersionPicker />
      {platform.copyToClipboard ? (
        <PlatformCopyButton text={getMessageText(message)} />
      ) : (
        <RuntimeCopyButton />
      )}
      <ActionBarPrimitive.Reload asChild>
        <TooltipIconButton tooltip={t("Regenerate")}>
          <IconButton
            iconName="btn-reset"
            size={chatMessageActionsIconSize}
            isStroke
            color="var(--icon-gray-secondary)"
            data-testid="assistant-message-regenerate-button"
          />
        </TooltipIconButton>
      </ActionBarPrimitive.Reload>
      {platform.file?.saveAsFile && (
        <div>
          {/* Its own key rather than the shared `Save`, which labels every
              submit button in the widget: this action always exports .docx. */}
          <TooltipIconButton tooltip={t("SaveAsDocx")}>
            <IconButton
              iconName="btn-download"
              size={chatMessageActionsIconSize}
              onClick={onDownload}
              isStroke
              color="var(--icon-gray-secondary)"
              data-testid="assistant-message-download-button"
            />
          </TooltipIconButton>
        </div>
      )}
      {assistantActions?.map((action) => (
        <CustomActionButton
          key={action.id}
          action={action}
          message={message as unknown as ThreadMessageLike}
        />
      ))}
    </ActionBarPrimitive.Root>
  );
};

/**
 * The host's logo at the start of the reply ({@link WidgetConfig.assistantLogo}),
 * in the grid's first column. It sits on the first line of the reply: the
 * default 24px box, 2px down, is centred on the 28px line of the text
 * (`leading-7`).
 */
const AssistantLogo = () => {
  const { assistantLogo } = useWidgetConfig();
  if (!assistantLogo) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="assistant-message-logo"
      className="col-start-1 row-start-1 me-[var(--chat-assistant-logo-gap,10px)] mt-[var(--chat-assistant-logo-offset-top,2px)] flex size-[var(--chat-assistant-logo-size,24px)] shrink-0 items-center justify-center overflow-hidden rounded-[var(--chat-assistant-logo-radius,6px)]"
    >
      {typeof assistantLogo === "string" ? (
        <img
          src={assistantLogo}
          alt=""
          draggable={false}
          className="block size-full object-cover"
        />
      ) : (
        assistantLogo
      )}
    </div>
  );
};

/**
 * Whether the message has anything worth rendering — non-empty text /
 * reasoning, or any non-text part (tool call, image, …).
 */
function hasRenderableContent(content: unknown): boolean {
  if (typeof content === "string") return content.trim().length > 0;
  if (!Array.isArray(content)) return false;
  return content.some((part) => {
    const p = part as { type?: string; text?: string };
    if (p.type === "text" || p.type === "reasoning") {
      return typeof p.text === "string" && p.text.trim().length > 0;
    }
    return true;
  });
}

export const AssistantMessage = memo(() => {
  const message = useAuiState((s) => s.message);
  const status = message.status as
    { type?: string; reason?: string } | undefined;

  // Don't render an empty assistant shell. Two cases produce one:
  //   • a user-cancelled turn (stop pressed before any content streamed)
  //     leaves an empty "incomplete" message; and
  //   • the runtime's optimistic placeholder for an in-flight turn is an
  //     empty "running" message — which would otherwise show an empty bubble
  //     alongside our own "Analyzing" indicator.
  // Error turns (reason === "error") still render so their banner shows even
  // with no partial content.
  if (
    !hasRenderableContent(message.content) &&
    ((status?.type === "incomplete" && status?.reason !== "error") ||
      status?.type === "running")
  ) {
    return null;
  }

  return (
    <MessagePrimitive.Root asChild>
      <motion.div
        className={cn(
          MESSAGE_HOVER_GROUP_CLASS,
          "relative mx-auto grid w-full max-w-[var(--thread-max-width)] grid-cols-[auto_auto_1fr] grid-rows-[auto_auto] content-start px-[var(--thread-padding-x)] py-[8px]"
        )}
        initial={{ y: 5, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        data-role="assistant"
        data-testid="assistant-message"
      >
        <AssistantLogo />
        <div
          data-testid="assistant-message-content"
          className="col-span-2 col-start-2 row-start-1 min-w-0 break-words leading-7 text-[var(--chat-message-color)] select-text"
        >
          <MessagePrimitive.Content
            components={{
              tools: {
                by_name: { [ASK_USER_TOOL]: AskUserQuestionCall },
                Fallback: ToolCall,
              },
              // Consecutive tool calls collapse into one "N actions" block.
              // assistant-ui marks this slot deprecated in favour of
              // `MessagePrimitive.GroupedParts` with a `groupBy`; it still
              // works in the version pinned here. Move the grouping there
              // before an upgrade that drops the slot.
              ToolGroup,
              Reasoning: ThinkingMarkdownText,
              // Normal streaming text uses the block-memoized markdown
              // primitive (same one the static user message uses) so only the
              // changed block re-parses per token — not the whole document.
              // Reasoning keeps the custom collapsible renderer above.
              Text: MarkdownText,
              Image: GeneratedImagePart,
            }}
          />
          <MessageError />
          <MessageUsage />
        </div>

        <AssistantActionBar />
      </motion.div>
    </MessagePrimitive.Root>
  );
});
