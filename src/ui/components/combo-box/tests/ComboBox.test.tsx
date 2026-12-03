// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../../../hooks/useDirection", () => ({
  useDirection: () => ({ isRTL: false, direction: "ltr" }),
}));

vi.mock("../../icon", () => ({
  Icon: ({ name, className }: { name: string; className?: string }) => (
    <span data-testid="icon" className={className}>
      {name}
    </span>
  ),
}));

vi.mock("../../icon-button", () => ({
  IconButton: ({ iconName }: { iconName: string }) => (
    <button data-testid={`icon-btn-${iconName}`}>{iconName}</button>
  ),
}));

vi.mock("../../toggle-button", () => ({
  ToggleButton: () => <div data-testid="toggle" />,
}));

vi.mock("../../tooltip", () => ({
  Tooltip: ({
    children,
    open,
  }: {
    children: React.ReactNode;
    open?: boolean;
  }) => (
    <div data-testid="tooltip" data-open={String(open)}>
      {children}
    </div>
  ),
  TooltipContent: ({
    children,
    "data-testid": testId,
  }: {
    children: React.ReactNode;
    "data-testid"?: string;
  }) => <div data-testid={testId ?? "tooltip-content"}>{children}</div>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

// Mock DropdownMenu that invokes onOpenChange to exercise the isOpen state
let lastDropdownProps: Record<string, unknown> = {};
vi.mock("../../dropdown", () => ({
  DropdownMenu: (
    props: {
      trigger: React.ReactNode;
      onOpenChange?: (value: boolean) => void;
    } & Record<string, unknown>
  ) => (
    <div data-testid="dropdown-menu">
      <div
        data-testid="dropdown-trigger-wrapper"
        onClick={() => {
          lastDropdownProps = props;
          props.onOpenChange?.(true);
        }}
        ref={() => {
          lastDropdownProps = props;
        }}
      >
        {props.trigger}
      </div>
    </div>
  ),
}));

import { ComboBox } from "../index";
import type { DropDownItemProps } from "../../dropdown-item/DropDownItem.types";

describe("ComboBox", () => {
  it("renders placeholder when no value", () => {
    render(
      <ComboBox
        placeholder="Select..."
        items={[{ text: "Option 1", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByText("Select...")).toBeInTheDocument();
  });

  it("renders value when provided", () => {
    render(
      <ComboBox
        value="Option 1"
        items={[{ text: "Option 1", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByText("Option 1")).toBeInTheDocument();
  });

  it("renders the suffix right after the value, which shrinks first", () => {
    render(
      <ComboBox
        value="Option 1"
        valueSuffix="Low"
        items={[{ text: "Option 1", onClick: vi.fn() }]}
      />
    );
    const suffix = screen.getByTestId("combo-box-value-suffix");
    expect(suffix).toHaveTextContent("Low");
    // Both can truncate, so the trigger never outgrows its container.
    expect(suffix).toHaveClass("min-w-0", "truncate");
    expect(suffix).not.toHaveClass("shrink-[9999]");
    const valueSpan = suffix.previousElementSibling;
    expect(valueSpan).toHaveTextContent("Option 1");
    expect(valueSpan).toHaveClass("min-w-0", "truncate", "shrink-[9999]");
  });

  it("leaves the value's shrink alone without a suffix", () => {
    render(
      <ComboBox
        value="Option 1"
        items={[{ text: "Option 1", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByText("Option 1")).not.toHaveClass("shrink-[9999]");
  });

  it("renders a caption before the value, which keeps its width", () => {
    render(
      <ComboBox
        value="Date added"
        valuePrefix="Sort:"
        items={[{ text: "Date added", onClick: vi.fn() }]}
      />
    );
    const prefix = screen.getByTestId("combo-box-value-prefix");
    expect(prefix).toHaveTextContent("Sort:");
    expect(prefix).toHaveClass("shrink-0", "whitespace-nowrap");
    // The value sits by the caption rather than mid-trigger.
    const valueSpan = prefix.nextElementSibling;
    expect(valueSpan).toHaveTextContent("Date added");
    expect(valueSpan).toHaveClass("me-auto");
  });

  it("renders no caption without valuePrefix", () => {
    render(
      <ComboBox
        value="Option 1"
        items={[{ text: "Option 1", onClick: vi.fn() }]}
      />
    );
    expect(screen.queryByTestId("combo-box-value-prefix")).toBeNull();
    expect(screen.getByText("Option 1")).not.toHaveClass("me-auto");
  });

  it("omits the suffix while showing the placeholder", () => {
    render(
      <ComboBox
        placeholder="Select..."
        valueSuffix="Low"
        items={[{ text: "Option 1", onClick: vi.fn() }]}
      />
    );
    expect(screen.queryByTestId("combo-box-value-suffix")).toBeNull();
  });

  it("renders arrow icon", () => {
    render(<ComboBox items={[{ text: "A", onClick: vi.fn() }]} />);
    expect(screen.getByTestId("icon")).toHaveTextContent("arrow");
  });

  it("applies data-testid", () => {
    render(
      <ComboBox
        data-testid="my-combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByTestId("my-combo")).toBeInTheDocument();
  });

  it("applies disabled styles when disabled", () => {
    render(
      <ComboBox
        disabled
        data-testid="combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByTestId("combo")).toHaveClass("cursor-not-allowed");
  });

  it("applies disabled styles when items is empty", () => {
    render(<ComboBox data-testid="combo" items={[]} />);
    expect(screen.getByTestId("combo")).toHaveClass("cursor-not-allowed");
  });

  it("applies error border via inline style when isError is true", () => {
    render(
      <ComboBox
        isError
        data-testid="combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    const trigger = screen.getByTestId("combo");
    expect(trigger.style.borderColor).toBe("var(--border-error)");
  });

  it("does not apply error border when isError is false", () => {
    render(
      <ComboBox data-testid="combo" items={[{ text: "A", onClick: vi.fn() }]} />
    );
    const trigger = screen.getByTestId("combo");
    expect(trigger.style.borderColor).toBe("");
  });

  it("applies custom className", () => {
    render(
      <ComboBox
        className="custom-class"
        data-testid="combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByTestId("combo")).toHaveClass("custom-class");
  });

  it("renders text in placeholder color when disabled", () => {
    render(
      <ComboBox
        disabled
        placeholder="Pick one"
        data-testid="combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    const span = screen.getByText("Pick one");
    expect(span.className).toContain("placeholder");
  });

  it("renders value text in normal color when value provided", () => {
    render(
      <ComboBox
        value="Hello"
        data-testid="combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    const span = screen.getByText("Hello");
    expect(span.className).toContain("input-color");
  });

  it('renders the value span with dir="auto" so LTR text truncates at its own end', () => {
    render(
      <ComboBox
        value="OpenRouter - openai/gpt-5.2"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    const span = screen.getByText("OpenRouter - openai/gpt-5.2");
    expect(span).toHaveClass("truncate");
    expect(span.getAttribute("dir")).toBe("auto");
  });

  it("applies open state styles when dropdown is opened", async () => {
    const { fireEvent } = await import("@testing-library/react");
    render(
      <ComboBox data-testid="combo" items={[{ text: "A", onClick: vi.fn() }]} />
    );
    // Click the trigger wrapper to invoke onOpenChange(true)
    fireEvent.click(screen.getByTestId("dropdown-trigger-wrapper"));
    // After opening, the combo should have the active border class
    const combo = screen.getByTestId("combo");
    expect(combo).toHaveClass("border");
  });

  it("applies pointer-events-none and opacity-50 when disabled", () => {
    render(
      <ComboBox
        disabled
        data-testid="combo"
        items={[{ text: "A", onClick: vi.fn() }]}
      />
    );
    const combo = screen.getByTestId("combo");
    expect(combo).toHaveClass("pointer-events-none");
    expect(combo).toHaveClass("opacity-50");
  });

  describe("footerItems", () => {
    it("passes footer rows through to the dropdown untouched", () => {
      const footer = [{ text: "Effort", onClick: vi.fn() }];
      render(
        <ComboBox
          data-testid="combo"
          items={[{ text: "A", onClick: vi.fn() }]}
          footerItems={footer}
        />
      );
      expect(lastDropdownProps.footerItems).toBe(footer);
    });

    it("is not disabled when only footer rows exist", () => {
      render(
        <ComboBox
          data-testid="combo"
          items={[]}
          footerItems={[{ text: "Effort", onClick: vi.fn() }]}
        />
      );
      expect(screen.getByTestId("combo").className).not.toContain(
        "pointer-events-none"
      );
    });

    it("is disabled with neither items nor footer rows", () => {
      render(<ComboBox data-testid="combo" items={[]} footerItems={[]} />);
      expect(screen.getByTestId("combo").className).toContain(
        "pointer-events-none"
      );
    });
  });

  describe("full-text tooltips for clipped labels", () => {
    // jsdom has no layout, so clipping is simulated by overriding the
    // measurements `useIsTruncated` reads.
    const mockWidths = (scrollWidth: number, clientWidth: number) => {
      const scroll = vi
        .spyOn(HTMLElement.prototype, "scrollWidth", "get")
        .mockReturnValue(scrollWidth);
      const client = vi
        .spyOn(HTMLElement.prototype, "clientWidth", "get")
        .mockReturnValue(clientWidth);
      return () => {
        scroll.mockRestore();
        client.mockRestore();
      };
    };

    const longName = "deepseek/deepseek-v4-0324-instruct-long-context";

    it("shows the full value in a tooltip when the value is clipped", () => {
      const restore = mockWidths(300, 150);
      render(
        <ComboBox
          data-testid="combo"
          value={longName}
          items={[{ text: longName, onClick: vi.fn() }]}
        />
      );
      expect(screen.getByTestId("combo-value-tooltip")).toHaveTextContent(
        longName
      );
      restore();
    });

    it("renders no value tooltip when the value fits", () => {
      const restore = mockWidths(100, 150);
      render(
        <ComboBox
          data-testid="combo"
          value="short-model"
          items={[{ text: "short-model", onClick: vi.fn() }]}
        />
      );
      expect(screen.queryByTestId("combo-value-tooltip")).toBeNull();
      restore();
    });

    it("renders no tooltip for a clipped placeholder", () => {
      const restore = mockWidths(300, 150);
      render(
        <ComboBox
          data-testid="combo"
          placeholder="A very long placeholder"
          items={[{ text: "A", onClick: vi.fn() }]}
        />
      );
      expect(screen.queryByTestId("combo-value-tooltip")).toBeNull();
      restore();
    });

    it("holds the value tooltip shut while the panel is open", () => {
      const restore = mockWidths(300, 150);
      render(
        <ComboBox
          data-testid="combo"
          value={longName}
          items={[{ text: longName, onClick: vi.fn() }]}
        />
      );
      expect(screen.getByTestId("tooltip")).toHaveAttribute(
        "data-open",
        "undefined"
      );
      fireEvent.click(screen.getByTestId("dropdown-trigger-wrapper"));
      expect(screen.getByTestId("tooltip")).toHaveAttribute(
        "data-open",
        "false"
      );
      restore();
    });

    it("asks every row for a truncation tooltip unless it opts out", () => {
      render(
        <ComboBox
          items={[
            { text: "A", onClick: vi.fn() },
            { text: "B", onClick: vi.fn(), withTruncateTooltip: false },
          ]}
        />
      );
      const items = lastDropdownProps.items as DropDownItemProps[];
      expect(items.map((i) => i.withTruncateTooltip)).toEqual([true, false]);
    });
  });
});
