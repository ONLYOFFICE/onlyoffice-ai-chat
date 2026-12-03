import {
  ThreadPrimitive,
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
} from "@assistant-ui/react";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { motion } from "framer-motion";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../providers/LocalesProvider";
import { useComponents } from "../../providers/ComponentsProvider";
import { useWidgetConfig } from "../../../widget-config";
import { useStores } from "../../store/context";
import { useMessages, useSanitizedCopy } from "../../hooks";
import useEnsureProfiles from "../../hooks/useEnsureProfiles";
import useEnsureTools from "../../hooks/useEnsureTools";
import useRoundContextEntityId from "../../hooks/useRoundContextEntityId";
import useHostOwnedSources from "../../hooks/useHostOwnedSources";
import { ManageToolDialog } from "../../components/manage-tool-dialog";
import { AskUserAnswerContext } from "../../components/ask-user-question/context";
import { AssistantMessage } from "./sub-components/AssistantMessage";
import { ThreadWelcome } from "./sub-components/Welcome";
import { Composer } from "./sub-components/Composer";
import { ComposerHeader } from "./sub-components/ComposerHeader";
import { ComposerNotice } from "./sub-components/ComposerNotice";
import { Suggestions } from "./sub-components/Suggestions";
import { SuggestionsHeader } from "./sub-components/SuggestionsHeader";
import { OlderMessages } from "./sub-components/OlderMessages";
import { PreserveScrollOnHide } from "./sub-components/PreserveScrollOnHide";
import { FollowThreadEnd } from "./sub-components/FollowThreadEnd";
import { ScrollToBottomButton } from "./sub-components/ScrollToBottomButton";
import { TrackScrollbarWidth } from "./sub-components/TrackScrollbarWidth";
import { UserMessage } from "./sub-components/UserMessage";
import { useChatDropAttachments } from "./useChatDropAttachments";

import InitialSetup from "../initial-setup";
import { ToastProvider } from "../../components/toast";

import "./Thread.css";

