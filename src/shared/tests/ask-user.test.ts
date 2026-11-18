import { describe, expect, it } from "vitest";
import {
  ASK_USER_MAX_QUESTIONS,
  ASK_USER_TOOL_DEFINITION,
  buildAskUserResult,
  isAskUserTool,
  readAskUserQuestions,
  readAskUserQuestionsFromCall,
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

  it(`keeps at most ${ASK_USER_MAX_QUESTIONS} questions`, () => {
    const questions = Array.from({ length: 6 }, (_, i) => `Q${i}?`);
    expect(readAskUserQuestions({ questions })).toHaveLength(
      ASK_USER_MAX_QUESTIONS
    );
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
