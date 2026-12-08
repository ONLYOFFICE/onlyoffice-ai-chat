import type { ComponentType, SVGProps } from "react";

const VECTOR_IMAGE_SCALE = 2.5;
const IMAGE_NAME_REGEX = /\/([^/@]+?)(?:@([\d.]+)x)?\.(png|svg)(?:\?\w+)?$/;

type ImageMap = Record<string, string>;

export type SvgComponent = ComponentType<SVGProps<SVGSVGElement>>;
type SvgComponentMap = Record<string, SvgComponent>;

type ImageCollectionEntry = {
  scale: number;
  src: string;
};

export type ImageCollections = Record<string, ImageCollectionEntry[]>;

const parseImageMeta = (path: string) => {
  const match = path.match(IMAGE_NAME_REGEX);
  if (!match) return null;

  const [, name, scale, ext] = match;
  return {
    name,
    scale: ext === "svg" ? VECTOR_IMAGE_SCALE : scale ? Number(scale) : 1,
  };
};

const buildCollections = (images: ImageMap): ImageCollections => {
  const collections: ImageCollections = {};

  for (const [path, src] of Object.entries(images)) {
    const meta = parseImageMeta(path);
    if (!meta) continue;

    if (!collections[meta.name]) {
      collections[meta.name] = [];
    }
    collections[meta.name].push({ scale: meta.scale, src });
  }

  for (const entries of Object.values(collections)) {
    entries.sort((a, b) => a.scale - b.scale);
  }

  return collections;
};

// NOTE: These globs use `eager: true` which loads all theme variants at module
// parse time. Removing `eager` would make them lazy (returning Promise-based
// loaders), but that would require making getImageSrc async — cascading changes
// through every component that uses images. Since Vite already emits these as
// hashed URL strings (not file contents), the bundle-size impact is minimal.
// A future optimization could load only the active theme's images on demand.
const lightImageMap = import.meta.glob<string>("../assets/light/*.png", {
  eager: true,
  import: "default",
}) as ImageMap;

const darkImageMap = import.meta.glob<string>("../assets/dark/*.png", {
  eager: true,
  import: "default",
}) as ImageMap;

// SVGs are compiled to React components by `vite-plugin-svgr` (the `?react`
// query). Rendering them as components keeps the bundle self-contained
// (no separate asset files, no data: URLs) and avoids the react-svg
// fetch() path that strict host CSPs reject.
const svgComponentMap = import.meta.glob<SvgComponent>("../assets/*.svg", {
  eager: true,
  import: "default",
  query: "?react",
}) as SvgComponentMap;

const formatsPngMap = import.meta.glob<string>("../assets/formats/*.png", {
  eager: true,
  import: "default",
}) as ImageMap;

const formatsSvgComponentMap = import.meta.glob<SvgComponent>(
  "../assets/formats/*.svg",
  {
    eager: true,
    import: "default",
    query: "?react",
  }
) as SvgComponentMap;

// Provider logos are theme-specific, vector and raster alike: both
// `providers/light` and `providers/dark` hold `<icon>.svg` plus the density
// set `<icon>.png`, `<icon>@1.25x.png` … `<icon>@2x.png`. Unlike the general
// icon set, these are looked up via `getProviderImageSrc` through an explicit
// provider→icon map, so they stay out of the general `light/darkImages`
// collections. The SVGs are imported as URLs (not `?react`) because logos
// carry brand colours that `<Icon>`'s recolouring would wipe out.
const providersLightMap = import.meta.glob<string>(
  "../assets/providers/light/*.{png,svg}",
  {
    eager: true,
    import: "default",
  }
) as ImageMap;

const providersDarkMap = import.meta.glob<string>(
  "../assets/providers/dark/*.{png,svg}",
  {
    eager: true,
    import: "default",
  }
) as ImageMap;

export const lightImages = buildCollections({
  ...lightImageMap,
  ...formatsPngMap,
});
export const darkImages = buildCollections({
  ...darkImageMap,
  ...formatsPngMap,
});

