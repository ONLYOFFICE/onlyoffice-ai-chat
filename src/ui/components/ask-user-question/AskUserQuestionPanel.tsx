import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { AskUserAnswers, AskUserQuestion } from "../../../shared/ask-user";
import { cn } from "../../../shared/utils";
import { useWidgetConfig } from "../../../widget-config";
import { useComponents } from "../../providers/ComponentsProvider";
import { useI18n } from "../../providers/LocalesProvider";
import { useStores } from "../../store/context";
import { selectPendingQuestion } from "../../store/pending-question";
import type { AnswerQuestion } from "./context";
import { useAnswerQuestion } from "./context";

/** What the user has chosen for one question so far. */
type Choice = {
  /** Picked option labels — at most one for a single-choice question. */
  picked: string[];
  /** Whether the "Other" row is selected. */
  isOther: boolean;
  /** The text typed into the "Other" field. */
  text: string;
};

const EMPTY_CHOICE: Choice = { picked: [], isOther: false, text: "" };

/** Marks the answer rows' buttons, for moving the focus between them. */
const ROW_ATTR = "data-ask-user-row";

/**
 * The answer a choice amounts to: the picked options plus the typed text
 * when "Other" is selected. "Other" with nothing typed is no answer yet.
 */
const answerOf = (choice: Choice): string[] => {
  const typed = choice.isOther ? choice.text.trim() : "";
  return typed ? [...choice.picked, typed] : choice.picked;
};

/**
 * Whether a key event belongs to an input method still composing text.
 * Enter or Escape then confirms or cancels the composition (Chinese,
 * Japanese and Korean input), not the panel's step.
 */
const isComposing = (e: KeyboardEvent): boolean =>
  e.nativeEvent.isComposing || e.keyCode === 229;

/**
 * Sets `inert` through the DOM. React 18 does not know the attribute and
 * drops a boolean `inert` prop, while React 19 wants a boolean, so a
 * prop cannot serve both versions the package supports.
 */
const makeInert = (el: HTMLElement | null) => {
  el?.setAttribute("inert", "");
};

/**
 * Whether the panel may take the focus: the user is in the chat (the
 * composer the panel replaces, or anywhere else in the widget) or nowhere
 * at all. A question restored on opening a thread, or one that arrives
 * while the user works in the host page around the widget, must not pull
 * the caret out of the host's own editor — a stray Escape would then
 * close the questions.
 */
const isFocusOurs = (panel: HTMLElement | null): boolean => {
  if (!panel || !document.hasFocus()) return false;
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  // The widget's root when it renders its own layout; in a headless
  // layout, the container the panel shares with the composer.
  const scope = panel.closest(".aui-root") ?? panel.parentElement;
  return !!scope?.contains(active);
};

type QuestionRowProps = {
  label: string;
  description?: string;
  isChecked: boolean;
  /** Checkbox look and role when true, radio otherwise. */
  isMultiSelect: boolean;
  isDisabled: boolean;
  /** Whether this row is the group's Tab stop (roving tab index). */
  isTabStop: boolean;
  onSelect: () => void;
  testId: string;
  /** Shown under the label — the "Other" row's text field. */
  children?: ReactNode;
};

/**
 * One answer row, for every option and for "Other" alike: the radio /
 * checkbox only shows the state, the label button carries the role and the
 * focus. The indicator column is a click target too, but stays out of the
 * tab order and the accessibility tree — both render a native input, so it
 * is `inert`, which also lets its clicks fall through to the wrapper.
 * The description goes on its own line under the label. `children` go
 * under both. The indicator stays on the label's first line, so revealing
 * the field does not move it.
 */
const QuestionRow = ({
  label,
  description,
  isChecked,
  isMultiSelect,
  isDisabled,
  isTabStop,
  onSelect,
  testId,
  children,
}: QuestionRowProps) => {
  const { RadioButton, Checkbox } = useComponents();

  return (
    <div className="flex w-full items-start gap-[var(--ask-user-question-gap)] py-[6px]">
      <span
        aria-hidden
        onClick={isDisabled ? undefined : onSelect}
        className={cn(
          "flex min-h-[24px] shrink-0 items-center",
          !isDisabled && "cursor-pointer"
        )}
      >
        <span ref={makeInert} className="flex">
          {isMultiSelect ? (
            <Checkbox checked={isChecked} />
          ) : (
            <RadioButton checked={isChecked} />
          )}
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-[8px]">
        <button
          type="button"
          role={isMultiSelect ? "checkbox" : "radio"}
          aria-checked={isChecked}
          disabled={isDisabled}
          tabIndex={isTabStop ? 0 : -1}
          data-testid={testId}
          data-ask-user-row=""
          onClick={onSelect}
          className="flex w-full flex-col break-words rounded-[4px] text-start leading-[24px] text-[var(--ask-user-question-color)] enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--input-active-border-color)]"
        >
          <span>{label}</span>
          {description ? (
            <span
              data-testid="ask-user-question-option-description"
              className="leading-[20px] text-[var(--text-secondary)]"
            >
              {description}
            </span>
          ) : null}
        </button>
        {children}
      </div>
    </div>
  );
};

