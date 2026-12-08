import { describe, expect, it } from "vitest";
import { NO_REASONING_SUPPORT } from "../../../../shared/reasoning-level";
import {
  getPerplexityReasoningSupport,
  perplexityEffortName,
} from "../reasoning";

describe("getPerplexityReasoningSupport", () => {
  it("gives a Perplexity-hosted model every depth without an off switch", () => {
    expect(getPerplexityReasoningSupport("perplexity/kimi-k3")).toEqual({
      thinks: true,
      canDisable: false,
      depths: ["low", "medium", "high", "max"],
    });
  });

  it("reads a routed id through its vendor's depths", () => {
    // OpenAI `*-pro` never goes below medium
    expect(getPerplexityReasoningSupport("openai/gpt-5-pro").depths).toEqual([
      "medium",
      "high",
    ]);
    // grok-4-1-fast thinks but takes no effort parameter
    expect(getPerplexityReasoningSupport("xai/grok-4-1-fast")).toEqual({
      thinks: true,
      canDisable: false,
      depths: [],
    });
    expect(getPerplexityReasoningSupport("openai/gpt-4.1")).toEqual(
      NO_REASONING_SUPPORT
    );
  });

  it("knows Claude 3.7 Sonnet, the older id shape, as a thinking model", () => {
    expect(
      getPerplexityReasoningSupport("anthropic/claude-3-7-sonnet").thinks
    ).toBe(true);
    expect(
      getPerplexityReasoningSupport("anthropic/claude-3-5-sonnet")
    ).toEqual(NO_REASONING_SUPPORT);
  });

  it("does not take an Object.prototype member for a vendor table", () => {
    for (const id of ["constructor/x", "__proto__/x", "toString/x"]) {
      expect(getPerplexityReasoningSupport(id)).toEqual(NO_REASONING_SUPPORT);
    }
  });

  it("takes an id its vendor's table does not know as not reasoning", () => {
    // OpenAI's and Anthropic's catch-alls would offer off, which here is a depth
    for (const id of ["openai/some-new-model", "anthropic/claude-next"]) {
      expect(getPerplexityReasoningSupport(id)).toEqual(NO_REASONING_SUPPORT);
    }
    for (const id of ["openai/o4-mini", "openai/gpt-oss-120b", "openai/codex-mini"]) {
      expect(getPerplexityReasoningSupport(id).thinks).toBe(true);
    }
  });

  it("never offers off, which the scale cannot express", () => {
    for (const id of [
      "openai/gpt-6-sol",
      "anthropic/claude-sonnet-5-5",
      "google/gemini-3.8-flash",
      "xai/grok-4.7",
    ]) {
      expect(getPerplexityReasoningSupport(id).canDisable).toBe(false);
    }
  });

  it("takes Sonar and every hosted id it does not know as not reasoning", () => {
    for (const id of [
      "perplexity/sonar",
      "Perplexity/Sonar",
      "sonar-pro",
      "moonshotai/kimi-k2-instruct",
      "perplexity/some-new-model",
    ]) {
      expect(getPerplexityReasoningSupport(id)).toEqual(NO_REASONING_SUPPORT);
    }
    for (const id of [
      "perplexity/glm-5.3",
      "perplexity/deepseek-v4-pro-0813",
      "perplexity/nemotron-3.5-super-120b-a12b",
      // the maker's prefix instead of `perplexity/`
      "moonshotai/kimi-k3",
      "z-ai/glm-5.3",
      "deepseek/deepseek-v4-pro",
    ]) {
      expect(getPerplexityReasoningSupport(id).thinks).toBe(true);
    }
  });
});

describe("perplexityEffortName", () => {
  it("names the lower depths as they are", () => {
    expect(perplexityEffortName("openai/gpt-5.2", "high")).toBe("high");
  });

  it("names max as the vendor's own top level", () => {
    expect(perplexityEffortName("openai/gpt-6-sol", "max")).toBe("max");
    expect(perplexityEffortName("openai/gpt-5.5", "max")).toBe("max");
    expect(perplexityEffortName("openai/gpt-5.4", "max")).toBe("xhigh");
    expect(perplexityEffortName("xai/grok-4.7", "max")).toBe("xhigh");
    expect(perplexityEffortName("anthropic/claude-opus-5-5", "max")).toBe(
      "max"
    );
    expect(perplexityEffortName("perplexity/kimi-k3", "max")).toBe("max");
  });
});
