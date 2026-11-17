import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { toStepUsage, withStepUsage } from "../usage";

describe("providers/usage/toStepUsage", () => {
  it("builds a step from two known counts", () => {
    expect(toStepUsage(10, 3)).toEqual({
      promptTokens: 10,
      completionTokens: 3,
    });
  });

  it("returns null when either count is missing", () => {
    expect(toStepUsage(undefined, 3)).toBeNull();
    expect(toStepUsage(10, null)).toBeNull();
    expect(toStepUsage(undefined, undefined)).toBeNull();
  });

  it("keeps a legitimate zero", () => {
    expect(toStepUsage(0, 0)).toEqual({ promptTokens: 0, completionTokens: 0 });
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
    const out = withStepUsage(base, { promptTokens: 1, completionTokens: 2 });
    expect(out).not.toBe(base);
    expect(out.metadata?.steps).toEqual([
      { usage: { promptTokens: 1, completionTokens: 2 } },
    ]);
    expect(out.content).toBe(base.content);
    expect(base.metadata).toBeUndefined();
  });

  it("keeps the other metadata and any steps already present", () => {
    const seeded = {
      ...base,
      metadata: {
        custom: { contextEntityId: "e" },
        steps: [{ usage: { promptTokens: 1, completionTokens: 1 } }],
      },
    } as ThreadMessageLike;
    const out = withStepUsage(seeded, { promptTokens: 5, completionTokens: 6 });
    expect(out.metadata).toEqual({
      custom: { contextEntityId: "e" },
      steps: [
        { usage: { promptTokens: 1, completionTokens: 1 } },
        { usage: { promptTokens: 5, completionTokens: 6 } },
      ],
    });
  });
});
