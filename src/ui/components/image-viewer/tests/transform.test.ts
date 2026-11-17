import { describe, expect, it } from "vitest";
import { quarterTurnFit, zoomInStep, zoomOutStep } from "../transform";

describe("zoom steps", () => {
  it("moves to the neighbouring step", () => {
    expect(zoomInStep(1)).toBe(1.25);
    expect(zoomInStep(2)).toBe(3);
    expect(zoomOutStep(1)).toBe(0.75);
    expect(zoomOutStep(3)).toBe(2);
  });

  it("stops at the ends", () => {
    expect(zoomInStep(5)).toBe(5);
    expect(zoomOutStep(0.25)).toBe(0.25);
  });

  it("snaps an off-step value to the next step", () => {
    expect(zoomInStep(1.1)).toBe(1.25);
    expect(zoomOutStep(1.1)).toBe(1);
  });
});

describe("quarterTurnFit", () => {
  it("shrinks a turned landscape picture to the area's height", () => {
    expect(
      quarterTurnFit({ width: 800, height: 400 }, { width: 800, height: 400 })
    ).toBe(0.5);
  });

  it("leaves a picture that fits turned as is", () => {
    expect(
      quarterTurnFit({ width: 800, height: 800 }, { width: 400, height: 300 })
    ).toBe(1);
  });

  it("ignores a picture not laid out yet", () => {
    expect(
      quarterTurnFit({ width: 800, height: 400 }, { width: 0, height: 0 })
    ).toBe(1);
  });
});
