// @vitest-environment jsdom
//
// The viewer as a host renders it in a window of its own (desktop plugin:
// a full-window shell modal), under exactly the provider stack the
// "widget's own viewer in a window of the host's" section of
// docs/ui/README.md lists. Every provider here is the real one and none of
// the contexts they read is mocked, so a provider the docs leave out fails
// this file the way it would fail the host's window.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

// The global setup mocks these; the point here is the real ones.
vi.unmock("../../../providers/LocalesProvider");
vi.unmock("../../../providers/ThemeProvider/context");
vi.unmock("../../../providers/ThemeProvider");
vi.unmock("react-i18next");

// Under vitest the SVGR imports resolve to data URLs, not components, so
// the bundled-glyph fallback is switched off; the host's overrides and the
// raster lookup stay real.
vi.mock("../../../../shared/images", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../shared/images")>()),
  getBundledIcon: () => null,
}));

import { WidgetConfigProvider } from "../../../../widget-config";
import { ImagesProvider } from "../../../providers/ImagesProvider";
import { I18nProvider } from "../../../providers/LocalesProvider";
import {
  PlatformProvider,
  type PlatformAdapter,
} from "../../../providers/PlatformProvider";
import { ThemeProvider } from "../../../providers/ThemeProvider";
import { ImageViewer } from "../index";

/** The adapter a viewer window can get by with: an environment, no host. */
const platform: PlatformAdapter = {
  env: {
    theme: "theme-night",
    systemTheme: "dark",
    locale: "en",
    devicePixelRatio: 1,
  },
  process: null,
  hostTools: null,
  clouds: null,
};

const HostCloseIcon = ({ size }: { size?: number }) => (
  <svg data-testid="host-close-icon" width={size} height={size} />
);

/** The provider stack a host's viewer window renders, per the docs. */
const HostWindow = ({ children }: { children: ReactNode }) => (
  <PlatformProvider platform={platform}>
    <I18nProvider locale="en">
      <ThemeProvider>
        <ImagesProvider overrides={{ "viewer.close": HostCloseIcon }}>
          {children}
        </ImagesProvider>
      </ThemeProvider>
    </I18nProvider>
  </PlatformProvider>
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
  it("renders without the widget's stores, themed from the platform", async () => {
    render(<HostWindow>{viewer}</HostWindow>);
    const content = await screen.findByTestId("image-viewer");
    expect(content.closest(".aui-root")).not.toBeNull();
    expect(content.closest(".theme-night")).not.toBeNull();
  });

  it("covers the window rather than the empty portal container", async () => {
    render(<HostWindow>{viewer}</HostWindow>);
    const classes = (await screen.findByTestId("image-viewer")).classList;
    expect(classes).toContain("fixed");
    expect(classes).not.toContain("absolute");
  });

  it("ignores isDialogFullscreen in a widget config the window passes on", async () => {
    // The host sets the flag because its widget sits in a narrow pane — the
    // reason it opened a window at all; the viewer there must still cover it.
    render(
      <WidgetConfigProvider config={{ isDialogFullscreen: true }}>
        <HostWindow>{viewer}</HostWindow>
      </WidgetConfigProvider>
    );
    const classes = (await screen.findByTestId("image-viewer")).classList;
    expect(classes).toContain("fixed");
    expect(classes).not.toContain("absolute");
  });

  it("draws the host's icons from ImagesProvider", async () => {
    render(<HostWindow>{viewer}</HostWindow>);
    const close = await screen.findByTestId("image-viewer-close-button");
    expect(
      close.querySelector('[data-testid="host-close-icon"]')
    ).not.toBeNull();
  });
});
