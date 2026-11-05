import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { readToolCall } from "../../../core/services/ai/tool-call";
import {
  readAskUserQuestionsFromCall,
  readAskUserResult,
} from "../../../shared/ask-user";
import { useI18n } from "../../providers/LocalesProvider";
import { useStores } from "../../store/context";
import { Icon } from "../icon";
import { LoadingDots } from "../loading-dots";

/**
 * Renders an `ask_user_question` tool call in the thread as a read-only
 * record: the questions and, once answered, the answers under each. The
 * questions are answered in {@link AskUserQuestionPanel}, shown in place
 * of the composer, while the round is paused on this call.
 *
 * @see ASK_USER_TOOL
 */
const AskUserQuestionCard: ToolCallMessagePartComponent = ({
  toolCallId,
  args,
  argsText,
  result,
}) => {
  const { t } = useI18n();
  const { useServersStore } = useStores();

  // Matched by call id, not by "is there a pending question": a card left
  // unanswered in an older turn, or in another thread, must not read as
  // waiting for a question the round is paused on elsewhere.
  const isPending = useServersStore((s) => {
    const pending = s.pendingQuestion;
    if (!pending || result !== undefined) return false;
    return (
      readToolCall(pending.message, pending.idx)?.toolCallId === toolCallId
    );
  });

  const questions = readAskUserQuestionsFromCall(args, argsText);
  const stored = readAskUserResult(result);

  if (!questions) {
    return (
      <div
        data-testid="ask-user-question"
        className="my-[8px] flex items-center gap-[10px] text-[var(--text-tertiary)]"
      >
        <Icon name="attention" size={24} color="var(--text-tertiary)" />
        <LoadingDots />
      </div>
    );
  }

  const state = stored ? "answered" : isPending ? "pending" : "inactive";

  return (
    <div
      data-testid="ask-user-question"
      data-state={state}
      className="my-[8px] flex w-full flex-col gap-[12px] rounded-[8px] border border-[var(--border-divider)] p-[12px] text-[var(--tool-fallback-color)]"
    >
      {questions.map((question, index) => {
        const storedAnswer =
          stored && "answers" in stored ? stored.answers[index] : undefined;
        return (
          <div key={index} className="flex flex-col gap-[4px]">
            <p
              data-testid="ask-user-question-text"
              className="font-bold text-[var(--tool-fallback-color)]"
            >
              {question.question}
            </p>
            {storedAnswer ? (
              <p
                data-testid="ask-user-question-answer"
                className="flex items-center gap-[8px] text-[var(--text-tertiary)]"
              >
                {storedAnswer.answer.length > 0 ? (
                  <>
                    <Icon
                      name="checked"
                      size={16}
                      color="var(--text-tertiary)"
                    />
                    <span className="min-w-0 break-words">
                      {storedAnswer.answer.join(", ")}
                    </span>
                  </>
                ) : (
                  t("QuestionSkipped")
                )}
              </p>
            ) : null}
          </div>
        );
      })}

      {stored && "skipped" in stored ? (
        <p className="text-[var(--text-tertiary)]">{t("QuestionSkipped")}</p>
      ) : null}

      {state === "inactive" ? (
        <p
          data-testid="ask-user-question-unanswered"
          className="text-[var(--text-tertiary)]"
        >
          {t("QuestionNotAnswered")}
        </p>
      ) : null}
    </div>
  );
};

export { AskUserQuestionCard };
export { AskUserQuestionPanel, useIsAskingUser } from "./AskUserQuestionPanel";
