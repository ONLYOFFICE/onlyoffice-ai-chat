import { describe, expect, it } from "vitest";
import { supportsToolSearch } from "../tool-search";

describe("providers/tool-search/supportsToolSearch", () => {
  it.each([
    ["claude-opus-5-5", true],
    ["claude-fable-5-2", true],
    ["claude-haiku-4-5-20251001", false],
    ["claude-haiku-5-5", false],
    ["claude-sonnet-4-5-20250929", true],
    ["claude-opus-4-1-20250805", false],
    ["claude-sonnet-4-20250514", false],
    ["claude-3-5-sonnet-20241022", false],
    ["my-gateway-alias", false],
  ])("anthropic %s → %s", (modelId, expected) => {
    expect(supportsToolSearch({ providerType: "anthropic", modelId })).toBe(
      expected
    );
  });

  it.each([
    ["gpt-5.4", true],
    ["gpt-5.5-pro", true],
    ["gpt-6.2-astra", true],
    ["gpt-5.2", false],
    ["gpt-5", false],
    ["gpt-4o", false],
  ])("openai over Responses %s → %s", (modelId, expected) => {
    expect(
      supportsToolSearch({
        providerType: "openai",
        modelId,
        useResponsesApi: true,
      })
    ).toBe(expected);
  });

  it("needs the Responses API on OpenAI", () => {
    expect(
      supportsToolSearch({ providerType: "openai", modelId: "gpt-5.4" })
    ).toBe(false);
  });

  it("is off for an OpenAI-compatible provider, whatever it serves", () => {
    expect(
      supportsToolSearch({
        providerType: "openrouter",
        modelId: "openai/gpt-5.4",
        useResponsesApi: true,
      })
    ).toBe(false);
  });

  it("is off for a profile that cannot call tools", () => {
    expect(
      supportsToolSearch({
        providerType: "anthropic",
        modelId: "claude-opus-5-5",
        canUseTool: false,
      })
    ).toBe(false);
  });
});
