// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type React from "react";

vi.mock("../../../providers/ThemeProvider", () => ({
  useTheme: () => ({ portalContainer: null }),
}));

const mockUseWidgetConfig = vi.fn(() => ({}) as Record<string, unknown>);

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => mockUseWidgetConfig(),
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

import { ImageViewer } from "../index";

const SRC = "data:image/png;base64,abc";

const Harness = ({ onParentClick }: { onParentClick?: () => void }) => {
  const [open, setOpen] = useState(true);
  return (
    <div onClick={onParentClick}>
      <span data-testid="state">{open ? "open" : "closed"}</span>
      <ImageViewer
        src={SRC}
        title="photo.png"
        open={open}
        onOpenChange={setOpen}
      />
    </div>
  );
};

describe("ImageViewer", () => {
  beforeEach(() => {
    mockUseWidgetConfig.mockReturnValue({});
  });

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
    fireEvent.click(screen.getByTestId("image-viewer"));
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

  it("covers only the portal container when dialogs are fullscreen", () => {
    mockUseWidgetConfig.mockReturnValue({ isDialogFullscreen: true });
    render(<Harness />);
    expect(screen.getByTestId("image-viewer").className).toContain("absolute");
  });
});