const lightProviderImages = buildCollections(providersLightMap);
const darkProviderImages = buildCollections(providersDarkMap);

const bundledIcons: Record<string, SvgComponent> = {};
for (const [path, component] of Object.entries({
  ...svgComponentMap,
  ...formatsSvgComponentMap,
})) {
  const meta = parseImageMeta(path);
  if (!meta) continue;
  bundledIcons[meta.name] = component;
}

/**
 * Resolve a bundled SVG icon by name. Returns the React component produced
 * by `vite-plugin-svgr`, or `null` when no bundled SVG matches. Theme and
 * scale are accepted for parity with {@link getImageSrc} but currently
 * ignored — bundled SVGs are theme-agnostic and scale as vectors.
 */
export const getBundledIcon = (name: string): SvgComponent | null => {
  return bundledIcons[name] ?? null;
};

type ThemeType = "light" | "dark";

type ImageResult = {
  src: string;
  isSvg: boolean;
  /**
   * Pixel-density the matched raster was authored for (e.g. `2` for a `@2x`
   * PNG). Lets callers detect when the requested `scale` exceeds the densest
   * available raster and fall back to a crisp vector instead of upscaling.
   */
  scale: number;
};

export const getImageSrc = (
  name: string,
  theme: ThemeType,
  scale: number
): ImageResult | null => {
  const collections = theme === "dark" ? darkImages : lightImages;
  const entries = collections[name];

  if (!entries || entries.length === 0) {
    return null;
  }

  // Find best match: first entry with scale >= requested, or highest available
  const match =
    entries.find((e) => e.scale >= scale) || entries[entries.length - 1];

  return {
    src: match.src,
    isSvg: match.scale === VECTOR_IMAGE_SCALE,
    scale: match.scale,
  };
};

import type { ProviderType } from "../types";

// Maps a provider type to its icon base name (the theme picks the folder).
// Providers without a dedicated logo fall through to `custom_provider`.
const PROVIDER_ICON_NAMES: Record<string, string> = {
  anthropic: "anthropic",
  openai: "openai",
  openaicompatible: "openai",
  together: "togetherai",
  openrouter: "open_router",
  genai: "google_ai",
  deepseek: "deepseek",
  xai: "xai",
  "lm-studio": "lm_studio",
  mistral: "mistral",
  ollama: "ollama",
  perplexity: "perplexity",
  external: "custom_provider",
};

const FALLBACK_PROVIDER_ICON = "custom_provider";

// Same precedence as `<Icon>`: in `"svg"` mode the vector wins whenever it
// exists; in `"png"` mode the densest-enough raster wins, falling back to the
// vector once `scale` exceeds the densest raster (an upscaled bitmap blurs).
export const pickProviderImage = (
  entries: ImageCollectionEntry[],
  scale: number,
  format: "svg" | "png"
): string => {
  const vector = entries.find((e) => e.scale === VECTOR_IMAGE_SCALE);
  const rasters = entries.filter((e) => e.scale !== VECTOR_IMAGE_SCALE);
  const raster = rasters.find((e) => e.scale >= scale);

  if (format === "png" && raster) return raster.src;
  return (vector ?? raster ?? rasters[rasters.length - 1])?.src ?? "";
};

/**
 * Resolve a provider logo URL for the given theme and pixel density.
 * `format` mirrors the images context's `iconFormat`: `"svg"` (default)
 * prefers the vector logo, `"png"` prefers a raster that covers `scale`.
 * Unmapped providers, and mapped ones with no logo shipped, resolve to the
 * `custom_provider` logo.
 */
export const getProviderImageSrc = (
  providerType: ProviderType,
  theme: ThemeType = "light",
  scale: number = 1,
  format: "svg" | "png" = "svg"
): string => {
  const base = PROVIDER_ICON_NAMES[providerType] ?? FALLBACK_PROVIDER_ICON;
  const collections =
    theme === "dark" ? darkProviderImages : lightProviderImages;
  const entries = collections[base] ?? collections[FALLBACK_PROVIDER_ICON];
  return entries ? pickProviderImage(entries, scale, format) : "";
};
