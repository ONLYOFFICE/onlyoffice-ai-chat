import { describe, expect, it } from "vitest";
import {
  isStrictSchema,
  MAX_STRICT_TOOLS,
  MAX_STRICT_UNIONS,
  markStrictTools,
} from "../strict-tools";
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

describe("isStrictSchema keywords a strict mode may refuse", () => {
  const wrap = (sub: unknown, extra: Record<string, unknown> = {}) => ({
    type: "object",
    properties: { v: sub },
    required: ["v"],
    additionalProperties: false,
    ...extra,
  });

  it("refuses a reference, whatever it points to", () => {
    expect(
      isStrictSchema(
        wrap(
          { $ref: "#/$defs/Filter" },
          { $defs: { Filter: { type: "object", properties: {} } } }
        )
      )
    ).toBe(false);
    expect(isStrictSchema(wrap({ $ref: "#/$defs/Filter" }))).toBe(false);
  });

  it("refuses a list without items and a tuple", () => {
    expect(isStrictSchema(wrap({ type: "array" }))).toBe(false);
    expect(
      isStrictSchema(wrap({ type: "array", items: [{ type: "string" }] }))
    ).toBe(false);
    expect(
      isStrictSchema(wrap({ type: "array", prefixItems: [{ type: "string" }] }))
    ).toBe(false);
  });

  it("refuses an untyped value and keywords outside the known set", () => {
    expect(isStrictSchema(wrap({}))).toBe(false);
    expect(isStrictSchema(wrap(true))).toBe(false);
    expect(isStrictSchema(wrap({ oneOf: [{ type: "string" }] }))).toBe(false);
    expect(isStrictSchema(wrap({ type: "string", format: "uri" }))).toBe(false);
    expect(isStrictSchema(wrap({ type: "string", minLength: 1 }))).toBe(false);
    expect(isStrictSchema(wrap({ not: { type: "string" } }))).toBe(false);
  });

  it("refuses a root that is not a plain object", () => {
    expect(isStrictSchema(undefined)).toBe(false);
    expect(isStrictSchema({ type: "string" })).toBe(false);
    expect(
      isStrictSchema({ anyOf: [wrap({ type: "string" })], type: "object" })
    ).toBe(false);
  });

  it("takes enums, nullable types, typed lists and unions", () => {
    expect(
      isStrictSchema(
        wrap({
          type: "array",
          description: "tags",
          items: { type: "string", enum: ["a", "b"] },
        })
      )
    ).toBe(true);
    expect(isStrictSchema(wrap({ type: ["string", "null"] }))).toBe(true);
    expect(
      isStrictSchema(wrap({ anyOf: [{ type: "string" }, { type: "null" }] }))
    ).toBe(true);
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

  const closed = (properties: Record<string, unknown>) => ({
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  });
  const tool = (name: string, properties: Record<string, unknown> = {}) => ({
    name,
    description: "",
    inputSchema: closed(properties),
  });
  const strictNames = (tools: ReturnType<typeof tool>[]) =>
    markStrictTools(tools)
      .filter((t) => t.strict)
      .map((t) => t.name);

  it("marks no more tools than one request may carry", () => {
    const tools = Array.from({ length: MAX_STRICT_TOOLS + 5 }, (_, i) =>
      tool(`t${i}`)
    );
    const out = markStrictTools(tools);
    expect(out.filter((t) => t.strict)).toHaveLength(MAX_STRICT_TOOLS);
    expect(out.map((t) => t.name)).toEqual(tools.map((t) => t.name));
  });

  it("prefers the tools with the fewest arguments, in list order", () => {
    const wide = Array.from({ length: MAX_STRICT_TOOLS }, (_, i) =>
      tool(`wide${i}`, { a: { type: "string" }, b: { type: "string" } })
    );
    const names = strictNames([...wide, tool("bare")]);
    expect(names).toContain("bare");
    expect(names).not.toContain(`wide${MAX_STRICT_TOOLS - 1}`);
    expect(names).toContain("wide0");
  });

  it("keeps the unions of all strict tools within the request's limit", () => {
    const nullable = { type: ["string", "null"] };
    const any = { anyOf: [{ type: "string" }, { type: "number" }] };
    const half = MAX_STRICT_UNIONS / 2;
    const unions = (count: number, node: unknown) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`p${i}`, node])
      );
    const names = strictNames([
      tool("first", unions(half, nullable)),
      tool("second", unions(half, any)),
      tool("over", unions(half + 1, nullable)),
      tool("plain", unions(half + 2, { type: "string" })),
    ]);
    // "over" would pass the limit; a tool with no unions still fits
    expect(names).toEqual(["first", "second", "plain"]);
  });
});

describe("isStrictSchema: anyOf", () => {
  it("refuses anyOf next to type or properties", () => {
    const wrap = (value: unknown) => ({
      type: "object",
      properties: { value },
      required: ["value"],
      additionalProperties: false,
    });
    expect(
      isStrictSchema(
        wrap({ type: "string", anyOf: [{ type: "string" }, { type: "null" }] })
      )
    ).toBe(false);
    expect(
      isStrictSchema(
        wrap({
          description: "either",
          anyOf: [{ type: "string" }, { type: "null" }],
        })
      )
    ).toBe(true);
  });
});
