import { describe, expect, it } from "vitest";
import { resolveLanguageId } from "../shiki-bundle";

describe("resolveLanguageId", () => {
  it("returns a bundled grammar id as is", () => {
    expect(resolveLanguageId("python")).toBe("python");
    expect(resolveLanguageId("tsx")).toBe("tsx");
  });

  it("maps aliases to the grammar that defines them", () => {
    expect(resolveLanguageId("js")).toBe("javascript");
    expect(resolveLanguageId("sh")).toBe("shellscript");
    expect(resolveLanguageId("c#")).toBe("csharp");
    expect(resolveLanguageId("yml")).toBe("yaml");
  });

  it("ignores case and surrounding whitespace", () => {
    expect(resolveLanguageId(" TypeScript ")).toBe("typescript");
    expect(resolveLanguageId("PY")).toBe("python");
  });

  it("returns undefined for an empty label or an unbundled language", () => {
    expect(resolveLanguageId(undefined)).toBeUndefined();
    expect(resolveLanguageId("  ")).toBeUndefined();
    expect(resolveLanguageId("haskell")).toBeUndefined();
    expect(resolveLanguageId("constructor")).toBeUndefined();
  });
});
