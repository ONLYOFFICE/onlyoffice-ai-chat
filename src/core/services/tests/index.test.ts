import { describe, expect, it } from "vitest";
import * as services from "../index";

describe("services/index re-exports", () => {
  it("exposes every engine class", () => {
    const expected = [
      "AIEngine",
      "ProfilesEngine",
      "AssignmentsEngine",
      "ThreadsEngine",
      "ToolsEngine",
      "PromptsEngine",
      "WebSearchEngine",
      "PreferencesEngine",
    ];
    for (const name of expected) {
      expect(typeof (services as Record<string, unknown>)[name]).toBe(
        "function"
      );
    }
    expect(services.DEFAULT_PREFERENCES).toBeDefined();
  });

  it("exposes the ask_user_question helpers for a headless host", () => {
    expect(services.ASK_USER_TOOL).toBe("ask_user_question");
    expect(services.ASK_USER_TOOL_DEFINITION.name).toBe("ask_user_question");
    expect(services.isAskUserTool("ask_user_question")).toBe(true);
    expect(typeof services.buildAskUserResult).toBe("function");
    expect(typeof services.readAskUserQuestionsFromCall).toBe("function");
  });
});
