// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ComponentProps } from "react";

const { serversState, messageState } = vi.hoisted(() => ({
  serversState: { pendingQuestion: undefined as unknown },
  messageState: { _currentThreadId: "t1" as string | null },
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useServersStore: (selector: (s: typeof serversState) => unknown) =>
      selector(serversState),
    useMessageStore: (selector: (s: typeof messageState) => unknown) =>
      selector(messageState),
  }),
}));

vi.mock("../../icon", () => ({
  Icon: ({ name }: { name: string }) => <span data-testid={`icon-${name}`} />,
}));

import { AskUserQuestionCard, AskUserQuestionPanel, useIsAskingUser } from "..";
import { AskUserAnswerContext } from "../context";

type CardProps = ComponentProps<typeof AskUserQuestionCard>;

const COPY_QUESTION = {
  question: "Edit the original or work on a copy?",
  options: [
    { label: "Edit the original", description: "Changes the file in place" },
    { label: "Work on a copy" },
  ],
};

const DOCUMENT_QUESTIONS = [
  { question: "Which document?", options: ["Report", "Letter"] },
  {
    question: "Which sections?",
    options: ["Intro", "Summary", "Appendix"],
    multiSelect: true,
  },
];

const pendingFor = (
  toolCallId: string,
  questions: unknown[] = [],
  threadId = "t1"
) => ({
  threadId,
  messageId: "m1",
  idx: 0,
  message: {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId,
        toolName: "ask_user_question",
        args: { questions },
      },
    ],
  },
});

const renderCard = (questions: unknown[], props: Partial<CardProps> = {}) => {
  const args = { questions };
  render(
    <AskUserQuestionCard
      {...({
        type: "tool-call",
        toolCallId: "c1",
        toolName: "ask_user_question",
        args,
        argsText: JSON.stringify(args),
        result: undefined,
        ...props,
      } as unknown as CardProps)}
    />
  );
};

const renderPanel = (
  questions: unknown[],
  answer = vi.fn<(answers: string[][] | null) => void>()
) => {
  serversState.pendingQuestion = pendingFor("c1", questions);
  render(
    <AskUserAnswerContext.Provider value={answer}>
      <AskUserQuestionPanel />
    </AskUserAnswerContext.Provider>
  );
  return answer;
};

const questionText = () =>
  screen.getByTestId("ask-user-question-text").textContent;

beforeEach(() => {
  serversState.pendingQuestion = undefined;
  messageState._currentThreadId = "t1";
});

const button = (testId: string) =>
  screen.getByTestId(testId) as HTMLButtonElement;

const checkedLabels = () =>
  [...document.querySelectorAll("[aria-checked='true']")].map(
    (n) => n.textContent
  );

