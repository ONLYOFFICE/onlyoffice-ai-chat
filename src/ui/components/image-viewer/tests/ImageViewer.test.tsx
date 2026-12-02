// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type React from "react";

vi.mock("../../../providers/ThemeProvider", () => ({
  useTheme: () => ({ portalContainer: null }),
}));

vi.mock("../../icon-button", () => ({
  IconButton: (
    props: React.ComponentProps<"button"> & {
      iconName: string;
      size?: number;
      width?: number;
      height?: number;
      disableHover?: boolean;
    }
  ) => {
    const { iconName, size, width, height, disableHover, ...rest } = props;
    void [iconName, size, width, height, disableHover];
    return <button type="button" {...rest} />;
  },
}));

import { ImageViewer } from "../index";

const SRC = "data:image/png;base64,abc";

const Harness = ({
  onParentClick,
  onDownload,
  contained,
}: {
  onParentClick?: () => void;
  onDownload?: () => void;
  contained?: boolean;
}) => {
  const [open, setOpen] = useState(true);
  return (
    <div onClick={onParentClick}>
      <span data-testid="state">{open ? "open" : "closed"}</span>
      <ImageViewer
        src={SRC}
        title="photo.png"
        open={open}
        onOpenChange={setOpen}
        onDownload={onDownload}
        contained={contained}
      />
    </div>
  );
};

/** Gives every element a fixed layout size; returns the undo. */
const stubLayout = (
  property: "clientWidth" | "clientHeight" | "offsetWidth" | "offsetHeight",
  value: number
) => {
  const prototype = HTMLElement.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, property);
  Object.defineProperty(prototype, property, {
    configurable: true,
    get: () => value,
  });
  return () => {
    if (original) Object.defineProperty(prototype, property, original);
  };
};

const imageTransform = () =>
  (screen.getByTestId("image-viewer-image") as HTMLImageElement).style
    .transform;