// Memoized so a streamed token does not re-render the viewport: `Thread`
// re-renders on every `messages` change, and each render of
// `ThreadPrimitive.Viewport` hands React a new ref (assistant-ui 0.11
// builds it from an inline callback). React then tears down and recreates
// the runtime's autoscroll `MutationObserver`, and `disconnect()` drops the
// records of the very commit that grew the reply — the autoscroll never
// sees that growth, its next scroll event reads "not at bottom, didn't
// move down", and following stops for the rest of the answer.
const ThreadInner = memo(() => {
  const { Loader } = useComponents();
  const { useMessageStore } = useStores();
  const isStreamRunning = useMessageStore((s) => s.isStreamRunning);
  const isRequestRunning = useMessageStore((s) => s.isRequestRunning);
  const isToolPending = useMessageStore((s) => s.isToolPending);
  const { t } = useI18n();
  const { isDragOver, handlers } = useChatDropAttachments();
  // Ctrl+C over the thread must yield the text, not the bubble it sits in:
  // the browser's own clipboard HTML inlines the computed background and
  // colour of everything it copies.
  const onCopy = useSanitizedCopy();
  const { hideScrollToBottomButton, hideThreadFade } = useWidgetConfig();
  // The scrolling message area: `OlderMessages` observes the top of it
  // and keeps the reading position steady when a page is prepended.
  const viewportRef = useRef<HTMLDivElement>(null);
  // The welcome screen scrolls on its own when the suggestions overflow.
  const emptyViewportRef = useRef<HTMLDivElement>(null);

  // Derive "something already shows its own loader" from the last
  // assistant message:
  // - a tool-call part without a `result` — adapter tools are executed
  //   inside the engine and never surface as `tool-call-pending` to the
  //   UI, so `isToolPending` from the store misses them;
  // - a trailing reasoning part that is still streaming (no `parentId`
  //   yet, see `AssistantMessage`) — its "Thinking" row carries running
  //   dots, and a slow thinker pausing between chunks would otherwise
  //   flash "Analyzing" under a block that keeps growing in place;
  // - a trailing text part with something in it — see below.
  // Subscribe to the derived boolean, not the whole `messages` array, so
  // this component re-renders only when the flag flips — not on every
  // streamed token.
  const hasOwnLoader = useMessageStore((s) => {
    const last = s.messages[s.messages.length - 1];
    if (!last || last.role !== "assistant") return false;
    if (!Array.isArray(last.content)) return false;
    const parts = last.content as {
      type?: string;
      result?: unknown;
      parentId?: string;
      text?: string;
    }[];
    const tail = parts[parts.length - 1];
    if (tail && tail.type === "reasoning" && !tail.parentId) return true;
    // The reply is being written: its text on screen is the progress
    // cue. A pause between chunks used to drop "Analyzing" under the text
    // and lift it again with the next chunk — several times per short
    // answer on a bursty transport — and each toggle grew and shrank the
    // thread by a line, so a following reader saw it jerk up and down.
    if (tail && tail.type === "text" && tail.text?.trim()) return true;
    return parts.some(
      (p) =>
        p &&
        typeof p === "object" &&
        p.type === "tool-call" &&
        p.result === undefined
    );
  });

  // No reply of the round on screen yet: the list ends on the question (or
  // a compaction divider), as right after a send or a Regenerate.
  const awaitingReply = useMessageStore((s) => {
    const last = s.messages[s.messages.length - 1];
    return !!last && last.role !== "assistant";
  });

  const analyzingReady =
    !isRequestRunning && isStreamRunning && !isToolPending && !hasOwnLoader;

  // Between steps of a reply already on screen — a tool result or a closed
  // thought waiting for what comes next — defer the indicator by 400ms so
  // a short pause doesn't flash it. Before the first chunk there
  // is nothing on screen to flash over — Regenerate has just removed the
  // old reply — so it shows at once and fills that space. When the
  // condition flips off, hide immediately.
  const [showAnalyzing, setShowAnalyzing] = useState(false);
  useEffect(() => {
    if (!analyzingReady) {
      setShowAnalyzing(false);
      return;
    }
    if (awaitingReply) {
      setShowAnalyzing(true);
      return;
    }
    const id = setTimeout(() => setShowAnalyzing(true), 400);
    return () => clearTimeout(id);
  }, [analyzingReady, awaitingReply]);

  return (
    <div
      data-testid="chat-page"
      className="aui-root relative flex h-full min-h-0 flex-1 flex-col select-none"
      onCopy={onCopy}
      onDragEnter={handlers.onDragEnter}
      onDragOver={handlers.onDragOver}
      onDragLeave={handlers.onDragLeave}
      onDrop={handlers.onDrop}
    >
      <ThreadPrimitive.Root
        className="flex h-full min-h-0 flex-1 flex-col bg-[var(--layout-background-color)]"
        style={{
          ["--thread-max-width" as string]:
            "var(--chat-thread-max-width, 687px)",
          ["--thread-padding-x" as string]:
            "var(--chat-thread-padding-x, 1rem)",
        }}
      >
        <ThreadPrimitive.If empty>
          <div
            ref={emptyViewportRef}
            data-testid="chat-empty-state"
            className="chat-viewport--empty relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
          >
            <TrackScrollbarWidth viewportRef={emptyViewportRef} />
            <div className="shrink-0">
              <SuggestionsHeader />
            </div>
            <div className="mt-auto shrink-0">
              <ThreadWelcome />
              <Suggestions />
            </div>
          </div>

          <ComposerHeader />

          <ComposerNotice />
          <Composer />
        </ThreadPrimitive.If>

        <ThreadPrimitive.If empty={false}>
          {/* Non-scrolling wrapper so the fade overlays stay pinned to the
              top and bottom edges of the message area instead of scrolling
              away with the content inside the viewport. */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <ThreadPrimitive.Viewport
              ref={viewportRef}
              data-testid="chat-messages"
              className="thread-viewport relative flex min-h-0 min-w-0 flex-1 flex-col gap-[10px] overflow-y-auto"
            >
              {/* Pulls the previous page when the reader nears the top of
                  a paginated thread — see `OlderMessages`. */}
              <OlderMessages viewportRef={viewportRef} />

              {/* Keeps the reading position when a host hides the chat
                  with `display: none` — see `PreserveScrollOnHide`. */}
              <PreserveScrollOnHide viewportRef={viewportRef} />

              {/* Keeps a following reader at the end until they scroll
                  away themselves: through a host resize, a picture
                  loading — see `FollowThreadEnd`. */}
              <FollowThreadEnd viewportRef={viewportRef} />

              {/* Keeps the messages lined up with the composer when the
                  scrollbar appears — see `TrackScrollbarWidth`. */}
              <TrackScrollbarWidth viewportRef={viewportRef} />

              <ThreadPrimitive.Messages
                components={{
                  UserMessage,
                  AssistantMessage,
                }}
              />

              {showAnalyzing ? (
                <div
                  data-testid="chat-analyzing-indicator"
                  className="flex items-center justify-center"
                >
                  <div className="flex items-center gap-[8px] w-[var(--thread-max-width)] max-w-[var(--thread-max-width)] ps-[var(--thread-padding-x)]">
                    <Loader />
                    <p className="font-normal text-[var(--chat-message-analyze-color)]">
                      {t("Analyzing")}
                    </p>
                  </div>
                </div>
              ) : null}

              <motion.div className="min-h-[8px] min-w-6 shrink-0" />
            </ThreadPrimitive.Viewport>

            {/* Floating "scroll to bottom" button (shown by default; hide
                  via `hideScrollToBottomButton`), only while there is
                  something below to scroll to — see `ScrollToBottomButton`. */}
            {!hideScrollToBottomButton ? (
              <ScrollToBottomButton viewportRef={viewportRef} />
            ) : null}

            {/* Top/bottom fade of the thread content into the panel
                background. */}
            {!hideThreadFade ? (
              <>
                <div
                  aria-hidden="true"
                  className="thread-fade thread-fade-top pointer-events-none"
                />
                <div
                  aria-hidden="true"
                  className="thread-fade thread-fade-bottom pointer-events-none"
                />
              </>
            ) : null}
          </div>

          <ComposerHeader />

          <ComposerNotice />
          <Composer />
        </ThreadPrimitive.If>
      </ThreadPrimitive.Root>
      {isDragOver ? (
        <div
          data-testid="chat-drop-overlay"
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[var(--layout-background-color)]/80 backdrop-blur-sm"
        >
          <div className="m-[16px] flex h-full w-full items-center justify-center rounded-[16px] border-2 border-dashed border-[var(--input-active-border-color)]">
            <p className="select-none text-fs-18 font-bold leading-[var(--lh-24)] text-[var(--text-normal)]">
              {t("DropFilesHere")}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
});

const Thread = () => {
  const { useMessageStore, useProfilesStore, useRouter, useServersStore } =
    useStores();
  // One read on mount: the assigned profiles. The threads, prompts,
  // servers and tools are read when the history, the prompts menu, the
  // attachments menu or the first round asks for them.
  useEnsureProfiles();
  useEnsureTools({ toolsEntityId: useRoundContextEntityId(), lazy: true });
  useHostOwnedSources();
  const messages = useMessageStore((s) => s.messages);
  const stopMessage = useMessageStore((s) => s.stopMessage);
  // `isStreamRunning` spans the whole round (request → stream → tool calls);
  // feeding it to the runtime as `isRunning` lets assistant-ui emit
  // `thread.runStart`, which drives its built-in scroll-to-bottom on send.
  const isStreamRunning = useMessageStore((s) => s.isStreamRunning);
  const profilesInitialized = useProfilesStore((s) => s.initialized);
  const hasProfiles = useProfilesStore((s) => s.hasProfiles);
  const currentPage = useRouter((s) => s.currentPage);
  const setCurrentPage = useRouter((s) => s.setCurrentPage);
  const manageToolData = useServersStore((s) => s.manageToolData);
  const setManageToolData = useServersStore((s) => s.setManageToolData);
  const { onNew, regenerate, approveToolCall, denyToolCall, answerQuestion } =
    useMessages({
      isReady: true,
    });

  // Keep `router.currentPage` in sync with what the Thread actually
  // renders. When profiles are missing, this component shows the
  // initial-setup screen; headless consumers expect `currentPage` to
  // reflect that. When the user finishes setup and profiles appear,
  // flip back to "chat" — but only if we owned the "initial-setup"
  // value, never override an explicit navigation to "settings" /
  // "history".
  useEffect(() => {
    if (!profilesInitialized) return;
    if (!hasProfiles && currentPage === "chat") {
      setCurrentPage("initial-setup");
    } else if (hasProfiles && currentPage === "initial-setup") {
      setCurrentPage("chat");
    }
  }, [profilesInitialized, hasProfiles, currentPage, setCurrentPage]);

  const onCancel = useCallback(async () => {
    stopMessage();
  }, [stopMessage]);

  const onReload = useCallback(
    async (parentId: string | null) => {
      if (parentId === null) return;
      await regenerate(parentId);
    },
    [regenerate]
  );

  const convertMessage = useCallback((m: ThreadMessageLike) => m, []);

  // Stable across renders — the attachment adapters are stateless, so
  // rebuilding them on every streamed token only churns the runtime input.
  const adapters = useMemo(
    () => ({
      attachments: new CompositeAttachmentAdapter([
        new SimpleImageAttachmentAdapter(),
        new SimpleTextAttachmentAdapter(),
      ]),
    }),
    []
  );

  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    isRunning: isStreamRunning,
    onNew,
    onCancel,
    onReload,
    convertMessage,
    adapters,
  });

  if (!profilesInitialized) {
    return (
      <div className="aui-root h-full bg-[var(--layout-background-color)]" />
    );
  }

  if (!hasProfiles) {
    return <InitialSetup />;
  }

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {/* Same reasoning as the tool-approval dialog below: the "prompt saved"
          toast is queued from `UserMessage`, so every consumer of ChatPage
          needs a viewport, not just `AIChatWidget`. Nesting is a no-op when
          the widget already mounted one above. */}
      <ToastProvider>
        {/* Hands the clarifying-question panel the answer path. */}
        <AskUserAnswerContext.Provider value={answerQuestion}>
          <ThreadInner />
        </AskUserAnswerContext.Provider>
        {/* Tool-approval dialog lives with the chat surface so every
            consumer of ChatPage (not just AIChatWidget) shows it — e.g.
            server-side system tools that pause for approval. */}
        {manageToolData ? (
          <ManageToolDialog
            // Keyed per tool call: while an approval is pending the next
            // call's data replaces this one without unmounting, and the
            // dialog's local "Always allow" state would carry over.
            key={`${manageToolData.messageId}:${manageToolData.idx}`}
            onAllow={approveToolCall}
            onDeny={denyToolCall}
            onClose={() => setManageToolData(undefined)}
          />
        ) : null}
      </ToastProvider>
    </AssistantRuntimeProvider>
  );
};

export default Thread;
