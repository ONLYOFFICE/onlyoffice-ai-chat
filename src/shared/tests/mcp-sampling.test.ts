import { describe, expect, it } from "vitest";
import { buildSamplingResult, readSamplingRequest } from "../mcp-sampling";

describe("readSamplingRequest", () => {
  it("reads the system prompt, text, token cap and action type", () => {
    expect(
      readSamplingRequest({
        systemPrompt: "Translate",
        messages: [{ role: "user", content: { type: "text", text: "Hi" } }],
        maxTokens: 100,
        metadata: { actionType: "Translation" },
      })
    ).toEqual({
      systemPrompt: "Translate",
      text: "Hi",
      maxTokens: 100,
      actionType: "Translation",
    });
  });

  it("joins messages with a newline and skips parts without text", () => {
    expect(
      readSamplingRequest({
        messages: [
          { role: "user", content: { type: "text", text: "a" } },
          { role: "user", content: { type: "image", data: "x" } },
          {
            role: "assistant",
            content: [
              { type: "text", text: "b" },
              { type: "text", text: "c" },
            ],
          },
        ],
      })
    ).toEqual({ systemPrompt: "", text: "a\nb\nc" });
  });

  it("returns null when there is no message text", () => {
    expect(readSamplingRequest(undefined)).toBeNull();
    expect(readSamplingRequest({})).toBeNull();
    expect(readSamplingRequest({ messages: [] })).toBeNull();
    expect(
      readSamplingRequest({ messages: [null, { content: null }] })
    ).toBeNull();
  });

  it("drops a token cap or action type of the wrong shape", () => {
    expect(
      readSamplingRequest({
        messages: [{ content: { type: "text", text: "a" } }],
        maxTokens: "many",
        metadata: { actionType: 5 },
      })
    ).toEqual({ systemPrompt: "", text: "a" });
  });
});

describe("buildSamplingResult", () => {
  it("builds a CreateMessageResult with one text part", () => {
    expect(buildSamplingResult({ text: "ok", model: "m" })).toEqual({
      role: "assistant",
      content: { type: "text", text: "ok" },
      model: "m",
      stopReason: "endTurn",
    });
    expect(buildSamplingResult({ text: "ok" }).model).toBe("");
  });
});
