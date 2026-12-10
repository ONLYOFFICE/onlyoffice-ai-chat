import { describe, expect, it } from "vitest";
import { contextWindowOf } from "../context-window";
import { getContextWindow } from "../registry";

describe("contextWindowOf", () => {
  it("answers vendor ids and gateway-spelled ids alike", () => {
    expect(contextWindowOf("claude-opus-5-20260301")).toBe(200_000);
    expect(contextWindowOf("anthropic/claude-sonnet-4.5")).toBe(200_000);
    expect(contextWindowOf("gpt-4o-mini")).toBe(128_000);
    expect(contextWindowOf("openai/gpt-5.2")).toBe(272_000);
    expect(contextWindowOf("gpt-5-chat-latest")).toBe(128_000);
    expect(contextWindowOf("gpt-5.1-chat-latest")).toBe(128_000);
    expect(contextWindowOf("gemma2:9b")).toBe(8_192);
    expect(contextWindowOf("google/gemma-3-27b-it")).toBe(32_768);
    expect(contextWindowOf("meta-llama/llama-4-maverick")).toBe(128_000);
    expect(contextWindowOf("phi-4")).toBe(16_384);
    expect(contextWindowOf("gpt-4.1-nano")).toBe(1_000_000);
    expect(contextWindowOf("gemini-2.5-flash")).toBe(1_000_000);
    expect(contextWindowOf("deepseek-chat")).toBe(128_000);
    expect(contextWindowOf("mistral-large-latest")).toBe(128_000);
    expect(contextWindowOf("open-mixtral-8x7b")).toBe(32_768);
    expect(contextWindowOf("meta-llama/llama-3.3-70b-instruct")).toBe(128_000);
    expect(contextWindowOf("perplexity/sonar")).toBe(128_000);
    expect(contextWindowOf("sonar-pro")).toBe(200_000);
    expect(contextWindowOf("perplexity/sonar-pro")).toBe(200_000);
    expect(contextWindowOf("personal-sonarqube")).toBeUndefined();
    // Perplexity's larger windows are not the shared table's
    expect(contextWindowOf("deepseek-v4-pro")).toBe(128_000);
    expect(contextWindowOf("z-ai/glm-5.3")).toBe(128_000);
  });

  it("tells the small legacy windows apart from their successors", () => {
    expect(contextWindowOf("gpt-4")).toBe(8_192);
    expect(contextWindowOf("gpt-4-0613")).toBe(8_192);
    expect(contextWindowOf("gpt-4-turbo")).toBe(128_000);
    expect(contextWindowOf("gpt-3.5-turbo")).toBe(16_385);
    expect(contextWindowOf("llama3")).toBe(8_192);
    expect(contextWindowOf("llama-3.1-8b")).toBe(128_000);
  });

  it("answers undefined for an unknown id", () => {
    expect(contextWindowOf("my-local-model")).toBeUndefined();
  });
});

describe("getContextWindow", () => {
  it("uses the table for built-ins and for unknown provider types", () => {
    expect(getContextWindow("openai", "gpt-4o")).toBe(128_000);
    expect(getContextWindow("ollama", "qwen2.5:7b")).toBe(128_000);
    expect(getContextWindow("ollama", "tinyllama")).toBeUndefined();
  });
});
