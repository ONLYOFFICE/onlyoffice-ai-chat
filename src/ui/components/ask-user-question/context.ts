import { createContext, useContext } from "react";

/**
 * Answers the pending clarifying questions — `useMessages().answerQuestion`,
 * provided by the chat page so {@link AskUserQuestionPanel} can resume the
 * round. One answer list per question, in order; `null` skips.
 */
type AnswerQuestion = (answers: string[][] | null) => void;

const AskUserAnswerContext = createContext<AnswerQuestion | null>(null);

/**
 * The answer handler for {@link AskUserQuestionPanel}, or `null` outside a
 * chat page (the panel then renders nothing).
 */
const useAnswerQuestion = (): AnswerQuestion | null =>
  useContext(AskUserAnswerContext);

export { AskUserAnswerContext, useAnswerQuestion };
export type { AnswerQuestion };
