import { describe, expect, it } from "vitest";
import {
  ASK_USER_MAX_OPTIONS,
  ASK_USER_MAX_QUESTIONS,
  ASK_USER_TOOL_DEFINITION,
  askUserCallProblem,
  buildAskUserErrorResult,
  buildAskUserResult,
  isAskUserSkipped,
  isAskUserTool,
  readAskUserQuestions,
  readAskUserQuestionsFromCall,
  readAskUserResult,
} from "../ask-user";
import { augmentToolWithIntent } from "../tool-intent";

describe("readAskUserQuestions", () => {
  it("reads the documented shape", () => {
    expect(
      readAskUserQuestions({
        questions: [
          {
            question: " Which document? ",
            options: [
              { label: "Report", description: "A formal report" },
              { label: "Letter" },
            ],
          },
          { question: "Sections?", options: ["Intro"], multiSelect: true },
        ],
      })
    ).toEqual([
      {
        question: "Which document?",
        options: [
          { label: "Report", description: "A formal report" },
          { label: "Letter" },
        ],
        multiSelect: false,
      },
      {
        question: "Sections?",
        options: [{ label: "Intro" }],
        multiSelect: true,
      },
    ]);
  });

  it("tolerates an args envelope, JSON strings and a stringly boolean", () => {
    expect(
      readAskUserQuestions({
        args: {
          questions: JSON.stringify([
            {
              question: "Copy?",
              options: JSON.stringify(["Yes", "", { label: "  " }, "No"]),
              multiSelect: "true",
            },
            "Anything else?",
          ]),
        },
      })
    ).toEqual([
      {
        question: "Copy?",
        options: [{ label: "Yes" }, { label: "No" }],
        multiSelect: true,
      },
      { question: "Anything else?", options: [], multiSelect: false },
    ]);
  });

  it("accepts a single question given at the top level", () => {
    expect(
      readAskUserQuestions({ question: "Copy?", options: ["Yes", "No"] })
    ).toEqual([
      {
        question: "Copy?",
        options: [{ label: "Yes" }, { label: "No" }],
        multiSelect: false,
      },
    ]);
  });

  it("reads every question, leaving the limits to askUserCallProblem", () => {
    const questions = Array.from({ length: 6 }, (_, i) => `Q${i}?`);
    expect(readAskUserQuestions({ questions })).toHaveLength(6);
  });

  it("keeps the first of options with the same label", () => {
    expect(
      readAskUserQuestions({
        question: "Copy?",
        options: [{ label: "Yes", description: "first" }, " Yes ", "No"],
      })?.[0].options
    ).toEqual([{ label: "Yes", description: "first" }, { label: "No" }]);
  });

  it("rejects a call without any question text", () => {
    expect(readAskUserQuestions({ questions: [{ options: ["a"] }] })).toBe(
      undefined
    );
    expect(readAskUserQuestions({ question: "  " })).toBeUndefined();
    expect(readAskUserQuestions(undefined)).toBeUndefined();
  });

  it("reads a call part from args or from complete argsText only", () => {
    const text = JSON.stringify({ questions: ["Copy?"] });
    expect(readAskUserQuestionsFromCall({}, text)).toHaveLength(1);
    expect(readAskUserQuestionsFromCall(undefined, text)).toHaveLength(1);
    expect(
      readAskUserQuestionsFromCall({}, '{"questions": ["Co')
    ).toBeUndefined();
  });
});

describe("buildAskUserResult", () => {
  const questions = [
    { question: "Type?", options: [], multiSelect: false },
    { question: "Topic?", options: [], multiSelect: false },
  ];

  it("pairs every answer with its question", () => {
    const result = buildAskUserResult(questions, [[" Report ", ""], []]);
    expect(result).toEqual({
      answers: [
        { question: "Type?", answer: ["Report"] },
        { question: "Topic?", answer: [] },
      ],
    });
  });

  it("treats null or all-blank answers as skipped", () => {
    expect(buildAskUserResult(questions, null)).toMatchObject({
      skipped: true,
    });
    expect(buildAskUserResult(questions, [["  "], []])).toMatchObject({
      skipped: true,
    });
    expect(isAskUserSkipped(buildAskUserResult(questions, null))).toBe(true);
    expect(isAskUserSkipped(buildAskUserResult(questions, [["a"], []]))).toBe(
      false
    );
  });

  it("tells the model to wait, without banning the tool for the thread", () => {
    const result = buildAskUserResult(questions, null);
    const note = "note" in result ? result.note : "";
    expect(note).toMatch(/wait for the user's next message/);
    expect(note).not.toMatch(/ask them again/i);
  });
});

describe("askUserCallProblem", () => {
  const q = (options = 2) => ({
    question: "Q?",
    options: Array.from({ length: options }, (_, i) => ({ label: `o${i}` })),
    multiSelect: false,
  });

  it("accepts 1 to the maximum of questions with up to the maximum of options", () => {
    expect(askUserCallProblem([q(0)])).toBeUndefined();
    expect(
      askUserCallProblem(
        Array.from({ length: ASK_USER_MAX_QUESTIONS }, () =>
          q(ASK_USER_MAX_OPTIONS)
        )
      )
    ).toBeUndefined();
  });

  it("rejects no question, too many questions and too many options", () => {
    expect(askUserCallProblem(undefined)).toMatch(/no question/);
    expect(askUserCallProblem([])).toMatch(/no question/);
    expect(
      askUserCallProblem(
        Array.from({ length: ASK_USER_MAX_QUESTIONS + 1 }, () => q())
      )
    ).toMatch(/at most 4/);
    expect(askUserCallProblem([q(ASK_USER_MAX_OPTIONS + 1)])).toMatch(
      /"Q\?" has 5 options/
    );
  });

  it("wraps the problem into an error result", () => {
    expect(buildAskUserErrorResult("Too many.")).toEqual({
      error: "The questions were not shown to the user. Too many.",
    });
  });
});

describe("readAskUserResult", () => {
  it("reads each result shape, as an object or as JSON text", () => {
    const answers = { answers: [{ question: "Q?", answer: ["A", 1] }] };
    expect(readAskUserResult(answers)).toEqual({
      answers: [{ question: "Q?", answer: ["A"] }],
    });
    expect(readAskUserResult(JSON.stringify({ skipped: true }))).toEqual({
      skipped: true,
      note: "",
    });
    expect(readAskUserResult({ error: "x" })).toEqual({ error: "x" });
  });

  it("reads nothing from a missing or foreign result", () => {
    expect(readAskUserResult(undefined)).toBeUndefined();
    expect(readAskUserResult("not json")).toBeUndefined();
    expect(readAskUserResult({ cancelled: true })).toBeUndefined();
  });
});

describe("ASK_USER_TOOL_DEFINITION", () => {
  it("is recognised by name", () => {
    expect(isAskUserTool(ASK_USER_TOOL_DEFINITION.name)).toBe(true);
    expect(isAskUserTool("web_search")).toBe(false);
  });

  it("survives the intent augmentation every tool goes through", () => {
    const augmented = augmentToolWithIntent(ASK_USER_TOOL_DEFINITION);
    expect(augmented.inputSchema.required).toEqual([
      "aiChatIntent",
      "questions",
    ]);
    // The source definition is shared — never mutated.
    expect(ASK_USER_TOOL_DEFINITION.inputSchema.required).toEqual([
      "questions",
    ]);
  });
});
