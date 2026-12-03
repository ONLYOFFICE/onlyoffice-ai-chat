import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import logger from "../../../shared/logger";
import {
  formatStepCost,
  formatStepDuration,
  formatStepRecord,
  getUsageDebug,
  logStepStats,
  readStepRecords,
  readStepStats,
  setUsageDebug,
  statsFromAnthropic,
  statsFromChatCompletions,
  statsFromGemini,
  statsFromMistral,
  statsFromResponses,
  summarizeStepRecords,
  withStepTiming,
  withStepUsage,
} from "../usage";

afterEach(() => {
  setUsageDebug(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base: ThreadMessageLike = {
  role: "assistant",
  content: [{ type: "text", text: "hi" }],
};

describe("providers/usage/setUsageDebug", () => {
  it("is off until a host turns it on", () => {
    expect(getUsageDebug()).toBe(false);
    setUsageDebug(true);
    expect(getUsageDebug()).toBe(true);
  });

  it("is on in the desktop editor's debug build whatever the switch says", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Chrome/109.0.0.0 AscDesktopEditor/2.5.565.0 DebugMode Safari",
    });
    expect(getUsageDebug()).toBe(true);
  });
});

describe("providers/usage/statsFromChatCompletions", () => {
  it("reads the nested OpenAI shape", () => {
    expect(
      statsFromChatCompletions(
        {
          prompt_tokens: 100,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 10 },
          completion_tokens_details: { reasoning_tokens: 12 },
        },
        "gpt-x"
      )
    ).toEqual({
      cacheReadTokens: 80,
      cacheWriteTokens: 10,
      reasoningTokens: 12,
      model: "gpt-x",
    });
  });

  it("reads a cached count Together puts flat on usage", () => {
    expect(
      statsFromChatCompletions({ prompt_tokens: 3417, cached_tokens: 3327 })
    ).toEqual({ cacheReadTokens: 3327 });
  });

  it("reads DeepSeek's cache hit count", () => {
    expect(
      statsFromChatCompletions({
        prompt_tokens: 7,
        prompt_cache_hit_tokens: 5,
        prompt_cache_miss_tokens: 2,
      })
    ).toEqual({ cacheReadTokens: 5 });
  });

  it("takes OpenRouter's cost as credits", () => {
    expect(
      statsFromChatCompletions({
        prompt_tokens: 194,
        completion_tokens: 2,
        cost: 0.95,
        cost_details: { upstream_inference_cost: 19 },
      })
    ).toEqual({ cost: 0.95, costUnit: "credits" });
  });

  it("turns xAI's ticks into dollars", () => {
    expect(
      statsFromChatCompletions({ cost_in_usd_ticks: 123_000_000 })
    ).toEqual({ cost: 0.0123, costUnit: "usd" });
  });

  it("returns null for a usage with the two counts only, and for none", () => {
    expect(
      statsFromChatCompletions({ prompt_tokens: 1, completion_tokens: 2 })
    ).toBeNull();
    expect(statsFromChatCompletions(null)).toBeNull();
    expect(statsFromChatCompletions(undefined)).toBeNull();
  });

  it("ignores a detail that is not a number", () => {
    expect(
      statsFromChatCompletions({
        prompt_tokens_details: { cached_tokens: null },
        completion_tokens_details: null,
        cost: "0.1",
      })
    ).toBeNull();
  });

  it("keeps the raw usage object only while the debug mode is on", () => {
    const usage = { prompt_tokens: 1, completion_tokens: 2 };
    expect(statsFromChatCompletions(usage)).toBeNull();
    setUsageDebug(true);
    expect(statsFromChatCompletions(usage)).toEqual({ raw: usage });
  });
});

describe("providers/usage/statsFromResponses", () => {
  it("reads the Responses API details", () => {
    expect(
      statsFromResponses(
        {
          input_tokens: 50,
          output_tokens: 9,
          input_tokens_details: { cached_tokens: 40, cache_write_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 4 },
        },
        "gpt-y"
      )
    ).toEqual({
      cacheReadTokens: 40,
      cacheWriteTokens: 0,
      reasoningTokens: 4,
      model: "gpt-y",
    });
  });

  it("turns xAI's nano dollars into dollars", () => {
    expect(statsFromResponses({ cost_in_nano_usd: 2_500_000 })).toEqual({
      cost: 0.0025,
      costUnit: "usd",
    });
  });
});

