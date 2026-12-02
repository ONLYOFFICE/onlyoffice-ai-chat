import { describe, expect, it } from "vitest";
import { formatAddedAgo, formatAddedDate } from "../ModelCard.utils";

// Local noon, so a test run in any time zone stays on the same calendar day.
const at = (y: number, m: number, d: number, h = 12) =>
  new Date(y, m - 1, d, h).getTime();

const NOW = at(2026, 11, 25);

describe("formatAddedAgo", () => {
  it.each([
    [at(2026, 11, 25, 1), "Today"],
    [at(2026, 11, 24), "Yesterday"],
    [at(2026, 11, 22), "3 days ago"],
    [at(2026, 11, 18), "Last week"],
    [at(2026, 11, 10), "2 weeks ago"],
    [at(2026, 10, 20), "Last month"],
    [at(2026, 6, 1), "5 months ago"],
    [at(2025, 11, 1), "Last year"],
    [at(2023, 1, 1), "3 years ago"],
  ])("labels %s as %s", (createdAt, label) => {
    expect(formatAddedAgo(createdAt, NOW, "en")).toBe(label);
  });

  it.each([
    // Month numbers 2 apart, but Mar 1 has not reached the 30th.
    [at(2026, 1, 30), at(2026, 3, 1), "Last month"],
    [at(2025, 12, 31), at(2026, 2, 1), "Last month"],
    // A whole two months only once the day of the month comes round.
    [at(2026, 1, 30), at(2026, 3, 29), "Last month"],
    [at(2026, 1, 30), at(2026, 3, 30), "2 months ago"],
    // 29 days is still weeks; 30 days past a short February is a month.
    [at(2026, 1, 31), at(2026, 3, 1), "4 weeks ago"],
    [at(2026, 1, 31), at(2026, 3, 2), "Last month"],
    // Whole years, rounded down.
    [at(2025, 12, 1), at(2026, 11, 30), "11 months ago"],
    [at(2024, 2, 1), at(2026, 1, 31), "Last year"],
    [at(2024, 2, 1), at(2026, 2, 1), "2 years ago"],
  ])("counts whole months: %s to %s is %s", (createdAt, now, label) => {
    expect(formatAddedAgo(createdAt, now, "en")).toBe(label);
  });

  it("counts calendar days: late last night is yesterday", () => {
    const lateLastNight = new Date(2026, 10, 24, 23, 50).getTime();
    const earlyMorning = new Date(2026, 10, 25, 0, 10).getTime();
    expect(formatAddedAgo(lateLastNight, earlyMorning, "en")).toBe(
      "Yesterday"
    );
  });

  it("speaks the interface language, starting with a capital", () => {
    expect(formatAddedAgo(at(2026, 11, 24), NOW, "ru")).toBe("Вчера");
    expect(formatAddedAgo(at(2026, 11, 18), NOW, "ru")).toBe(
      "На прошлой неделе"
    );
  });

  it.each([
    ["missing", undefined],
    ["zero", 0],
    ["pre-epoch", -62_135_596_800_000],
    ["in the future", NOW + 86_400_000],
  ])("shows nothing for a %s date", (_label, createdAt) => {
    expect(formatAddedAgo(createdAt, NOW, "en")).toBeNull();
  });

  it("shows nothing for a locale the runtime rejects", () => {
    expect(formatAddedAgo(at(2026, 11, 24), NOW, "not a locale!")).toBeNull();
  });
});

describe("formatAddedDate", () => {
  it("formats the full date in the interface language", () => {
    expect(formatAddedDate(at(2026, 11, 24), "en")).toMatch(/Nov 24, 2026/);
  });

  it("returns null for a locale the runtime rejects", () => {
    expect(formatAddedDate(at(2026, 11, 24), "not a locale!")).toBeNull();
  });
});
