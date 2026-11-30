import { describe, expect, it } from "vitest";
import { isStrictSchema, markStrictTools } from "../strict-tools";
import { augmentToolWithIntent } from "../tool-intent";

const intentOnly = augmentToolWithIntent({
  name: "close_document",
  description: "",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
}).inputSchema;

describe("isStrictSchema", () => {
  it("takes a closed schema with every property required", () => {
    expect(isStrictSchema(intentOnly)).toBe(true);
  });

  it("refuses a schema that does not close the object", () => {
    expect(isStrictSchema({ type: "object", properties: {} })).toBe(false);
  });

  it("refuses an optional property", () => {
    expect(
      isStrictSchema({
        type: "object",
        properties: { a: { type: "string" }, b: { type: "string" } },
        required: ["a"],
        additionalProperties: false,
      })
    ).toBe(false);
  });

  it("looks into nested objects, arrays and unions", () => {
    const closed = {
      type: "object",
      properties: { x: { type: "number" } },
      required: ["x"],
      additionalProperties: false,
    };
    const open = { type: "object", additionalProperties: true };
    const wrap = (sub: unknown) => ({
      type: "object",
      properties: { v: sub },
      required: ["v"],
      additionalProperties: false,
    });
    expect(isStrictSchema(wrap(closed))).toBe(true);
    expect(isStrictSchema(wrap(open))).toBe(false);
    expect(isStrictSchema(wrap({ type: "array", items: open }))).toBe(false);
    expect(isStrictSchema(wrap({ anyOf: [{ type: "string" }, open] }))).toBe(
      false
    );
  });
});

describe("markStrictTools", () => {
  it("marks only strict-shaped tools and leaves the list as it was", () => {
    const tools = [
      { name: "closed", description: "", inputSchema: intentOnly },
      {
        name: "open",
        description: "",
        inputSchema: { type: "object", properties: {} },
      },
    ];
    const out = markStrictTools(tools);
    expect(out.map((t) => t.strict)).toEqual([true, undefined]);
    expect(tools[0]).not.toHaveProperty("strict");
  });
});
