import { describe, expect, it } from "vitest";
import { openAISupportsProgrammaticTools } from "../openai/programmatic-tools";
import { supportsProgrammaticTools } from "../programmatic-tools";

describe("providers/programmatic-tools", () => {
  it("draws the OpenAI line at gpt-5.6", () => {
    expect(openAISupportsProgrammaticTools("gpt-5.6-sol")).toBe(true);
    expect(openAISupportsProgrammaticTools("gpt-5.10")).toBe(true);
    expect(openAISupportsProgrammaticTools("gpt-6.2-astra")).toBe(true);
    expect(openAISupportsProgrammaticTools("gpt-6")).toBe(true);
    expect(openAISupportsProgrammaticTools("gpt-5.5")).toBe(false);
    expect(openAISupportsProgrammaticTools("gpt-5")).toBe(false);
    expect(openAISupportsProgrammaticTools("gpt-4o")).toBe(false);
  });

  it("needs OpenAI itself on the Responses API", () => {
    const openai = {
      providerType: "openai",
      modelId: "gpt-5.6-sol",
      useResponsesApi: true,
    };
    expect(supportsProgrammaticTools(openai)).toBe(true);
    expect(
      supportsProgrammaticTools({ ...openai, useResponsesApi: false })
    ).toBe(false);
    expect(supportsProgrammaticTools({ ...openai, canUseTool: false })).toBe(
      false
    );
    // a gateway that inherits the OpenAI request builder
    expect(
      supportsProgrammaticTools({ ...openai, providerType: "openrouter" })
    ).toBe(false);
    expect(
      supportsProgrammaticTools({ ...openai, providerType: "mistral" })
    ).toBe(false);
  });

  it("follows the Claude model table", () => {
    const claude = (modelId: string) =>
      supportsProgrammaticTools({ providerType: "anthropic", modelId });
    for (const id of [
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-haiku-5-5",
      "claude-sonnet-4-6",
      "claude-opus-4-5-20251101",
    ]) {
      expect(claude(id)).toBe(true);
    }
    for (const id of [
      "claude-haiku-4-5",
      "claude-sonnet-4-5-20250929",
      "claude-opus-4-1",
      "my-gateway-alias",
    ]) {
      expect(claude(id)).toBe(false);
    }
    expect(
      supportsProgrammaticTools({
        providerType: "anthropic",
        modelId: "claude-opus-5-5",
        canUseTool: false,
      })
    ).toBe(false);
  });
});
