import { describe, expect, it } from "vitest";
import { getContextWindow } from "../../registry";
import { getPerplexityContextWindow } from "../context-window";

describe("getPerplexityContextWindow", () => {
  it("sizes a hosted model by family, whatever its prefix", () => {
    for (const id of [
      "perplexity/kimi-k3",
      "moonshotai/kimi-k3",
      "perplexity/deepseek-v4-pro-0813",
      "deepseek/deepseek-v4-pro",
      "perplexity/nemotron-3.5-super-120b-a12b",
      "nvidia/nemotron-3.5-super-120b-a12b",
    ]) {
      expect(getPerplexityContextWindow(id)).toBe(1_048_576);
    }
    expect(getPerplexityContextWindow("perplexity/glm-5.3")).toBe(1_000_000);
    expect(getPerplexityContextWindow("z-ai/glm-5.3-flash")).toBe(1_000_000);
  });

  it("falls back to the shared table for routed and Sonar ids", () => {
    expect(getPerplexityContextWindow("perplexity/sonar")).toBe(128_000);
    expect(getPerplexityContextWindow("anthropic/claude-sonnet-5-5")).toBe(
      200_000
    );
    expect(getPerplexityContextWindow("unknown/model")).toBeUndefined();
  });
});

describe("getContextWindow for Perplexity profiles", () => {
  it("answers Perplexity's sizes for Perplexity only", () => {
    expect(getContextWindow("perplexity", "moonshotai/kimi-k3")).toBe(
      1_048_576
    );
    expect(getContextWindow("perplexity", "deepseek/deepseek-v4-pro")).toBe(
      1_048_576
    );
    // the same family elsewhere keeps the shared table's size
    expect(getContextWindow("openrouter", "deepseek/deepseek-v4-pro")).toBe(
      128_000
    );
  });
});
