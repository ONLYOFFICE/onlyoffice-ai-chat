// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../../../hooks/useDirection", () => ({
  useDirection: () => ({ isRTL: false, direction: "ltr" }),
}));

// Forward the props Radix's Trigger slots in (`id` among them): a flyout is
// labelled by its trigger's id, which is how a row tells its own nested
// flyouts from a sibling row's.
vi.mock("../../icon-button", () => ({
  IconButton: ({
    iconName,
    insideElement: _insideElement,
    isStroke: _isStroke,
    disableHover: _disableHover,
    ...rest
  }: {
    iconName: string;
    insideElement?: boolean;
    isStroke?: boolean;
    disableHover?: boolean;
  } & React.ComponentProps<"button">) => (
    <button {...rest}>{iconName}</button>
  ),
}));

import { DropdownMenu } from "../index";

// jsdom lays nothing out, so every element measures as an empty box at the
// origin; give the named elements real boxes and keep the pointer away from
// the origin so only they can contain it.
const mockRects = (rects: Record<string, Partial<DOMRect>>) =>
  vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      const rect = rects[this.getAttribute("data-testid") ?? ""] ?? {};
      return {
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
        ...rect,
      } as DOMRect;
    });

const moveTo = (clientX: number, clientY: number) =>
  act(() => {
    window.dispatchEvent(new MouseEvent("mousemove", { clientX, clientY }));
  });

const leaf = (text: string) => ({ text, onClick: vi.fn() });

beforeAll(() => {
  // Radix positions the hint popover with ResizeObserver, absent in jsdom.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DropdownMenu hover flyouts", () => {
  it("closes a row's flyout once the pointer is in a sibling row's flyout", () => {
    render(
      <DropdownMenu
        trigger={<button>Open</button>}
        open={true}
        items={[
          {
            text: "Effort",
            onClick: vi.fn(),
            "data-testid": "effort",
            subMenu: [leaf("Low"), leaf("High")],
          },
          {
            text: "Permissions",
            onClick: vi.fn(),
            "data-testid": "perms",
            subMenu: [leaf("Ask"), leaf("Allow")],
          },
        ]}
      />
    );

    fireEvent.mouseEnter(screen.getByTestId("effort"));
    expect(screen.getByTestId("effort-submenu")).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId("perms"));
    expect(screen.getByTestId("perms-submenu")).toBeInTheDocument();

    mockRects({
      "perms-submenu": { left: 400, right: 600, top: 400, bottom: 600 },
    });
    moveTo(500, 500);

    expect(screen.queryByTestId("effort-submenu")).not.toBeInTheDocument();
    expect(screen.getByTestId("perms-submenu")).toBeInTheDocument();
  });

  it("keeps a row's flyout open while the pointer is in its own nested flyout", () => {
    render(
      <DropdownMenu
        trigger={<button>Open</button>}
        open={true}
        items={[
          {
            text: "Tools",
            onClick: vi.fn(),
            "data-testid": "tools",
            subMenu: [
              {
                text: "Server",
                onClick: vi.fn(),
                "data-testid": "server",
                subMenu: [leaf("Enable")],
              },
            ],
          },
        ]}
      />
    );

    fireEvent.mouseEnter(screen.getByTestId("tools"));
    fireEvent.mouseEnter(screen.getByTestId("server"));
    expect(screen.getByTestId("server-submenu")).toBeInTheDocument();

    mockRects({
      "server-submenu": { left: 400, right: 600, top: 400, bottom: 600 },
    });
    moveTo(500, 500);

    expect(screen.getByTestId("tools-submenu")).toBeInTheDocument();
    expect(screen.getByTestId("server-submenu")).toBeInTheDocument();
  });

  it("keeps a row's flyout open while the pointer is in an option's open hint", () => {
    render(
      <DropdownMenu
        trigger={<button>Open</button>}
        open={true}
        items={[
          {
            text: "Permissions",
            onClick: vi.fn(),
            "data-testid": "perms",
            subMenu: [
              leaf("Ask"),
              {
                text: "Auto",
                onClick: vi.fn(),
                "data-testid": "auto",
                withAbout: true,
                aboutContent: <button>Read more</button>,
              },
            ],
          },
        ]}
      />
    );

    fireEvent.mouseEnter(screen.getByTestId("perms"));
    fireEvent.click(screen.getByTestId("auto-help-button"));
    expect(screen.getByTestId("auto-help-button-content")).toBeInTheDocument();

    // The hint is portaled outside the flyout, so only its own box holds
    // the pointer here.
    mockRects({
      "auto-help-button-content": {
        left: 400,
        right: 600,
        top: 400,
        bottom: 600,
      },
    });
    moveTo(500, 500);

    expect(screen.getByTestId("perms-submenu")).toBeInTheDocument();
    expect(screen.getByTestId("auto-help-button-content")).toBeInTheDocument();

    moveTo(900, 900);
    expect(screen.queryByTestId("perms-submenu")).not.toBeInTheDocument();
  });
});
