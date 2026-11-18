import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { readAskUserResult } from "../../../shared/ask-user";
import { useI18n } from "../../providers/LocalesProvider";

/**
 * Renderer for an `ask_user_question` tool call in the thread. While the
 * call waits, it draws nothing: the questions are asked in
 * {@link AskUserQuestionPanel}, shown in place of the composer. Once the
 * user has answered, it draws what was asked and what the user chose, so
 * the thread keeps a record the model's next reply can be read against.
 * A call the user closed leaves a one-line note. A call rejected as
 * malformed draws nothing, because the model asks again right after it.
 * Registered by name so the call does not fall through to the generic
 * tool renderer.
 *
 * @see ASK_USER_TOOL
 */
const AskUserQuestionCall: ToolCallMessagePartComponent = ({ result }) => {
  const { t } = useI18n();
  const parsed = readAskUserResult(result);
  if (!parsed || "error" in parsed) return null;

  if ("skipped" in parsed) {
    return (
      <p
        data-testid="ask-user-question-summary"
        className="my-[8px] text-[var(--text-tertiary)]"
      >
        {t("QuestionDeclined")}
      </p>
    );
  }

  const answered = parsed.answers.filter((a) => a.answer.length > 0);
  if (answered.length === 0) return null;

  return (
    <div
      data-testid="ask-user-question-summary"
      className="my-[8px] flex flex-col gap-[8px]"
    >
      <p className="text-[var(--text-tertiary)]">{t("QuestionAnswered")}</p>
      <ul className="flex flex-col gap-[8px]">
        {answered.map((entry, i) => (
          <li key={i} className="flex flex-col break-words">
            <span className="text-[var(--text-tertiary)]">
              {entry.question}
            </span>
            <span
              data-testid="ask-user-question-summary-answer"
              className="text-[var(--text-normal)]"
            >
              {entry.answer.join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export { AskUserQuestionCall };
export { AskUserQuestionPanel, useIsAskingUser } from "./AskUserQuestionPanel";
