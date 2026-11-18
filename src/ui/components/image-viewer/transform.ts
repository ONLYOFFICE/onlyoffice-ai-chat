/**
 * Zoom steps of the viewer toolbar, as fractions of the fitted size —
 * fine around 100 %, where small changes matter, and coarse up to the
 * 500 % cap, so reaching it takes a handful of clicks.
 */
const ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5] as const;

const EPSILON = 1e-6;

/** A box's width and height, in px. */
type Size = { width: number; height: number };

/**
 * The zoom step after `scale`, or `scale` itself at the top.
 *
 * @param scale - Current zoom, `1` being the fitted size.
 * @returns The next larger step.
 */
const zoomInStep = (scale: number): number =>
  ZOOM_LEVELS.find((level) => level > scale + EPSILON) ?? scale;

/**
 * The zoom step before `scale`, or `scale` itself at the bottom.
 *
 * @param scale - Current zoom, `1` being the fitted size.
 * @returns The next smaller step.
 */
const zoomOutStep = (scale: number): number =>
  [...ZOOM_LEVELS].reverse().find((level) => level < scale - EPSILON) ?? scale;

/**
 * Factor that keeps a picture turned by a quarter inside its area. The
 * picture is laid out to fit unrotated; turned on its side, its width
 * meets the area's height and the other way round, so a landscape picture
 * would overflow a landscape area.
 *
 * @param area - Space the picture may take.
 * @param image - The picture's laid-out (unrotated) size.
 * @returns `1` when it already fits, else the shrink factor.
 */
const quarterTurnFit = (area: Size, image: Size): number => {
  if (image.width <= 0 || image.height <= 0) return 1;
  return Math.min(1, area.width / image.height, area.height / image.width);
};

export { ZOOM_LEVELS, quarterTurnFit, zoomInStep, zoomOutStep };
