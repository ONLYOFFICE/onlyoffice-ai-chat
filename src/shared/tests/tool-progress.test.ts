import { describe, expect, it } from "vitest";
import {
  MAX_PROGRESS_ENTRIES,
  createProgressLog,
  readProgressNotification,
  readToolProgress,
  toProgress,
} from "../tool-progress";

describe("toProgress", () => {
  it("keeps the MCP fields and trims the message", () => {
    expect(toProgress({ progress: 0.5, total: 1, message: " Open " })).toEqual({
      progress: 0.5,
      total: 1,
      message: "Open",
    });
  });

  it("drops a blank message and rejects a missing progress", () => {
    expect(toProgress({ progress: 2, message: "  " })).toEqual({
      progress: 2,
    });
    expect(toProgress({ message: "Open" })).toBeUndefined();
    expect(toProgress({ progress: Number.NaN })).toBeUndefined();
    expect(toProgress("Open")).toBeUndefined();
  });
});

describe("readToolProgress", () => {
  it("reads the valid entries of the artifact", () => {
    expect(
      readToolProgress({
        progress: [{ progress: 1, message: "Open" }, "Save", { total: 3 }],
      })
    ).toEqual([{ progress: 1, message: "Open" }]);
  });

  it("is empty for anything without a progress array", () => {
    expect(readToolProgress(undefined)).toEqual([]);
    expect(readToolProgress({ progress: "Open" })).toEqual([]);
  });
});

describe("createProgressLog", () => {
  it("adds an entry per new message", () => {
    const log = createProgressLog();
    expect(log.push({ progress: 1, message: "Open" })).toBe(true);
    expect(log.push({ progress: 2, message: "Save" })).toBe(true);
    expect(log.entries()).toEqual([
      { progress: 1, message: "Open" },
      { progress: 2, message: "Save" },
    ]);
  });

  it("updates the last entry for a repeated message or none", () => {
    const log = createProgressLog();
    log.push({ progress: 1, total: 10, message: "Copy" });
    expect(log.push({ progress: 4, total: 10, message: "Copy" })).toBe(true);
    expect(log.push({ progress: 7, total: 10 })).toBe(true);
    expect(log.push({ progress: 7, total: 10 })).toBe(false);
    expect(log.entries()).toEqual([
      { progress: 7, total: 10, message: "Copy" },
    ]);
  });

  it("starts with a numbers-only entry when the first has no message", () => {
    const log = createProgressLog();
    log.push({ progress: 1, total: 4 });
    log.push({ progress: 2, total: 4, message: "Index" });
    expect(log.entries()).toEqual([
      { progress: 1, total: 4 },
      { progress: 2, total: 4, message: "Index" },
    ]);
  });

  it("keeps the newest entries only", () => {
    const log = createProgressLog();
    for (let i = 0; i < MAX_PROGRESS_ENTRIES + 5; i++) {
      log.push({ progress: i, message: `step ${i}` });
    }
    const entries = log.entries();
    expect(entries).toHaveLength(MAX_PROGRESS_ENTRIES);
    expect(entries[0].message).toBe("step 5");
  });
});

describe("readProgressNotification", () => {
  it("returns the progress of a notification for the token", () => {
    expect(
      readProgressNotification(
        { progressToken: "t", progress: 1, total: 2, message: "Open" },
        "t"
      )
    ).toEqual({ progress: 1, total: 2, message: "Open" });
    expect(
      readProgressNotification({ progressToken: 7, progress: 1 }, 7)
    ).toEqual({ progress: 1 });
  });

  it("ignores other tokens and malformed params", () => {
    expect(
      readProgressNotification({ progressToken: "u", progress: 1 }, "t")
    ).toBeUndefined();
    expect(
      readProgressNotification({ progressToken: "t", message: "x" }, "t")
    ).toBeUndefined();
    expect(readProgressNotification(undefined, "t")).toBeUndefined();
  });
});
