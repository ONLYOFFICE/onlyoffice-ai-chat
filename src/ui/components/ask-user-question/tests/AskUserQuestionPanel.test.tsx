// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const { serversState, messageState } = vi.hoisted(() => ({
  serversState: { pendingQuestion: undefined as unknown },
  messageState: {
    _currentThreadId: "t1" as string | null,
    isStreamRunning: false,
    isRequestRunning: false,
    messages: [] as unknown[],
  },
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

import type { ComponentProps } from "react";
import { AskUserQuestionCall, AskUserQuestionPanel, useIsAskingUser } from "..";
import { AskUserAnswerContext } from "../context";
import { WidgetConfigProvider } from "../../../../widget-config";
import type { WidgetConfig } from "../../../../widget-config";
import { readAskUserQuestionsFromCall } from "../../../../shared/ask-user";
import type { AskUserAnswers } from "../../../../shared/ask-user";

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

// The store holds the questions as `useMessages` read them off the call.
const pendingFor = (
  toolCallId: string,
  questions: unknown[] = [],
  threadId = "t1"
) => {
  const args = { questions };
  return {
    threadId,
    messageId: "m1",
    idx: 0,
    toolCallId,
    questions: readAskUserQuestionsFromCall(args, undefined) ?? [],
    message: {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId, toolName: "ask_user_question", args },
      ],
    },
  };
};

const renderPanel = (
  questions: unknown[],
  answer = vi.fn<(answers: AskUserAnswers | null) => void>(),
  config: WidgetConfig = {}
) => {
  serversState.pendingQuestion = pendingFor("c1", questions);
  render(
    <WidgetConfigProvider config={config}>
      <AskUserAnswerContext.Provider value={answer}>
        <AskUserQuestionPanel />
      </AskUserAnswerContext.Provider>
    </WidgetConfigProvider>
  );
  return answer;
};

const questionText = () =>
  screen.getByTestId("ask-user-question-text").textContent;

beforeEach(() => {
  // jsdom reports a window without focus; the widget's window has it.
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  serversState.pendingQuestion = undefined;
  messageState._currentThreadId = "t1";
  messageState.isStreamRunning = false;
  messageState.isRequestRunning = false;
  messageState.messages = [];
});

