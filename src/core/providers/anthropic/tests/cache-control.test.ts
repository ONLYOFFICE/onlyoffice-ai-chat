import type {
  MessageParam,
  ToolUnion,
} from "@anthropic-ai/sdk/resources/index.mjs";
import { describe, expect, it } from "vitest";
import {
  withMessagesCacheControl,
  withSystemCacheControl,
  withToolsCacheControl,
} from "../cache-control";

const EPHEMERAL = { type: "ephemeral" };

describe("withSystemCacheControl", () => {
  it("wraps the prompt in one marked text block", () => {
    expect(withSystemCacheControl("rules")).toEqual([
      { type: "text", text: "rules", cache_control: EPHEMERAL },
    ]);
  });

  it("passes an empty prompt through unchanged", () => {
    expect(withSystemCacheControl("")).toBe("");
  });
});

describe("withToolsCacheControl", () => {
  const tool = (name: string): ToolUnion => ({
    name,
    input_schema: { type: "object" },
  });

  it("marks the last tool only", () => {
    const out = withToolsCacheControl([tool("a"), tool("b")]);
    expect(out[0]).toEqual(tool("a"));
    expect(out[1]).toEqual({ ...tool("b"), cache_control: EPHEMERAL });
  });

  it("leaves an empty list alone", () => {
    expect(withToolsCacheControl([])).toEqual([]);
  });

  it("does not mutate the input", () => {
    const input = [tool("a")];
    withToolsCacheControl(input);
    expect(input[0]).not.toHaveProperty("cache_control");
  });
});

describe("withMessagesCacheControl", () => {
  it("marks the last message and normalises its string content", () => {
    const out = withMessagesCacheControl([
      { role: "user", content: "one" },
      { role: "assistant", content: "two" },
      { role: "user", content: "three" },
    ]);
    expect(out[0]).toEqual({ role: "user", content: "one" });
    expect(out[1]).toEqual({ role: "assistant", content: "two" });
    expect(out[2]).toEqual({
      role: "user",
      content: [{ type: "text", text: "three", cache_control: EPHEMERAL }],
    });
  });

  it("marks the last tool_result block of a tool round", () => {
    const out = withMessagesCacheControl([
      { role: "user", content: "run it" },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "t", input: {} }],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "t1", content: "ok" },
          { type: "tool_result", tool_use_id: "t2", content: "ok" },
        ],
      },
    ]);
    const last = out[2] as { content: { cache_control?: unknown }[] };
    expect(last.content[0]).not.toHaveProperty("cache_control");
    expect(last.content[1]).toEqual({
      type: "tool_result",
      tool_use_id: "t2",
      content: "ok",
      cache_control: EPHEMERAL,
    });
  });

  it("skips blocks that cannot carry the marker", () => {
    const out = withMessagesCacheControl([
      {
        role: "assistant",
        content: [
          { type: "text", text: "visible" },
          { type: "thinking", thinking: "…", signature: "sig" },
        ],
      },
    ]);
    const content = (out[0] as { content: { cache_control?: unknown }[] })
      .content;
    expect(content[0]).toHaveProperty("cache_control", EPHEMERAL);
    expect(content[1]).not.toHaveProperty("cache_control");
  });

  it("skips an empty text block, which the API refuses to cache", () => {
    const out = withMessagesCacheControl([
      {
        role: "user",
        content: [
          { type: "text", text: "real" },
          { type: "text", text: "" },
        ],
      },
    ]);
    const content = (out[0] as { content: { cache_control?: unknown }[] })
      .content;
    expect(content[0]).toHaveProperty("cache_control", EPHEMERAL);
    expect(content[1]).not.toHaveProperty("cache_control");
  });

  it("returns a message with nothing cacheable as is", () => {
    const message: MessageParam = { role: "user", content: "" };
    expect(withMessagesCacheControl([message])[0]).toBe(message);
    expect(withMessagesCacheControl([])).toEqual([]);
  });

  it("does not mutate the input", () => {
    const input: MessageParam[] = [{ role: "user", content: "q" }];
    withMessagesCacheControl(input);
    expect(input[0].content).toBe("q");
  });
});
