import { describe, expect, it } from "vitest";
import { ASK_USER_TOOL_DEFINITION } from "../../../../shared/ask-user";
import {
  ASK_USER_PROMPT_SECTION,
  appendAskUserSection,
  withoutLoneAskUserTool,
} from "../ask-user-prompt";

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

describe("withoutLoneAskUserTool", () => {
  const search = { name: "search", description: "", inputSchema: {} };
  const native = { canUseTool: true } as never;
  const textOnly = { canUseTool: false } as never;

  it("drops the tool when it alone would switch a model onto the text protocol", () => {
    expect(
      withoutLoneAskUserTool(textOnly, [ASK_USER_TOOL_DEFINITION])
    ).toBeUndefined();
  });

  it("keeps it beside other tools, and on a model with native tool calling", () => {
    const both = [search, ASK_USER_TOOL_DEFINITION];
    expect(withoutLoneAskUserTool(textOnly, both)).toBe(both);
    const alone = [ASK_USER_TOOL_DEFINITION];
    expect(withoutLoneAskUserTool(native, alone)).toBe(alone);
    expect(withoutLoneAskUserTool(textOnly, undefined)).toBeUndefined();
  });
});
