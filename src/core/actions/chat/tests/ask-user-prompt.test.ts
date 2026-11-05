import { describe, expect, it } from "vitest";
import {
  ASK_USER_PROMPT_SECTION,
  ASK_USER_TOOL_DEFINITION,
} from "../../../../shared/ask-user";
import { appendAskUserSection } from "../ask-user-prompt";

describe("appendAskUserSection", () => {
  it("adds the rule when the round offers the tool", () => {
    expect(
      appendAskUserSection("Base", [
        { name: "search", description: "", inputSchema: {} },
        ASK_USER_TOOL_DEFINITION,
      ])
    ).toBe(`Base\n\n${ASK_USER_PROMPT_SECTION}`);
  });

  it("leaves the prompt alone without the tool", () => {
    expect(appendAskUserSection("Base", undefined)).toBe("Base");
    expect(
      appendAskUserSection("Base", [
        { name: "search", description: "", inputSchema: {} },
      ])
    ).toBe("Base");
  });
});
