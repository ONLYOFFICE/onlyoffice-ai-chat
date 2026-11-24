// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type React from "react";

let mockFile: { saveImage?: (src: string, name: string) => Promise<void> } = {};

vi.mock("../../../providers/PlatformProvider", () => ({
  usePlatform: () => ({ file: mockFile }),
}));

const mockDownloadImage = vi.fn();

vi.mock("../../image-viewer/save-image", async (importOriginal) => ({
  imageFileName: () => "image.png",
  downloadImage: (src: string, name: string) => mockDownloadImage(src, name),
  isSaveableImageSrc: (
    await importOriginal<typeof import("../../image-viewer/save-image")>()
  ).isSaveableImageSrc,
}));

vi.mock("../../icon-button", () => ({
  IconButton: (
    props: React.ComponentProps<"button"> & { iconName: string }
  ) => {
    const { iconName, ...rest } = props;
    void iconName;
    return <button type="button" {...rest} />;
  },
}));

vi.mock("../../image-viewer", () => ({
  ImageViewer: ({
    src,
    open,
    onDownload,
    contained,
  }: {
    src: string;
    open: boolean;
    onDownload?: () => void;
    contained?: boolean;
  }) =>
    open ? (
      <div
        data-testid="image-viewer"
        data-src={src}
        data-contained={String(Boolean(contained))}
      >
        <button
          type="button"
          data-testid="image-viewer-download-button"
          onClick={onDownload}
        />
      </div>
    ) : null,
}));

import { WidgetConfigProvider } from "../../../../widget-config";
import { GeneratedImage } from "../index";

const SRC = "data:image/png;base64,abc";

describe("GeneratedImage", () => {
  beforeEach(() => {
    mockFile = {};
    mockDownloadImage.mockReset();
  });

  it("opens the picture in the viewer on click", () => {
    render(<GeneratedImage src={SRC} />);
    expect(screen.queryByTestId("image-viewer")).toBeNull();
    fireEvent.click(screen.getByTestId("generated-image-open-button"));
    expect(screen.getByTestId("image-viewer")).toHaveAttribute("data-src", SRC);
    expect(screen.getByTestId("image-viewer")).toHaveAttribute(
      "data-contained",
      "false"
    );
  });

  it("keeps the built-in viewer within the widget when dialogs are fullscreen", () => {
    render(
      <WidgetConfigProvider config={{ isDialogFullscreen: true }}>
        <GeneratedImage src={SRC} />
      </WidgetConfigProvider>
    );
    fireEvent.click(screen.getByTestId("generated-image-open-button"));
    expect(screen.getByTestId("image-viewer")).toHaveAttribute(
      "data-contained",
      "true"
    );
  });

  it("hands the picture to the host's viewer when there is one", () => {
    const onOpenImage = vi.fn();
    render(
      <WidgetConfigProvider config={{ onOpenImage }}>
        <GeneratedImage src={SRC} />
      </WidgetConfigProvider>
    );
    fireEvent.click(screen.getByTestId("generated-image-open-button"));
    expect(onOpenImage).toHaveBeenCalledWith(
      expect.objectContaining({ src: SRC })
    );
    expect(screen.queryByTestId("image-viewer")).toBeNull();
  });

  it("saves through useSaveImage from the host's viewer by default", async () => {
    const onOpenImage = vi.fn();
    render(
      <WidgetConfigProvider config={{ onOpenImage }}>
        <GeneratedImage src={SRC} />
      </WidgetConfigProvider>
    );
    fireEvent.click(screen.getByTestId("generated-image-open-button"));
    onOpenImage.mock.calls[0][0].onDownload();
    await waitFor(() =>
      expect(mockDownloadImage).toHaveBeenCalledWith(SRC, "image.png")
    );
  });

  it("downloads through the browser when the host has no saveImage", async () => {
    render(<GeneratedImage src={SRC} />);
    fireEvent.click(screen.getByTestId("generated-image-download-button"));
    await waitFor(() =>
      expect(mockDownloadImage).toHaveBeenCalledWith(SRC, "image.png")
    );
  });

  it("hands the picture to the host's saveImage when there is one", async () => {
    const saveImage = vi.fn(() => Promise.resolve());
    mockFile = { saveImage };
    render(<GeneratedImage src={SRC} />);
    fireEvent.click(screen.getByTestId("generated-image-open-button"));
    fireEvent.click(screen.getByTestId("image-viewer-download-button"));
    await waitFor(() =>
      expect(saveImage).toHaveBeenCalledWith(SRC, "image.png")
    );
    expect(mockDownloadImage).not.toHaveBeenCalled();
  });

  it("saves nothing from a source that is not a picture's", async () => {
    // An image delta from a hostile OpenAI-compatible endpoint.
    const saveImage = vi.fn(() => Promise.resolve());
    const hostile = "javascript:alert(document.cookie)";
    render(<GeneratedImage src={hostile} />);
    fireEvent.click(screen.getByTestId("generated-image-download-button"));
    mockFile = { saveImage };
    const { unmount } = render(<GeneratedImage src={hostile} />);
    fireEvent.click(
      screen.getAllByTestId("generated-image-download-button")[1]
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(mockDownloadImage).not.toHaveBeenCalled();
    expect(saveImage).not.toHaveBeenCalled();
    unmount();
  });

  it("swallows a failed host save", async () => {
    const saveImage = vi.fn(() => Promise.reject(new Error("denied")));
    mockFile = { saveImage };
    render(<GeneratedImage src={SRC} />);
    fireEvent.click(screen.getByTestId("generated-image-download-button"));
    await waitFor(() => expect(saveImage).toHaveBeenCalled());
  });

  it("caps the height only when given a cap", () => {
    const { unmount } = render(
      <GeneratedImage src={SRC} maxHeightVar="--cap" />
    );
    expect(screen.getByTestId("generated-image-image").style.maxHeight).toBe(
      "var(--cap)"
    );
    unmount();
    render(<GeneratedImage src={SRC} />);
    expect(screen.getByTestId("generated-image-image").style.maxHeight).toBe(
      ""
    );
  });
});
