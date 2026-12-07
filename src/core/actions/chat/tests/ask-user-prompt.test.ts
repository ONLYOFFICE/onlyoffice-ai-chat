import { describe, expect, it } from "vitest";
import { ASK_USER_TOOL_DEFINITION } from "../../../../shared/ask-user";
import {
  ASK_USER_PROMPT_SECTION,
  appendAskUserSection,
  withoutUnfitAskUserTool,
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

  it("leaves the prompt alone on a local-model profile", () => {
    const ollama = { providerType: "ollama", canUseTool: true } as never;
    const search = { name: "search", description: "", inputSchema: {} };
    expect(
      appendAskUserSection(
        "Base",
        withoutUnfitAskUserTool(ollama, [search, ASK_USER_TOOL_DEFINITION])
      )
    ).toBe("Base");
    expect(
      appendAskUserSection(
        "Base",
        withoutUnfitAskUserTool(ollama, [ASK_USER_TOOL_DEFINITION])
      )
    ).toBe("Base");
  });
});

describe("withoutUnfitAskUserTool", () => {
  const search = { name: "search", description: "", inputSchema: {} };
  const native = { providerType: "openai", canUseTool: true } as never;
  const textOnly = { providerType: "openai", canUseTool: false } as never;
  const anthropic = { providerType: "anthropic", canUseTool: true } as never;
  const ollama = { providerType: "ollama", canUseTool: true } as never;
  const lmStudio = { providerType: "lm-studio", canUseTool: true } as never;

  it("drops the tool when it alone would switch a model onto the text protocol", () => {
    expect(
      withoutUnfitAskUserTool(textOnly, [ASK_USER_TOOL_DEFINITION])
    ).toBeUndefined();
  });

  it("keeps it beside other tools, and on a model with native tool calling", () => {
    const both = [search, ASK_USER_TOOL_DEFINITION];
    expect(withoutUnfitAskUserTool(textOnly, both)).toBe(both);
    const alone = [ASK_USER_TOOL_DEFINITION];
    expect(withoutUnfitAskUserTool(native, alone)).toBe(alone);
    expect(withoutUnfitAskUserTool(native, both)).toBe(both);
    expect(withoutUnfitAskUserTool(anthropic, alone)).toBe(alone);
    expect(withoutUnfitAskUserTool(anthropic, both)).toBe(both);
    expect(withoutUnfitAskUserTool(textOnly, undefined)).toBeUndefined();
  });

  it("drops the built-in tool on Ollama and LM Studio, keeping the others", () => {
    const both = [search, ASK_USER_TOOL_DEFINITION];
    expect(withoutUnfitAskUserTool(ollama, both)).toEqual([search]);
    expect(withoutUnfitAskUserTool(lmStudio, both)).toEqual([search]);
  });

  it("leaves no tools on Ollama when the built-in one was the only tool", () => {
    expect(
      withoutUnfitAskUserTool(ollama, [ASK_USER_TOOL_DEFINITION])
    ).toBeUndefined();
  });

  it("keeps an MCP server tool of the same name on Ollama", () => {
    const serverTool = { ...ASK_USER_TOOL_DEFINITION, serverType: "custom" };
    const tools = [search, serverTool];
    expect(withoutUnfitAskUserTool(ollama, tools)).toBe(tools);
    const alone = [serverTool];
    expect(withoutUnfitAskUserTool(ollama, alone)).toBe(alone);
  });
});