describe("providers/usage/statsFromAnthropic", () => {
  it("reads the cache counters and the thinking count", () => {
    expect(
      statsFromAnthropic(
        {
          input_tokens: 5,
          cache_creation_input_tokens: 1000,
          cache_read_input_tokens: 150000,
          output_tokens: 7,
          output_tokens_details: { thinking_tokens: 3 },
        },
        "claude-x"
      )
    ).toEqual({
      cacheReadTokens: 150000,
      cacheWriteTokens: 1000,
      reasoningTokens: 3,
      model: "claude-x",
    });
  });

  it("returns null when the stream sent no usage frame", () => {
    expect(statsFromAnthropic(null)).toBeNull();
  });
});

describe("providers/usage/statsFromGemini", () => {
  it("reads the cached and the thinking counts", () => {
    expect(
      statsFromGemini(
        {
          promptTokenCount: 10,
          candidatesTokenCount: 4,
          cachedContentTokenCount: 8,
          thoughtsTokenCount: 6,
        },
        "gemini-x"
      )
    ).toEqual({ cacheReadTokens: 8, reasoningTokens: 6, model: "gemini-x" });
  });
});

describe("providers/usage/statsFromMistral", () => {
  it("reads the cached count under the wire name the SDK passes through", () => {
    expect(
      statsFromMistral({
        promptTokens: 1029,
        completionTokens: 30,
        prompt_tokens_details: { cached_tokens: 1024 },
      })
    ).toEqual({ cacheReadTokens: 1024 });
  });

  it("reads it under a camel-cased name too", () => {
    expect(
      statsFromMistral({ promptTokensDetails: { cachedTokens: 64 } }, "m")
    ).toEqual({ cacheReadTokens: 64, model: "m" });
  });
});

describe("providers/usage/withStepUsage with stats", () => {
  it("stores the stats next to the usage", () => {
    const out = withStepUsage(
      base,
      { inputTokens: 1, outputTokens: 2 },
      { cacheReadTokens: 1 }
    );
    expect(out.metadata?.steps).toEqual([
      {
        usage: { inputTokens: 1, outputTokens: 2 },
        stats: { cacheReadTokens: 1 },
      },
    ]);
  });

  it("adds no stats key for null or empty stats", () => {
    const usage = { inputTokens: 1, outputTokens: 2 };
    expect(withStepUsage(base, usage, null).metadata?.steps).toEqual([
      { usage },
    ]);
    expect(withStepUsage(base, usage, {}).metadata?.steps).toEqual([{ usage }]);
  });

  it("drops the stats of a round that reported no usage", () => {
    expect(withStepUsage(base, null, { cacheReadTokens: 1 })).toBe(base);
  });
});

describe("providers/usage/readStepStats", () => {
  it("keeps the known fields and drops the rest", () => {
    expect(
      readStepStats({
        cacheReadTokens: 5,
        cost: 0.1,
        costUnit: "credits",
        model: "m",
        durationMs: "soon",
        costly: true,
      })
    ).toEqual({
      cacheReadTokens: 5,
      cost: 0.1,
      costUnit: "credits",
      model: "m",
    });
  });

  it("returns undefined for a step saved before the stats existed", () => {
    expect(readStepStats(undefined)).toBeUndefined();
    expect(readStepStats({})).toBeUndefined();
    expect(readStepStats("x")).toBeUndefined();
  });
});

describe("providers/usage/withStepTiming", () => {
  const timing = { durationMs: 4200, firstTokenMs: 800 };

  it("stamps the last step and keeps what it already carries", () => {
    const message = withStepUsage(
      base,
      { inputTokens: 1, outputTokens: 2 },
      { cacheReadTokens: 1 }
    );
    expect(withStepTiming(message, timing).metadata?.steps).toEqual([
      {
        usage: { inputTokens: 1, outputTokens: 2 },
        stats: { cacheReadTokens: 1, durationMs: 4200, firstTokenMs: 800 },
      },
    ]);
  });

  it("leaves out the first-token time of a round that streamed nothing", () => {
    const message = withStepUsage(base, { inputTokens: 1, outputTokens: 2 });
    expect(withStepTiming(message, { durationMs: 10 }).metadata?.steps).toEqual(
      [
        {
          usage: { inputTokens: 1, outputTokens: 2 },
          stats: { durationMs: 10 },
        },
      ]
    );
  });

  it("makes no step for a round that reported no usage", () => {
    expect(withStepTiming(base, timing)).toBe(base);
  });

  it("leaves a step that an earlier round already timed", () => {
    const message = withStepTiming(
      withStepUsage(base, { inputTokens: 1, outputTokens: 2 }),
      { durationMs: 1 }
    );
    expect(withStepTiming(message, timing)).toBe(message);
  });
});