describe("AskUserQuestionPanel", () => {
  it("takes a single choice with radio buttons and sends it only on Submit", () => {
    const answer = renderPanel([COPY_QUESTION]);
    expect(screen.queryByTestId("ask-user-question-progress")).toBeNull();
    expect(screen.queryByTestId("ask-user-question-back")).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.queryByRole("checkbox")).toBeNull();

    const submit = button("ask-user-question-submit");
    expect(submit.textContent).toBe("QuestionSubmit");
    expect(submit.disabled).toBe(true);

    fireEvent.click(
      screen.getByText("Edit the original: Changes the file in place")
    );
    fireEvent.click(screen.getByText("Work on a copy"));
    expect(checkedLabels()).toEqual(["Work on a copy"]);
    expect(answer).not.toHaveBeenCalled();

    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith([["Work on a copy"]]);
  });

  it("has no title: the header holds only the step arrows and Close", () => {
    renderPanel(DOCUMENT_QUESTIONS);
    expect(screen.queryByText("QuestionTitle")).toBeNull();
    expect(screen.getByTestId("ask-user-question-progress").textContent).toBe(
      "1/2"
    );
  });

  it("selects a row from its radio / checkbox as well as its label", () => {
    const answer = renderPanel([COPY_QUESTION]);
    const label = screen.getByText("Work on a copy");
    // label button → content column → row; the indicator is the row's first child.
    const indicator = label.parentElement!.parentElement!.firstElementChild!;
    fireEvent.click(indicator);
    expect(checkedLabels()).toEqual(["Work on a copy"]);
    fireEvent.click(button("ask-user-question-submit"));
    expect(answer).toHaveBeenCalledWith([["Work on a copy"]]);
  });

  it("shows the field for an own answer only while Other is selected", () => {
    const answer = renderPanel([COPY_QUESTION]);
    expect(screen.queryByTestId("ask-user-question-other")).toBeNull();

    fireEvent.click(screen.getByTestId("ask-user-question-other-option"));
    const field = screen.getByTestId("ask-user-question-other");
    // "Other" with nothing typed is not an answer yet.
    expect(button("ask-user-question-submit").disabled).toBe(true);
    fireEvent.change(field, { target: { value: "  " } });
    expect(button("ask-user-question-submit").disabled).toBe(true);
    fireEvent.change(field, { target: { value: " Ask me later " } });
    expect(button("ask-user-question-submit").disabled).toBe(false);

    // Picking an option replaces "Other" in a single-choice question.
    fireEvent.click(screen.getByText("Work on a copy"));
    expect(screen.queryByTestId("ask-user-question-other")).toBeNull();
    fireEvent.click(screen.getByTestId("ask-user-question-other-option"));
    fireEvent.keyDown(screen.getByTestId("ask-user-question-other"), {
      key: "Enter",
    });
    expect(answer).toHaveBeenCalledWith([["Ask me later"]]);
  });

  it("takes multiple choices with checkboxes, Other included", () => {
    const answer = renderPanel([DOCUMENT_QUESTIONS[1]]);
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.queryByRole("radio")).toBeNull();

    fireEvent.click(screen.getByText("Intro"));
    fireEvent.click(screen.getByText("Appendix"));
    fireEvent.click(screen.getByText("Intro"));
    fireEvent.click(screen.getByTestId("ask-user-question-other-option"));
    fireEvent.change(screen.getByTestId("ask-user-question-other"), {
      target: { value: " Glossary " },
    });
    fireEvent.click(button("ask-user-question-submit"));
    expect(answer).toHaveBeenCalledWith([["Appendix", "Glossary"]]);
  });

  it("walks the questions with Next and Back, keeping every choice", () => {
    const answer = renderPanel(DOCUMENT_QUESTIONS);
    expect(questionText()).toBe("Which document?");
    expect(screen.getByTestId("ask-user-question-progress").textContent).toBe(
      "1/2"
    );
    const next = () => button("ask-user-question-submit");
    expect(next().textContent).toBe("QuestionNext");
    expect(screen.queryByTestId("ask-user-question-back")).toBeNull();

    fireEvent.click(screen.getByText("Report"));
    expect(questionText()).toBe("Which document?");
    fireEvent.click(next());
    expect(questionText()).toBe("Which sections?");
    expect(next().textContent).toBe("QuestionSubmit");

    fireEvent.click(screen.getByText("Summary"));
    fireEvent.click(button("ask-user-question-back"));
    expect(questionText()).toBe("Which document?");
    expect(checkedLabels()).toEqual(["Report"]);
    fireEvent.click(screen.getByText("Letter"));

    fireEvent.click(button("ask-user-question-next"));
    expect(checkedLabels()).toEqual(["Summary"]);
    fireEvent.click(next());
    expect(answer).toHaveBeenCalledWith([["Letter"], ["Summary"]]);
  });

  it("never moves past a question without an answer", () => {
    const answer = renderPanel(DOCUMENT_QUESTIONS);
    expect(button("ask-user-question-prev").disabled).toBe(true);
    expect(button("ask-user-question-next").disabled).toBe(true);
    expect(button("ask-user-question-submit").disabled).toBe(true);
    fireEvent.click(button("ask-user-question-next"));
    expect(questionText()).toBe("Which document?");

    fireEvent.click(screen.getByText("Report"));
    fireEvent.click(button("ask-user-question-next"));
    expect(questionText()).toBe("Which sections?");
    expect(button("ask-user-question-next").disabled).toBe(true);
    expect(button("ask-user-question-submit").disabled).toBe(true);
    expect(answer).not.toHaveBeenCalled();
  });

  it("shows single and multiple choice the same way", () => {
    renderPanel(DOCUMENT_QUESTIONS);
    // The panel's parts in order, each run of option rows counted once.
    const layout = () =>
      [
        ...screen
          .getByTestId("ask-user-question-panel")
          .querySelectorAll("[data-testid^='ask-user-question-']"),
      ]
        .map((n) => (n as HTMLElement).dataset.testid)
        .filter((id, i, all) => id !== all[i - 1])
        // Back comes and goes with the step, not with the question type.
        .filter((id) => id !== "ask-user-question-back");
    fireEvent.click(screen.getByText("Report"));
    fireEvent.click(button("ask-user-question-submit"));
    const multi = layout();
    fireEvent.click(button("ask-user-question-back"));
    expect(layout()).toEqual(multi);
    expect(screen.queryByTestId("ask-user-question-skip")).toBeNull();
  });

  it("closing dismisses every question at once", () => {
    const answer = renderPanel(DOCUMENT_QUESTIONS);
    fireEvent.click(screen.getByText("Report"));
    fireEvent.click(button("ask-user-question-close"));
    fireEvent.click(button("ask-user-question-close"));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith(null);
  });

  it("renders nothing for a question pending in another thread", () => {
    messageState._currentThreadId = "t2";
    renderPanel([COPY_QUESTION]);
    expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();
  });

  it("renders nothing without an answer path", () => {
    serversState.pendingQuestion = pendingFor("c1", [COPY_QUESTION]);
    render(<AskUserQuestionPanel />);
    expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();
  });
});