type QuestionStepsProps = {
  questions: AskUserQuestion[];
  answerQuestion: AnswerQuestion;
};

/**
 * The questions of one paused call, one at a time, answered with radio
 * buttons (single choice) or checkboxes (multiple choice) plus an "Other"
 * row that reveals a field for the user's own answer. Nothing is sent until
 * Submit on the last question; Next and Back keep every choice made so far.
 * Next and Submit wait for an answer to the current question, so a
 * submitted result answers every question. Close (or Escape) declines the
 * whole call instead.
 *
 * Keyboard: the arrow keys move between the rows, Space or Enter picks
 * one, the digit keys pick the n-th row directly, Escape closes.
 *
 * The panel stands in for the composer, so it follows the host's gates on
 * it: under `composerDisabled` it is dimmed and takes no input at all, and
 * under a `composerNotice` that `blocksSending` Submit stays off, since it
 * starts a round. Closing starts none and stays available there.
 */
const QuestionSteps = ({ questions, answerQuestion }: QuestionStepsProps) => {
  const { t, isRTL } = useI18n();
  const { Button, IconButton } = useComponents();
  const { composerDisabled, composerNotice } = useWidgetConfig();
  const isDisabled = !!composerDisabled;
  const isSendBlocked = !!composerNotice?.blocksSending;
  const panelRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);

  const [step, setStep] = useState(0);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [isSubmitted, setIsSubmitted] = useState(false);

  const current = questions[step];
  const choice = choices[step] ?? EMPTY_CHOICE;
  const isFirst = step === 0;
  const isLast = step === questions.length - 1;
  const isAnswered = answerOf(choice).length > 0;

  // The group's Tab stop: the first selected row, else the first row.
  // Index `current.options.length` is the "Other" row.
  const checkedIndex = current.options.findIndex((o) =>
    choice.picked.includes(o.label)
  );
  const tabStop =
    checkedIndex >= 0
      ? checkedIndex
      : choice.isOther
        ? current.options.length
        : 0;

  // The composer the panel replaces usually held the focus. Hand it to the
  // group on every step so the keyboard keeps working, unless the "Other"
  // field is open and takes it itself, or the focus is somewhere else on
  // the host's page (see `isFocusOurs`). The group, not a row: the user
  // usually got here by pressing Enter, so a focused row would light up its
  // focus ring before they touched the panel. The first arrow key moves on
  // to a row.
  useEffect(() => {
    if (isDisabled || (choices[step] ?? EMPTY_CHOICE).isOther) return;
    if (!isFocusOurs(panelRef.current)) return;
    groupRef.current?.focus();
    // Only a new step moves the focus, not every pick within it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // `inert` through the DOM, for the reason given at `makeInert`.
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    if (isDisabled) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }, [isDisabled]);

  const update = (next: Partial<Choice>) =>
    setChoices((prev) => ({
      ...prev,
      [step]: { ...(prev[step] ?? EMPTY_CHOICE), ...next },
    }));

  const pick = (label: string) => {
    if (!current.multiSelect) {
      update({ picked: [label], isOther: false });
      return;
    }
    update({
      picked: choice.picked.includes(label)
        ? choice.picked.filter((l) => l !== label)
        : [...choice.picked, label],
    });
  };

  const toggleOther = () => {
    if (!current.multiSelect) {
      update({ picked: [], isOther: true });
      return;
    }
    update({ isOther: !choice.isOther });
  };

  const submit = (answers: AskUserAnswers | null) => {
    if (isSubmitted || isDisabled) return;
    // Answers resume the round; a blocked send would only fail again.
    if (answers !== null && isSendBlocked) return;
    setIsSubmitted(true);
    answerQuestion(answers);
  };

  const goNext = () => {
    if (isSubmitted || !isAnswered) return;
    if (!isLast) {
      setStep(step + 1);
      return;
    }
    submit(questions.map((_, i) => answerOf(choices[i] ?? EMPTY_CHOICE)));
  };

  const goBack = () => {
    if (!isFirst) setStep(step - 1);
  };

  // Arrow keys move the focus between the rows, wrapping around. Left and
  // Right follow the reading direction. Keys typed into the "Other" field
  // stay with the field.
  const onGroupKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement) return;
    const forward = isRTL ? "ArrowLeft" : "ArrowRight";
    const backward = isRTL ? "ArrowRight" : "ArrowLeft";
    const delta =
      e.key === "ArrowDown" || e.key === forward
        ? 1
        : e.key === "ArrowUp" || e.key === backward
          ? -1
          : 0;
    if (delta === 0) return;
    const rows = Array.from(
      groupRef.current?.querySelectorAll<HTMLElement>(`[${ROW_ATTR}]`) ?? []
    );
    if (rows.length === 0) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    // From the group itself, the first arrow lands on the Tab stop.
    const to = at >= 0 ? (at + delta + rows.length) % rows.length : tabStop;
    rows[to]?.focus();
  };

  // Escape closes the panel from anywhere in it. The digit keys pick the
  // n-th row, the last of them being "Other", except while typing in the
  // "Other" field.
  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isSubmitted || isDisabled || isComposing(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      // The panel's Escape, not the host's: a host that closes its own pane
      // or dialog on Escape would otherwise close it on top.
      e.stopPropagation();
      submit(null);
      return;
    }
    if (e.target instanceof HTMLInputElement) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const n = /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
    if (n === 0) return;
    if (n <= current.options.length) {
      e.preventDefault();
      pick(current.options[n - 1].label);
    } else if (n === current.options.length + 1) {
      e.preventDefault();
      toggleOther();
    }
  };

  // The previous-item glyph points left; mirrored for the other direction.
  const prevFlip = isRTL ? "rotate-180" : undefined;
  const nextFlip = isRTL ? undefined : "rotate-180";

  return (
    <div
      ref={panelRef}
      data-testid="ask-user-question-panel"
      onKeyDown={onPanelKeyDown}
      aria-disabled={isDisabled || undefined}
      className={cn(
        "flex w-full flex-col gap-[var(--ask-user-question-gap)] rounded-[4px] border border-[var(--border-divider)] bg-[var(--layout-background-color)] p-[var(--ask-user-question-padding)] text-[var(--ask-user-question-color)]",
        // The composer's own disabled look (see `composerDisabled`).
        isDisabled && "pointer-events-none cursor-not-allowed opacity-60"
      )}
    >
      {/* The question is the header; the step arrows and Close sit at the
          end, level with its first line when it wraps. */}
      <div className="flex items-start gap-[16px]">
        <p
          data-testid="ask-user-question-text"
          className="min-w-0 flex-1 break-words font-bold leading-[24px] text-[var(--ask-user-question-color)]"
        >
          {current.question}
        </p>
        <div className="flex shrink-0 items-center gap-[var(--ask-user-question-gap)]">
          {questions.length > 1 ? (
            <div className="flex items-center gap-[4px]">
              <IconButton
                iconName="btn-previtem"
                size={24}
                isStroke
                className={prevFlip}
                aria-label={t("QuestionPrevious")}
                data-testid="ask-user-question-prev"
                disabled={isSubmitted || isFirst}
                onClick={goBack}
              />
              <span
                data-testid="ask-user-question-progress"
                className="whitespace-nowrap tabular-nums text-[var(--ask-user-question-color)]"
              >
                {step + 1}/{questions.length}
              </span>
              <IconButton
                iconName="btn-previtem"
                size={24}
                isStroke
                className={nextFlip}
                aria-label={t("QuestionNext")}
                data-testid="ask-user-question-next"
                disabled={isSubmitted || isLast || !isAnswered}
                onClick={goNext}
              />
            </div>
          ) : null}
          <IconButton
            iconName="btn-close"
            size={24}
            aria-label={t("Close")}
            data-testid="ask-user-question-close"
            disabled={isSubmitted}
            onClick={() => submit(null)}
          />
        </div>
      </div>

      <div
        ref={groupRef}
        role={current.multiSelect ? "group" : "radiogroup"}
        aria-label={current.question}
        onKeyDown={onGroupKeyDown}
        // Focusable from script only; Tab still lands on the rows.
        tabIndex={-1}
        className="flex flex-col gap-[4px] outline-none"
      >
        {current.options.map((option, i) => (
          <QuestionRow
            key={option.label}
            label={option.label}
            description={option.description}
            isChecked={choice.picked.includes(option.label)}
            isMultiSelect={current.multiSelect}
            isDisabled={isSubmitted}
            isTabStop={i === tabStop}
            onSelect={() => pick(option.label)}
            testId="ask-user-question-option"
          />
        ))}
        <QuestionRow
          label={t("QuestionOther")}
          isChecked={choice.isOther}
          isMultiSelect={current.multiSelect}
          isDisabled={isSubmitted}
          isTabStop={tabStop === current.options.length}
          onSelect={toggleOther}
          testId="ask-user-question-other-option"
        >
          {choice.isOther ? (
            <input
              // Remounted per step so the field never shows the previous
              // question's text while the state catches up.
              key={step}
              type="text"
              autoFocus
              value={choice.text}
              disabled={isSubmitted}
              placeholder={t("QuestionOtherAnswer")}
              aria-label={t("QuestionOtherAnswer")}
              data-testid="ask-user-question-other"
              onChange={(e) => update({ text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isComposing(e)) {
                  e.preventDefault();
                  goNext();
                }
              }}
              className="box-border h-[var(--ask-user-question-input-height)] w-full min-w-0 rounded-[4px] border border-[var(--border-divider)] bg-transparent px-[12px] text-[length:var(--ask-user-question-input-font-size)] text-[var(--ask-user-question-color)] outline-none select-text placeholder:text-[var(--text-tertiary)] focus:border-[var(--input-active-border-color)]"
            />
          ) : null}
        </QuestionRow>
      </div>

      <div className="flex items-center justify-end gap-[8px]">
        {!isFirst ? (
          <Button
            variant="default"
            data-testid="ask-user-question-back"
            disabled={isSubmitted}
            onClick={goBack}
          >
            {t("QuestionPrevious")}
          </Button>
        ) : null}
        <Button
          data-testid="ask-user-question-submit"
          disabled={isSubmitted || !isAnswered || (isLast && isSendBlocked)}
          onClick={goNext}
        >
          {isLast ? t("QuestionSubmit") : t("QuestionNext")}
        </Button>
      </div>
    </div>
  );
};