describe("ImageViewer", () => {
  it("shows the image full size with the file name as the dialog title", () => {
    render(<Harness />);
    expect(screen.getByTestId("image-viewer-image")).toHaveAttribute(
      "src",
      SRC
    );
    expect(
      screen.getByRole("dialog", { name: "photo.png" })
    ).toBeInTheDocument();
  });

  it("falls back to a generic title when the file name is unknown", () => {
    render(<ImageViewer src={SRC} open onOpenChange={() => undefined} />);
    expect(
      screen.getByRole("dialog", { name: "ImagePreview" })
    ).toBeInTheDocument();
  });

  it("stays open when the image itself is clicked", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("image-viewer-image"));
    expect(screen.getByTestId("state")).toHaveTextContent("open");
  });

  it("closes on a backdrop click without bubbling to the React parent", () => {
    const onParentClick = vi.fn();
    render(<Harness onParentClick={onParentClick} />);
    fireEvent.click(screen.getByTestId("image-viewer-area"));
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it("closes from the close button", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("image-viewer-close-button"));
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });

  it("closes on Escape", () => {
    render(<Harness />);
    fireEvent.keyDown(screen.getByTestId("image-viewer"), { key: "Escape" });
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });

  it("covers the viewport by default", () => {
    render(<Harness />);
    const classes = screen.getByTestId("image-viewer").classList;
    expect(classes).toContain("fixed");
    expect(classes).not.toContain("absolute");
  });

  it("covers only the portal container when contained", () => {
    render(<Harness contained />);
    const classes = screen.getByTestId("image-viewer").classList;
    expect(classes).toContain("absolute");
    expect(classes).not.toContain("fixed");
  });

  it("always has the toolbar", () => {
    render(<Harness />);
    expect(screen.getByTestId("image-viewer-toolbar")).toBeInTheDocument();
  });

  describe("toolbar", () => {
    it("zooms in and out by steps and shows the level", () => {
      render(<Harness />);
      const level = screen.getByTestId("image-viewer-zoom-level");
      expect(level).toHaveTextContent("100%");
      expect(imageTransform()).toContain("scale(1)");

      fireEvent.click(screen.getByTestId("image-viewer-zoom-in-button"));
      expect(level).toHaveTextContent("125%");
      expect(imageTransform()).toContain("scale(1.25)");

      fireEvent.click(screen.getByTestId("image-viewer-zoom-out-button"));
      fireEvent.click(screen.getByTestId("image-viewer-zoom-out-button"));
      expect(level).toHaveTextContent("75%");
    });

    it("marks zoom out inactive at the smallest step and zoom in at the largest", () => {
      render(<Harness />);
      const zoomOut = screen.getByTestId("image-viewer-zoom-out-button");
      const zoomIn = screen.getByTestId("image-viewer-zoom-in-button");
      for (let i = 0; i < 5; i++) fireEvent.click(zoomOut);
      expect(screen.getByTestId("image-viewer-zoom-level")).toHaveTextContent(
        "25%"
      );
      expect(zoomOut).toHaveAttribute("aria-disabled", "true");
      expect(zoomIn).not.toHaveAttribute("aria-disabled");
      for (let i = 0; i < 12; i++) fireEvent.click(zoomIn);
      expect(screen.getByTestId("image-viewer-zoom-level")).toHaveTextContent(
        "500%"
      );
      expect(zoomIn).toHaveAttribute("aria-disabled", "true");
    });

    it("keeps focus on a zoom button that reaches its limit", () => {
      render(<Harness />);
      const zoomIn = screen.getByTestId("image-viewer-zoom-in-button");
      zoomIn.focus();
      for (let i = 0; i < 12; i++) fireEvent.click(zoomIn);
      expect(zoomIn).not.toBeDisabled();
      expect(zoomIn).toHaveFocus();
      expect(screen.getByTestId("image-viewer-zoom-level")).toHaveTextContent(
        "500%"
      );
    });

    it("rotates by quarter turns both ways", () => {
      render(<Harness />);
      fireEvent.click(screen.getByTestId("image-viewer-rotate-right-button"));
      expect(imageTransform()).toContain("rotate(90deg)");
      fireEvent.click(screen.getByTestId("image-viewer-rotate-left-button"));
      fireEvent.click(screen.getByTestId("image-viewer-rotate-left-button"));
      expect(imageTransform()).toContain("rotate(-90deg)");
    });

    it("opens again at 100 % and unrotated", () => {
      const { rerender } = render(
        <ImageViewer src={SRC} open onOpenChange={() => {}} />
      );
      fireEvent.click(screen.getByTestId("image-viewer-zoom-in-button"));
      fireEvent.click(screen.getByTestId("image-viewer-rotate-right-button"));
      expect(imageTransform()).toContain("scale(1.25)");

      rerender(<ImageViewer src={SRC} open={false} onOpenChange={() => {}} />);
      rerender(<ImageViewer src={SRC} open onOpenChange={() => {}} />);
      expect(screen.getByTestId("image-viewer-zoom-level")).toHaveTextContent(
        "100%"
      );
      expect(imageTransform()).toContain("scale(1)");
      expect(imageTransform()).toContain("rotate(0deg)");
    });

    it("pans a zoomed picture by dragging without closing the viewer", () => {
      render(<Harness />);
      fireEvent.click(screen.getByTestId("image-viewer-zoom-in-button"));
      const image = screen.getByTestId("image-viewer-image");
      fireEvent.pointerDown(image, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(image, { clientX: 40, clientY: 30 });
      fireEvent.pointerUp(image, { clientX: 40, clientY: 30 });
      // A release outside the picture fires its click on the backdrop.
      fireEvent.click(screen.getByTestId("image-viewer-area"));
      expect(imageTransform()).toContain("translate(30px, 20px)");
      expect(screen.getByTestId("state")).toHaveTextContent("open");
    });

    it("stops a pan at the picture's edge", () => {
      // A 1000 x 600 area with no padding and a 400 x 300 picture: at
      // 200 % the picture is 800 x 600, so it may move 100 px sideways
      // and not at all up or down.
      const restore = [
        stubLayout("clientWidth", 1000),
        stubLayout("clientHeight", 600),
        stubLayout("offsetWidth", 400),
        stubLayout("offsetHeight", 300),
      ];
      try {
        render(<Harness />);
        const zoomIn = screen.getByTestId("image-viewer-zoom-in-button");
        for (let i = 0; i < 3; i++) fireEvent.click(zoomIn);
        expect(screen.getByTestId("image-viewer-zoom-level")).toHaveTextContent(
          "200%"
        );
        const image = screen.getByTestId("image-viewer-image");
        fireEvent.pointerDown(image, { button: 0, clientX: 0, clientY: 0 });
        fireEvent.pointerMove(image, { clientX: 500, clientY: 500 });
        expect(imageTransform()).toContain("translate(100px, 0px)");
      } finally {
        restore.forEach((undo) => undo());
      }
    });

    it("does not pan at the fitted size", () => {
      render(<Harness />);
      const image = screen.getByTestId("image-viewer-image");
      fireEvent.pointerDown(image, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(image, { clientX: 40, clientY: 30 });
      expect(imageTransform()).toContain("translate(0px, 0px)");
    });

    it("downloads from the toolbar without closing or bubbling", () => {
      const onDownload = vi.fn();
      const onParentClick = vi.fn();
      render(<Harness onDownload={onDownload} onParentClick={onParentClick} />);
      fireEvent.click(screen.getByTestId("image-viewer-download-button"));
      expect(onDownload).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("state")).toHaveTextContent("open");
      expect(onParentClick).not.toHaveBeenCalled();
    });

    it("leaves the download button out without onDownload", () => {
      render(<Harness />);
      expect(screen.queryByTestId("image-viewer-download-button")).toBeNull();
    });
  });
});