describe("useIsAskingUser", () => {
  const Probe = () => (
    <span data-testid="probe">{String(useIsAskingUser())}</span>
  );
  const renderProbe = () =>
    render(
      <AskUserAnswerContext.Provider value={vi.fn()}>
        <Probe />
      </AskUserAnswerContext.Provider>
    );

  it("is true while the open thread waits on a question", () => {
    serversState.pendingQuestion = pendingFor("c1", [COPY_QUESTION]);
    renderProbe();
    expect(screen.getByTestId("probe").textContent).toBe("true");
  });

  it("is false otherwise", () => {
    serversState.pendingQuestion = pendingFor("c1", [COPY_QUESTION], "t2");
    renderProbe();
    expect(screen.getByTestId("probe").textContent).toBe("false");
  });
});

describe("AskUserQuestionCard", () => {
  it("lists the questions without controls while they wait for an answer", () => {
    serversState.pendingQuestion = pendingFor("c1");
    renderCard(DOCUMENT_QUESTIONS);
    expect(screen.getByTestId("ask-user-question").dataset.state).toBe(
      "pending"
    );
    expect(screen.getAllByTestId("ask-user-question-text")).toHaveLength(2);
    expect(screen.queryByTestId("ask-user-question-option")).toBeNull();
    expect(screen.queryByTestId("ask-user-question-unanswered")).toBeNull();
  });

  it("reads as unanswered when the paused round waits on another call", () => {
    serversState.pendingQuestion = pendingFor("other");
    renderCard([COPY_QUESTION]);
    expect(screen.getByTestId("ask-user-question").dataset.state).toBe(
      "inactive"
    );
    expect(screen.getByText("QuestionNotAnswered")).toBeTruthy();
  });

  it("shows the stored answer under each question", () => {
    renderCard(DOCUMENT_QUESTIONS, {
      result: {
        answers: [
          { question: "Which document?", answer: ["Report"] },
          { question: "Which sections?", answer: ["Intro", "Summary"] },
        ],
      },
    });
    expect(
      screen
        .getAllByTestId("ask-user-question-answer")
        .map((n) => n.textContent)
    ).toEqual(["Report", "Intro, Summary"]);
  });

  it("shows skipped questions as skipped", () => {
    renderCard([COPY_QUESTION], {
      result: JSON.stringify({ skipped: true, note: "n" }),
    });
    expect(screen.getByText("QuestionSkipped")).toBeTruthy();
  });

  it("shows a loader while the arguments are still streaming", () => {
    renderCard([], { args: {}, argsText: '{"questions": [{"question": "Ed' });
    expect(screen.queryByTestId("ask-user-question-text")).toBeNull();
  });
});