type ToolCallProps = ComponentProps<typeof AskUserQuestionCall>;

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

    fireEvent.click(screen.getByText("Edit the original"));
    fireEvent.click(screen.getByText("Work on a copy"));
    expect(checkedLabels()).toEqual(["Work on a copy"]);
    expect(answer).not.toHaveBeenCalled();

    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith([["Work on a copy"]]);
  });

  it("heads the panel with the question, step arrows and Close beside it", () => {
    renderPanel(DOCUMENT_QUESTIONS);
    expect(screen.queryByText("QuestionTitle")).toBeNull();
    const header = screen.getByTestId("ask-user-question-text").parentElement!;
    expect(
      header.contains(screen.getByTestId("ask-user-question-progress"))
    ).toBe(true);
    expect(header.contains(screen.getByTestId("ask-user-question-close"))).toBe(
      true
    );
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

  it("puts an option's description on its own line under the label", () => {
    renderPanel([COPY_QUESTION]);
    const [first] = screen.getAllByRole("radio");
    expect(first.firstElementChild?.textContent).toBe("Edit the original");
    expect(
      screen.getByTestId("ask-user-question-option-description").textContent
    ).toBe("Changes the file in place");
  });

  it("closes on Escape", () => {
    const answer = renderPanel(DOCUMENT_QUESTIONS);
    fireEvent.keyDown(screen.getByText("Report"), { key: "Escape" });
    expect(answer).toHaveBeenCalledWith(null);
  });

  it("keeps its Escape from the host's own Escape handling", () => {
    const hostEscape = vi.fn();
    document.addEventListener("keydown", hostEscape);
    try {
      renderPanel(DOCUMENT_QUESTIONS);
      fireEvent.keyDown(screen.getByText("Report"), { key: "Escape" });
      expect(hostEscape).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", hostEscape);
    }
  });

  it("moves the focus between the rows with the arrow keys", () => {
    renderPanel([COPY_QUESTION]);
    const rows = screen.getAllByRole("radio");
    const group = screen.getByRole("radiogroup");
    // The panel takes the focus from the composer it replaces, on the group
    // so no row shows a focus ring before the user moves.
    expect(document.activeElement).toBe(group);
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    // The first arrow lands on the Tab stop.
    fireEvent.keyDown(group, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[0]);
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: "ArrowUp" });
    fireEvent.keyDown(rows[0], { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows[2]);
  });

  describe("focus", () => {
    it("leaves the focus with the host's page outside the widget", () => {
      // The host's editor next to the widget holds the caret when the
      // question arrives (or is restored on opening the thread).
      const editor = document.createElement("textarea");
      document.body.appendChild(editor);
      editor.focus();
      const answer = renderPanel([COPY_QUESTION]);
      expect(document.activeElement).toBe(editor);
      // Escape in the host's editor does not reach the panel.
      fireEvent.keyDown(editor, { key: "Escape" });
      expect(answer).not.toHaveBeenCalled();
      editor.remove();
    });

    it("leaves the focus alone while another window or frame holds it", () => {
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      renderPanel([COPY_QUESTION]);
      expect(document.activeElement).toBe(document.body);
    });

    it("takes the focus from elsewhere in the widget", () => {
      const root = document.createElement("div");
      root.className = "aui-root";
      const field = document.createElement("textarea");
      root.appendChild(field);
      document.body.appendChild(root);
      field.focus();
      serversState.pendingQuestion = pendingFor("c1", [COPY_QUESTION]);
      render(
        <AskUserAnswerContext.Provider value={vi.fn()}>
          <AskUserQuestionPanel />
        </AskUserAnswerContext.Provider>,
        { container: root }
      );
      expect(document.activeElement).toBe(screen.getByRole("radiogroup"));
      root.remove();
    });
  });

  describe("the host's gates on the composer", () => {
    it("takes no input under composerDisabled", () => {
      const answer = renderPanel([COPY_QUESTION], undefined, {
        composerDisabled: true,
      });
      const panel = screen.getByTestId("ask-user-question-panel");
      expect(panel.hasAttribute("inert")).toBe(true);
      expect(panel.getAttribute("aria-disabled")).toBe("true");
      expect(document.activeElement).toBe(document.body);
      // `inert` keeps real input out; the handlers refuse it as well.
      fireEvent.click(screen.getByText("Edit the original"));
      fireEvent.click(button("ask-user-question-submit"));
      fireEvent.keyDown(panel, { key: "Escape" });
      fireEvent.click(button("ask-user-question-close"));
      expect(answer).not.toHaveBeenCalled();
    });

    it("keeps Submit off under a notice that blocks sending, but lets the user close", () => {
      const answer = renderPanel(DOCUMENT_QUESTIONS, undefined, {
        composerNotice: { title: "Top up", blocksSending: true },
      });
      // Next only moves between the questions and stays available.
      fireEvent.click(screen.getByText("Report"));
      fireEvent.click(button("ask-user-question-submit"));
      expect(questionText()).toBe("Which sections?");
      fireEvent.click(screen.getByTestId("ask-user-question-other-option"));
      const field = screen.getByTestId("ask-user-question-other");
      fireEvent.change(field, { target: { value: "All" } });
      expect(button("ask-user-question-submit").disabled).toBe(true);
      fireEvent.keyDown(field, { key: "Enter" });
      expect(answer).not.toHaveBeenCalled();
      // Closing starts no round.
      fireEvent.click(button("ask-user-question-close"));
      expect(answer).toHaveBeenCalledWith(null);
    });
  });

  it("picks the n-th row with a digit key, the last being Other", () => {
    const answer = renderPanel([COPY_QUESTION]);
    const panel = screen.getByTestId("ask-user-question-panel");
    fireEvent.keyDown(panel, { key: "2" });
    expect(checkedLabels()).toEqual(["Work on a copy"]);
    fireEvent.keyDown(panel, { key: "3" });
    const field = screen.getByTestId("ask-user-question-other");
    // A digit typed into the field is text, not a pick.
    fireEvent.keyDown(field, { key: "1" });
    expect(screen.getByTestId("ask-user-question-other")).toBe(field);
    fireEvent.keyDown(panel, { key: "9" });
    expect(answer).not.toHaveBeenCalled();
  });

  it("does not submit on the Enter that confirms an input method's text", () => {
    const answer = renderPanel([COPY_QUESTION]);
    fireEvent.click(screen.getByTestId("ask-user-question-other-option"));
    const field = screen.getByTestId("ask-user-question-other");
    fireEvent.change(field, { target: { value: "写一份报告" } });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    expect(answer).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(answer).toHaveBeenCalledWith([["写一份报告"]]);
  });

  describe("a call restored from the thread", () => {
    const lastMessage = (questions: unknown[], result?: unknown) => ({
      id: "m9",
      role: "assistant",
      content: [
        { type: "text", text: "A couple of questions first." },
        {
          type: "tool-call",
          toolCallId: "c9",
          toolName: "ask_user_question",
          args: { questions },
          ...(result === undefined ? {} : { result }),
        },
      ],
    });

    const renderRestored = () =>
      render(
        <AskUserAnswerContext.Provider value={vi.fn()}>
          <AskUserQuestionPanel />
        </AskUserAnswerContext.Provider>
      );

    it("is asked when the newest message waits on it", () => {
      // No live call in the store: a reload, or a round that lost the
      // screen to another thread.
      messageState.messages = [lastMessage([COPY_QUESTION])];
      renderRestored();
      expect(questionText()).toBe(COPY_QUESTION.question);
    });

    it("is not asked once it has a result, while a round runs, or when it cannot be shown", () => {
      messageState.messages = [
        lastMessage([COPY_QUESTION], { skipped: true, note: "" }),
      ];
      renderRestored();
      expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();

      document.body.innerHTML = "";
      messageState.messages = [lastMessage([COPY_QUESTION])];
      messageState.isStreamRunning = true;
      renderRestored();
      expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();

      document.body.innerHTML = "";
      messageState.isStreamRunning = false;
      messageState.messages = [
        lastMessage(Array.from({ length: 5 }, (_, i) => `Q${i}?`)),
      ];
      renderRestored();
      expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();
    });
  });

  describe("a live call the thread has moved past", () => {
    // The call this session paused on, its message read back from storage.
    const liveMessage = (result?: unknown) => ({
      id: "m1",
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "ask_user_question",
          args: { questions: [COPY_QUESTION] },
          ...(result === undefined ? {} : { result }),
        },
      ],
    });

    const renderLive = () => {
      serversState.pendingQuestion = pendingFor("c1", [COPY_QUESTION]);
      render(
        <AskUserAnswerContext.Provider value={vi.fn()}>
          <AskUserQuestionPanel />
        </AskUserAnswerContext.Provider>
      );
    };

    it("is still asked while its message waits on it", () => {
      messageState.messages = [liveMessage()];
      renderLive();
      expect(questionText()).toBe(COPY_QUESTION.question);
    });

    it("is not asked once its message carries a result", () => {
      // Answered or closed in another tab, then the list was read again.
      messageState.messages = [liveMessage(JSON.stringify({ answers: [] }))];
      renderLive();
      expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();
    });

    it("gives way to the thread's newest message once the thread went on", () => {
      messageState.messages = [
        liveMessage(),
        { id: "m2", role: "assistant", content: [{ type: "text", text: "Done." }] },
      ];
      renderLive();
      expect(screen.queryByTestId("ask-user-question-panel")).toBeNull();

      // A newer question in the newest message is the one asked.
      document.body.innerHTML = "";
      messageState.messages = [
        liveMessage(),
        {
          id: "m3",
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "c3",
              toolName: "ask_user_question",
              args: { questions: ["Which format?"] },
            },
          ],
        },
      ];
      renderLive();
      expect(questionText()).toBe("Which format?");
    });

    it("stands while a round runs, whatever the list shows", () => {
      messageState.isStreamRunning = true;
      messageState.messages = [{ id: "m0", role: "user", content: [] }];
      renderLive();
      expect(questionText()).toBe(COPY_QUESTION.question);
    });
  });
});

describe("AskUserQuestionCall", () => {
  const renderCall = (result: unknown) =>
    render(
      <AskUserQuestionCall
        {...({
          toolName: "ask_user_question",
          toolCallId: "c1",
          args: {},
          argsText: "",
          result,
        } as unknown as ToolCallProps)}
      />
    );

  it("draws nothing while the call waits or after an error result", () => {
    renderCall(undefined);
    renderCall({ error: "The call carried no question." });
    expect(screen.queryByTestId("ask-user-question-summary")).toBeNull();
  });

  it("draws each answered question with the user's choice", () => {
    renderCall(
      JSON.stringify({
        answers: [
          { question: "Which document?", answer: ["Report"] },
          { question: "Which sections?", answer: ["Intro", "Glossary"] },
        ],
      })
    );
    expect(screen.getByText("QuestionAnswered")).toBeTruthy();
    expect(
      screen
        .getAllByTestId("ask-user-question-summary-answer")
        .map((n) => n.textContent)
    ).toEqual(["Report", "Intro, Glossary"]);
  });

  it("leaves a note when the user closed the questions", () => {
    renderCall({ skipped: true, note: "…" });
    expect(screen.getByTestId("ask-user-question-summary").textContent).toBe(
      "QuestionDeclined"
    );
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
