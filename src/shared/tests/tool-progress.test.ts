import { describe, expect, it } from "vitest";
import {
  MAX_PROGRESS_LINES,
  createProgressLog,
  mcpProgressLine,
  readToolProgress,
} from "../tool-progress";

describe("readToolProgress", () => {
  it("reads the trimmed, non-blank string lines", () => {
    expect(
      readToolProgress({ progress: [" Open ", "", 3, null, "Save"] })
    ).toEqual(["Open", "Save"]);
  });

  it("is empty for anything without a progress array", () => {
    expect(readToolProgress(undefined)).toEqual([]);
    expect(readToolProgress("x")).toEqual([]);
    expect(readToolProgress({ progress: "Open" })).toEqual([]);
  });
});

describe("createProgressLog", () => {
  it("drops blanks and a repeat of the previous line", () => {
    const log = createProgressLog();
    expect(log.push("Open")).toBe(true);
    expect(log.push(" Open ")).toBe(false);
    expect(log.push("  ")).toBe(false);
    expect(log.push("Save")).toBe(true);
    expect(log.push("Open")).toBe(true);
    expect(log.lines()).toEqual(["Open", "Save", "Open"]);
  });

  it("keeps the newest lines only", () => {
    const log = createProgressLog();
    for (let i = 0; i < MAX_PROGRESS_LINES + 5; i++) log.push(`step ${i}`);
    const lines = log.lines();
    expect(lines).toHaveLength(MAX_PROGRESS_LINES);
    expect(lines[0]).toBe("step 5");
  });
});

describe("mcpProgressLine", () => {
  it("returns the message of a notification for the token", () => {
    expect(
      mcpProgressLine({ progressToken: "t", progress: 1, message: "Open" }, "t")
    ).toBe("Open");
  });

  it("ignores other tokens and notifications without a message", () => {
    expect(mcpProgressLine({ progressToken: "u", message: "x" }, "t")).toBe(
      undefined
    );
    expect(
      mcpProgressLine({ progressToken: "t", progress: 1, total: 2 }, "t")
    ).toBe(undefined);
    expect(mcpProgressLine(undefined, "t")).toBe(undefined);
  });
});
