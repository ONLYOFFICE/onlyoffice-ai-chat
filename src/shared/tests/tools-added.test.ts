import { describe, expect, it } from "vitest";
import {
  diffToolNames,
  readToolsAdded,
  TOOLS_ADDED_LIMIT,
  withToolsAdded,
} from "../tools-added";

describe("shared/tools-added", () => {
  it("lists the names that were not there before", () => {
    expect(diffToolNames(["a", "b"], ["c", "a", "d", "c"])).toEqual(["c", "d"]);
    expect(diffToolNames(["a"], ["a"])).toEqual([]);
  });

  it("announces nothing when the catalog was replaced", () => {
    const many = Array.from(
      { length: TOOLS_ADDED_LIMIT + 1 },
      (_, i) => `t${i}`
    );
    expect(diffToolNames([], many)).toEqual([]);
    expect(diffToolNames([], many.slice(1))).toHaveLength(TOOLS_ADDED_LIMIT);
  });

  it("keeps the names on the artifact next to what it holds", () => {
    const artifact = withToolsAdded({ progress: [] }, ["a"]);
    expect(artifact).toEqual({ progress: [], toolsAdded: ["a"] });
    expect(readToolsAdded({ artifact })).toEqual(["a"]);
  });

  it("reads nothing from a part without the names", () => {
    expect(readToolsAdded({})).toEqual([]);
    expect(readToolsAdded({ artifact: { toolsAdded: "a" } })).toEqual([]);
    expect(readToolsAdded({ artifact: { toolsAdded: ["a", 1] } })).toEqual([
      "a",
    ]);
  });
});