/**
 * The clarifying-question call the open thread waits on, with the answer
 * path, or `null` when there is none (or the chat page provides no answer
 * path). See {@link selectPendingQuestion} for where the call comes from.
 */
const usePendingQuestions = () => {
  const { useServersStore, useMessageStore } = useStores();
  const answerQuestion = useAnswerQuestion();
  const live = useServersStore((s) => s.pendingQuestion);
  const threadId = useMessageStore((s) => s._currentThreadId);
  // The composer reads this on every render, so it subscribes only to what
  // can change the answer. While a round runs the newest message is not
  // read at all (see `selectPendingQuestion`), and it changes with every
  // chunk, as does the request flag: both are held still meanwhile.
  const isRunning = useMessageStore(
    (s) => s.isStreamRunning || s.isRequestRunning
  );
  const lastMessage = useMessageStore((s) =>
    s.isStreamRunning || s.isRequestRunning ? undefined : s.messages.at(-1)
  );

  const pending = useMemo(
    () =>
      selectPendingQuestion(
        { pendingQuestion: live },
        {
          _currentThreadId: threadId,
          isStreamRunning: isRunning,
          isRequestRunning: false,
          lastMessage,
        }
      ),
    [live, threadId, isRunning, lastMessage]
  );

  if (!pending || !answerQuestion) return null;
  const { toolCallId, questions } = pending;
  return { toolCallId, questions, answerQuestion };
};

/**
 * Whether {@link AskUserQuestionPanel} is showing — the composer gives up
 * its place to it meanwhile.
 */
const useIsAskingUser = (): boolean => usePendingQuestions() !== null;

/**
 * Shows the clarifying questions the round is paused on in place of the
 * composer, so they are answered where the user types rather than somewhere
 * up the thread. Renders nothing unless the open thread waits on an
 * `ask_user_question` call and the chat page provides the answer path.
 */
const AskUserQuestionPanel = () => {
  const pending = usePendingQuestions();
  if (!pending) return null;

  return (
    <QuestionSteps
      // A new call starts from a clean slate.
      key={pending.toolCallId}
      questions={pending.questions}
      answerQuestion={pending.answerQuestion}
    />
  );
};

export { AskUserQuestionPanel, useIsAskingUser };
