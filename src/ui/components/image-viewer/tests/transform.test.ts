import { describe, expect, it } from "vitest";
import {
  clampPan,
  quarterTurnFit,
  zoomInStep,
  zoomOutStep,
} from "../transform";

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

describe("clampPan", () => {
  const AREA = { width: 1000, height: 600 };
  const CENTRE = { x: 500, y: 300 };

  it("keeps a picture larger than the area covering it", () => {
    // 2000 px wide: its edges reach the area's at a 500 px pan either way.
    const picture = { width: 2000, height: 1200 };
    expect(clampPan({ x: 400, y: -100 }, AREA, CENTRE, picture)).toEqual({
      x: 400,
      y: -100,
    });
    expect(clampPan({ x: 900, y: -900 }, AREA, CENTRE, picture)).toEqual({
      x: 500,
      y: -300,
    });
  });

  it("keeps a picture smaller than the area wholly inside", () => {
    const picture = { width: 1200, height: 400 };
    // Vertically 100 px of room on each side.
    expect(clampPan({ x: 0, y: 250 }, AREA, CENTRE, picture)).toEqual({
      x: 0,
      y: 100,
    });
  });

  it("measures from an off-centre resting place", () => {
    // Resting 24 px above the middle, as above the viewer's toolbar.
    const picture = { width: 1000, height: 1000 };
    expect(
      clampPan({ x: 0, y: 1000 }, AREA, { x: 500, y: 276 }, picture)
    ).toEqual({ x: 0, y: 224 });
  });
});
