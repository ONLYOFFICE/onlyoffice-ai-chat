import { describe, expect, it } from "vitest";
import type { TMCPItem } from "../mcp-item";
import {
  augmentToolWithIntent,
  readPartialToolIntent,
  TOOL_INTENT_FIELD,
} from "../tool-intent";

describe("augmentToolWithIntent", () => {
  it("lists the intent first so models emit it before the real arguments", () => {
    const tool = {
      name: "save",
      inputSchema: {
        type: "object",
        properties: { body: { type: "string" } },
        required: ["body"],
      },
    } as unknown as TMCPItem;
    const schema = augmentToolWithIntent(tool).inputSchema as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(Object.keys(schema.properties)).toEqual(["aiChatIntent", "body"]);
    expect(schema.required).toEqual(["aiChatIntent", "body"]);
  });
});

describe("readPartialToolIntent", () => {
  it("reads a closed intent out of truncated JSON", () => {
    expect(
      readPartialToolIntent('{"aiChatIntent": "Saving \\"a\\"", "body": "lo')
    ).toBe('Saving "a"');
  });

  it("waits for the closing quote", () => {
    expect(readPartialToolIntent('{"aiChatIntent":"Savi')).toBeUndefined();
    expect(readPartialToolIntent('{"aiChatIntent":"Ends \\')).toBeUndefined();
  });

  it("ignores an empty intent", () => {
    expect(readPartialToolIntent('{"aiChatIntent":"  "')).toBeUndefined();
  });
});

describe("augmentToolWithIntent — inputExamples", () => {
  it("adds the intent to every example, so it still fits the schema", () => {
    const out = augmentToolWithIntent({
      name: "get_weather",
      description: "",
      inputSchema: { type: "object", properties: {} },
      inputExamples: [{ city: "Riga" }],
    });
    expect(out.inputExamples).toEqual([
      { [TOOL_INTENT_FIELD]: "Calling get_weather…", city: "Riga" },
    ]);
  });

  it("adds no examples to a tool that has none", () => {
    const out = augmentToolWithIntent({
      name: "a",
      description: "",
      inputSchema: {},
    });
    expect(out).not.toHaveProperty("inputExamples");
  });
});
