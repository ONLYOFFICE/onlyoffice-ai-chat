// @vitest-environment jsdom
//
// The viewer as a host renders it in a window of its own (desktop plugin:
// a full-window shell modal), under the real ThemeProvider and
// ImagesProvider rather than the mocks the other viewer tests use. See the
// "widget's own viewer in a window of the host's" section of
// docs/ui/README.md.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

// The global setup mocks ThemeProvider; this file needs the real one, since
// the portal container it renders is what the viewer is laid out against.
vi.unmock("../../../providers/ThemeProvider/context");
vi.unmock("../../../providers/ThemeProvider");

const themeStoreState = {
  themeId: "theme-light",
  themeType: "light" as const,
  scale: 1,
  setThemeId: vi.fn(),
  setScale: vi.fn(),
  initFromPlatform: vi.fn(),
};

vi.mock("../../../providers/PlatformProvider/context", () => ({
  usePlatform: () => ({
    env: {
      theme: "theme-light",
      systemTheme: "light",
      locale: "en",
      devicePixelRatio: 1,
    },
  }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useThemeStore: (selector?: (s: typeof themeStoreState) => unknown) =>
      selector ? selector(themeStoreState) : themeStoreState,
  }),
}));

// Under vitest the SVGR imports resolve to data URLs, not components, so
// the bundled-glyph fallback is switched off; the host's overrides and the
// raster lookup stay real.
vi.mock("../../../../shared/images", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../shared/images")>()),
  getBundledIcon: () => null,
}));

import { WidgetConfigProvider } from "../../../../widget-config";
import { ImagesProvider } from "../../../providers/ImagesProvider";
import { ThemeProvider } from "../../../providers/ThemeProvider";
import { ImageViewer } from "../index";

const HostCloseIcon = ({ size }: { size?: number }) => (
  <svg data-testid="host-close-icon" width={size} height={size} />
);

/** The provider stack a host's viewer window renders, per the docs. */
const HostWindow = ({ children }: { children: ReactNode }) => (
  <ThemeProvider>
    <ImagesProvider overrides={{ "viewer.close": HostCloseIcon }}>
      {children}
    </ImagesProvider>
  </ThemeProvider>
);

const viewer = (
  <ImageViewer
    src="data:image/png;base64,abc"
    title="photo.png"
    open
    onOpenChange={() => {}}
  />
);

describe("ImageViewer in a host's own window", () => {
  it("portals into the theme's container and covers the window", () => {
    render(<HostWindow>{viewer}</HostWindow>);
    const content = screen.getByTestId("image-viewer");
    expect(content.closest(".aui-root")).not.toBeNull();
    // `fixed`, not `absolute`: the `.aui-root` container holds no in-flow
    // content, so a viewer positioned against it would have no height.
    expect(content.className).toContain("fixed");
    expect(content.className).not.toContain("absolute inset-0");
  });

  it("stays fixed under a widget config without isDialogFullscreen", () => {
    render(
      <WidgetConfigProvider config={{}}>
        <HostWindow>{viewer}</HostWindow>
      </WidgetConfigProvider>
    );
    expect(screen.getByTestId("image-viewer").className).toContain("fixed");
  });

  it("draws the host's icons from ImagesProvider", () => {
    render(<HostWindow>{viewer}</HostWindow>);
    const close = screen.getByTestId("image-viewer-close-button");
    expect(
      close.querySelector('[data-testid="host-close-icon"]')
    ).not.toBeNull();
  });
});