describe("providers/usage/readStepRecords and summarizeStepRecords", () => {
  const message = {
    ...base,
    metadata: {
      steps: [
        {
          usage: { inputTokens: 100, outputTokens: 10 },
          stats: {
            cacheReadTokens: 0,
            cost: 0.01,
            costUnit: "usd",
            durationMs: 1000,
            firstTokenMs: 300,
            model: "a",
          },
        },
        { messageId: "no-usage" },
        {
          // A reply saved before assistant-ui 0.15, with no stats.
          usage: { promptTokens: 200, completionTokens: 20 },
        },
        {
          usage: { inputTokens: 300, outputTokens: 30 },
          stats: {
            cacheReadTokens: 250,
            reasoningTokens: 7,
            cost: 0.02,
            costUnit: "usd",
            durationMs: 2000,
            firstTokenMs: 900,
            model: "b",
          },
        },
      ],
    },
  } as unknown as ThreadMessageLike;

  it("reads the rounds that carry usage", () => {
    const rounds = readStepRecords(message);
    expect(rounds).toHaveLength(3);
    expect(rounds[1]).toEqual({
      usage: { inputTokens: 200, outputTokens: 20 },
    });
  });

  it("returns no rounds for a message without steps", () => {
    expect(readStepRecords(base)).toEqual([]);
    expect(summarizeStepRecords([])).toBeUndefined();
  });

  it("takes the prompt from the last round and adds the rest up", () => {
    expect(summarizeStepRecords(readStepRecords(message))).toEqual({
      usage: { inputTokens: 300, outputTokens: 60 },
      stats: {
        cacheReadTokens: 250,
        reasoningTokens: 7,
        cost: 0.03,
        costUnit: "usd",
        durationMs: 3000,
        firstTokenMs: 300,
        model: "b",
      },
    });
  });

  it("adds no stats to the total when no round had any", () => {
    expect(
      summarizeStepRecords([{ usage: { inputTokens: 1, outputTokens: 2 } }])
    ).toEqual({ usage: { inputTokens: 1, outputTokens: 2 } });
  });
});

describe("providers/usage/formatting", () => {
  it("formats a cost with its unit", () => {
    expect(formatStepCost(0.0123)).toBe("$0.012300");
    expect(formatStepCost(12.5)).toBe("$12.50");
    expect(formatStepCost(0)).toBe("$0.00");
    expect(formatStepCost(0.95, "credits")).toBe("0.950000 credits");
  });

  it("formats a duration", () => {
    expect(formatStepDuration(840)).toBe("840 ms");
    expect(formatStepDuration(4200)).toBe("4.2 s");
  });

  it("describes a full record on one line", () => {
    expect(
      formatStepRecord({
        usage: { inputTokens: 12480, outputTokens: 843 },
        stats: {
          cacheReadTokens: 11200,
          cacheWriteTokens: 0,
          reasoningTokens: 512,
          cost: 0.0123,
          costUnit: "usd",
          durationMs: 4200,
          firstTokenMs: 800,
          model: "m",
        },
      })
    ).toBe(
      "in 12480 (cache read 11200, write 0) · out 843 (reasoning 512) · $0.012300 · 4.2 s (first token 800 ms) · m"
    );
  });

  it("describes a record with the two counts only", () => {
    expect(
      formatStepRecord({ usage: { inputTokens: 1, outputTokens: 2 } })
    ).toBe("in 1 · out 2");
  });
});

describe("providers/usage/logStepStats", () => {
  it("logs the newest round, with the raw usage when it was kept", () => {
    const debug = vi.spyOn(logger, "debug").mockImplementation(() => {});
    const raw = { prompt_tokens: 3 };
    const message = withStepUsage(
      withStepUsage(base, { inputTokens: 1, outputTokens: 2 }),
      { inputTokens: 3, outputTokens: 4 },
      { raw }
    );
    logStepStats(message);
    expect(debug).toHaveBeenCalledWith("[usage] in 3 · out 4", raw);

    logStepStats(withStepUsage(base, { inputTokens: 1, outputTokens: 2 }));
    expect(debug).toHaveBeenLastCalledWith("[usage] in 1 · out 2");
  });

  it("logs nothing for a message without usage", () => {
    const debug = vi.spyOn(logger, "debug").mockImplementation(() => {});
    logStepStats(base);
    expect(debug).not.toHaveBeenCalled();
  });
});
