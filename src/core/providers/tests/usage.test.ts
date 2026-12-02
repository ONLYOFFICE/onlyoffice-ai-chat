import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { readStepUsage, toStepUsage, withStepUsage } from "../usage";

describe("providers/usage/toStepUsage", () => {
  it("builds a step from two known counts", () => {
    expect(toStepUsage(10, 3)).toEqual({
      inputTokens: 10,
      outputTokens: 3,
    });
  });

  it("returns null when either count is missing", () => {
    expect(toStepUsage(undefined, 3)).toBeNull();
    expect(toStepUsage(10, null)).toBeNull();
    expect(toStepUsage(undefined, undefined)).toBeNull();
  });

  it("keeps a legitimate zero", () => {
    expect(toStepUsage(0, 0)).toEqual({ inputTokens: 0, outputTokens: 0 });
  });
});

describe("providers/usage/withStepUsage", () => {
  const base: ThreadMessageLike = {
    role: "assistant",
    content: [{ type: "text", text: "hi" }],
  };

  it("returns the same reference when there is nothing to record", () => {
    expect(withStepUsage(base, null)).toBe(base);
  });

  it("appends a step and leaves the input untouched", () => {
    const out = withStepUsage(base, { inputTokens: 1, outputTokens: 2 });
    expect(out).not.toBe(base);
    expect(out.metadata?.steps).toEqual([
      { usage: { inputTokens: 1, outputTokens: 2 } },
    ]);
    expect(out.content).toBe(base.content);
    expect(base.metadata).toBeUndefined();
  });

  it("keeps the other metadata and any steps already present", () => {
    const seeded = {
      ...base,
      metadata: {
        custom: { contextEntityId: "e" },
        steps: [{ usage: { inputTokens: 1, outputTokens: 1 } }],
      },
    } as ThreadMessageLike;
    const out = withStepUsage(seeded, { inputTokens: 5, outputTokens: 6 });
    expect(out.metadata).toEqual({
      custom: { contextEntityId: "e" },
      steps: [
        { usage: { inputTokens: 1, outputTokens: 1 } },
        { usage: { inputTokens: 5, outputTokens: 6 } },
      ],
    });
  });
});

describe("providers/usage/readStepUsage", () => {
  it("reads the current spelling", () => {
    expect(readStepUsage({ inputTokens: 7, outputTokens: 2 })).toEqual({
      inputTokens: 7,
      outputTokens: 2,
    });
  });

  it("reads a reply stored before assistant-ui 0.15", () => {
    expect(readStepUsage({ promptTokens: 7, completionTokens: 2 })).toEqual({
      inputTokens: 7,
      outputTokens: 2,
    });
  });

  it("returns undefined unless both counts are numbers", () => {
    expect(readStepUsage(undefined)).toBeUndefined();
    expect(readStepUsage({ inputTokens: 7 })).toBeUndefined();
    expect(
      readStepUsage({ promptTokens: "7", completionTokens: 2 })
    ).toBeUndefined();
  });
});
