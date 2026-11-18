import { useState } from "react";
import type { ReactNode } from "react";
import type { AskUserAnswers, AskUserQuestion } from "../../../shared/ask-user";
import { cn } from "../../../shared/utils";
import { useComponents } from "../../providers/ComponentsProvider";
import { useI18n } from "../../providers/LocalesProvider";
import { useStores } from "../../store/context";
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

/**
 * The answer a choice amounts to: the picked options plus the typed text
 * when "Other" is selected. "Other" with nothing typed is no answer yet.
 */
const answerOf = (choice: Choice): string[] => {
  const typed = choice.isOther ? choice.text.trim() : "";
  return typed ? [...choice.picked, typed] : choice.picked;
};

type QuestionRowProps = {
  label: string;
  isChecked: boolean;
  /** Checkbox look and role when true, radio otherwise. */
  isMultiSelect: boolean;
  isDisabled: boolean;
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
 * `children` go under the label; the indicator stays on the label's first
 * line so revealing the field does not move it.
 */
const QuestionRow = ({
  label,
  isChecked,
  isMultiSelect,
  isDisabled,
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
        <span inert className="flex">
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
          data-testid={testId}
          onClick={onSelect}
          className="w-full break-words rounded-[4px] text-start leading-[24px] text-[var(--ask-user-question-color)] enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--input-active-border-color)]"
        >
          {label}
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
 * A question cannot be left without an answer — an unanswered result makes
 * the model ask again — so the only way out without answering is closing
 * the panel.
 */
const QuestionSteps = ({ questions, answerQuestion }: QuestionStepsProps) => {
  const { t, isRTL } = useI18n();
  const { Button, IconButton } = useComponents();

  const [step, setStep] = useState(0);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [isSubmitted, setIsSubmitted] = useState(false);

  const current = questions[step];
  const choice = choices[step] ?? EMPTY_CHOICE;
  const isFirst = step === 0;
  const isLast = step === questions.length - 1;
  const isAnswered = answerOf(choice).length > 0;

  const update = (next: Partial<Choice>) =>
    setChoices({ ...choices, [step]: { ...choice, ...next } });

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
    if (isSubmitted) return;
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

  // The previous-item glyph points left; mirrored for the other direction.
  const prevFlip = isRTL ? "rotate-180" : undefined;
  const nextFlip = isRTL ? undefined : "rotate-180";

  return (
    <div
      data-testid="ask-user-question-panel"
      className="flex w-full flex-col gap-[var(--ask-user-question-gap)] rounded-[4px] border border-[var(--border-divider)] bg-[var(--layout-background-color)] p-[var(--ask-user-question-padding)] text-[var(--ask-user-question-color)]"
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
        role={current.multiSelect ? "group" : "radiogroup"}
        aria-label={current.question}
        className="flex flex-col gap-[4px]"
      >
        {current.options.map((option) => (
          <QuestionRow
            key={option.label}
            label={
              option.description
                ? `${option.label}: ${option.description}`
                : option.label
            }
            isChecked={choice.picked.includes(option.label)}
            isMultiSelect={current.multiSelect}
            isDisabled={isSubmitted}
            onSelect={() => pick(option.label)}
            testId="ask-user-question-option"
          />
        ))}
        <QuestionRow
          label={t("QuestionOther")}
          isChecked={choice.isOther}
          isMultiSelect={current.multiSelect}
          isDisabled={isSubmitted}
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
                if (e.key === "Enter") {
                  e.preventDefault();
                  goNext();
                }
              }}
              className="box-border h-[var(--ask-user-question-input-height)] w-full min-w-0 rounded-[4px] border border-[var(--border-divider)] bg-transparent px-[12px] text-[var(--ask-user-question-color)] outline-none select-text placeholder:text-[var(--text-tertiary)] focus:border-[var(--input-active-border-color)]"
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
          disabled={isSubmitted || !isAnswered}
          onClick={goNext}
        >
          {isLast ? t("QuestionSubmit") : t("QuestionNext")}
        </Button>
      </div>
    </div>
  );
};

/**
 * The pending clarifying-question call of the open thread, or `null` when
 * there is none (or the chat page provides no answer path).
 */
const usePendingQuestions = () => {
  const { useServersStore, useMessageStore } = useStores();
  const answerQuestion = useAnswerQuestion();
  const pending = useServersStore((s) => s.pendingQuestion);
  const currentThreadId = useMessageStore((s) => s._currentThreadId);

  if (!pending || !answerQuestion) return null;
  if (pending.threadId !== currentThreadId) return null;
  if (pending.questions.length === 0) return null;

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
 * up the thread. Renders nothing unless the open thread has a pending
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
