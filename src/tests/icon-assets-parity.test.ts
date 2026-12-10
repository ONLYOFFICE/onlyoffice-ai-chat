import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The default `iconFormat: "svg"` renders the root SVG, so an icon whose
// PNG is missing from `light/` or `dark/` looks fine until a host switches
// to `"png"` — then it breaks in one theme or both. Nothing at build time
// notices, so this is the only check that the raster sets stay complete.
const ASSETS_DIR = join(__dirname, "..", "assets");
const THEMES = ["light", "dark"] as const;
const DENSITY_SUFFIXES = ["", "@1.25x", "@1.5x", "@1.75x", "@2x"];

// Dotfiles such as a local `.DS_Store` are not tracked and not assets.
const listFiles = (dir: string): string[] =>
  readdirSync(dir)
    .filter((f) => !f.startsWith("."))
    .sort();

const baseName = (file: string): string =>
  file.replace(/(?:@[\d.]+x)?\.(?:png|svg)$/, "");

const uniqueBaseNames = (files: string[]): string[] =>
  [...new Set(files.map(baseName))].sort();

const rootSvgNames = listFiles(ASSETS_DIR)
  .filter((f) => f.endsWith(".svg"))
  .map(baseName)
  .sort();

const themeFiles = Object.fromEntries(
  THEMES.map((theme) => [theme, listFiles(join(ASSETS_DIR, theme))])
) as Record<(typeof THEMES)[number], string[]>;

const providerFiles = Object.fromEntries(
  THEMES.map((theme) => [
    theme,
    listFiles(join(ASSETS_DIR, "providers", theme)),
  ])
) as Record<(typeof THEMES)[number], string[]>;

describe("icon assets", () => {
  it.each(THEMES)("%s/ holds only PNG files", (theme) => {
    expect(themeFiles[theme].filter((f) => !f.endsWith(".png"))).toEqual([]);
  });

  it.each(THEMES)("every root SVG has a PNG in %s/", (theme) => {
    const pngNames = new Set(uniqueBaseNames(themeFiles[theme]));
    expect(rootSvgNames.filter((name) => !pngNames.has(name))).toEqual([]);
  });

  it.each(THEMES)("every PNG in %s/ has the full density set", (theme) => {
    const files = new Set(themeFiles[theme]);
    const missing = uniqueBaseNames(themeFiles[theme]).flatMap((name) =>
      DENSITY_SUFFIXES.map((suffix) => `${name}${suffix}.png`).filter(
        (file) => !files.has(file)
      )
    );
    expect(missing).toEqual([]);
  });

  it("light/ and dark/ hold the same files", () => {
    expect(themeFiles.dark).toEqual(themeFiles.light);
  });

  it("providers/light/ and providers/dark/ hold the same files", () => {
    expect(providerFiles.dark).toEqual(providerFiles.light);
  });
});
