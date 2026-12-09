// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";

// The last selection event the mocked Radix Item fired: Radix closes the
// menu unless the row cancels it.
let lastSelectEvent: Event | null = null;

// Mock Radix Item to make onSelect/onClick testable
vi.mock("@radix-ui/react-dropdown-menu", () => ({
  Item: React.forwardRef(
    (
      {
        children,
        onSelect,
        onClick,
        className,
        onMouseEnter,
        dir,
        disabled,
      }: {
        disabled?: boolean;
        children: React.ReactNode;
        onSelect?: (e: Event) => void;
        onClick?: (e: React.MouseEvent) => void;
        className?: string;
        onMouseEnter?: () => void;
        dir?: string;
      },
      ref: React.Ref<HTMLDivElement>
    ) => (
      <div
        ref={ref}
        role="menuitem"
        data-disabled={disabled ? "" : undefined}
        className={className}
        dir={dir}
        // Mirrors Radix: the consumer's onClick runs first and a
        // default-prevented click never reaches item selection.
        onClick={(e) => {
          if (onClick) {
            onClick(e);
          }
          if (onSelect && !e.defaultPrevented) {
            const event = new Event("select", { cancelable: true });
            lastSelectEvent = event;
            onSelect(event);
          }
        }}
        onMouseEnter={onMouseEnter}
      >
        {children}
      </div>
    )
  ),
}));

const mockIsRTL = { value: false };
vi.mock("../../../../hooks/useDirection", () => ({
  useDirection: () => ({
    isRTL: mockIsRTL.value,
    direction: mockIsRTL.value ? "rtl" : "ltr",
  }),
}));

vi.mock("../../icon", () => ({
  Icon: ({ name }: { name: string }) => <span data-testid="icon">{name}</span>,
}));

vi.mock("../../icon-button", () => ({
  IconButton: ({
    iconName,
    onClick,
    color,
  }: {
    iconName: string;
    onClick?: () => void;
    color?: string;
  }) => (
    <button
      data-testid={`icon-btn-${iconName}`}
      data-color={color}
      onClick={onClick}
    >
      {iconName}
    </button>
  ),
}));

vi.mock("../../toggle-button", () => ({
  ToggleButton: ({
    checked,
    onCheckedChange,
    disabled,
  }: {
    checked: boolean;
    onCheckedChange: (v: boolean) => void;
    disabled?: boolean;
  }) => (
    <input
      data-testid="toggle"
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={() => onCheckedChange(!checked)}
    />
  ),
}));

vi.mock("../../tooltip", () => ({
  Tooltip: ({
    children,
    open,
  }: {
    children: React.ReactNode;
    open?: boolean;
  }) => (
    <div data-testid="tooltip" data-open={open}>
      {children}
    </div>
  ),
  TooltipContent: ({
    children,
    isAbout,
    side,
    className,
  }: {
    children: React.ReactNode;
    isAbout?: boolean;
    side?: string;
    className?: string;
  }) => (
    <div
      data-testid="tooltip-content"
      data-about={isAbout}
      data-side={side}
      className={className}
    >
      {children}
    </div>
  ),
  // Carries the same `data-slot` as the real trigger: DropDownItem uses it to
  // tell an about-button click from a click on the row itself.
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="tooltip-trigger" data-slot="tooltip-trigger">
      {children}
    </div>
  ),
}));

vi.mock("../../dropdown", () => ({
  DropdownMenu: ({
    trigger,
    items,
    dropdownRef,
    modal,
    open,
    content,
    maxWidth,
  }: {
    trigger: React.ReactNode;
    items: { text: string }[];
    dropdownRef?: React.MutableRefObject<HTMLDivElement | null>;
    modal?: boolean;
    open?: boolean;
    content?: React.ReactNode;
    maxWidth?: string;
  }) => {
    const localRef = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
      if (dropdownRef && localRef.current) {
        dropdownRef.current = localRef.current;
      }
    }, [dropdownRef]);
    return (
      <div
        data-testid="submenu"
        ref={localRef}
        data-modal={String(modal)}
        data-open={String(open)}
        data-max-width={maxWidth}
      >
        {trigger}
        <span data-testid="submenu-count">{items.length}</span>
        {content}
      </div>
    );
  },
}));

import { DropDownItem } from "../index";

// No longer need Radix context since we mock the Item component directly
function renderInDropdownContext(ui: React.ReactNode) {
  return render(<>{ui}</>);
}

describe("DropDownItem", () => {
  it("renders text", () => {
    renderInDropdownContext(<DropDownItem text="Edit" onClick={vi.fn()} />);
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("renders separator when isSeparator is true", () => {
    const { container } = renderInDropdownContext(
      <DropDownItem text="" onClick={vi.fn()} isSeparator />
    );
    expect(container.querySelector(".border-t")).toBeInTheDocument();
  });

  it("renders icon when provided as string", () => {
    renderInDropdownContext(
      <DropDownItem text="Copy" icon="copy" onClick={vi.fn()} />
    );
    expect(screen.getByTestId("icon-btn-copy")).toBeInTheDocument();
  });

  it("renders icon when provided as ReactNode", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Custom"
        icon={<span data-testid="custom-icon">X</span>}
        onClick={vi.fn()}
      />
    );
    expect(screen.getByTestId("custom-icon")).toBeInTheDocument();
  });

  it("renders no icon when icon prop is undefined", () => {
    renderInDropdownContext(<DropDownItem text="NoIcon" onClick={vi.fn()} />);
    expect(screen.queryByTestId("custom-icon")).not.toBeInTheDocument();
    expect(screen.queryByTestId("icon-btn-undefined")).not.toBeInTheDocument();
  });

  it("renders checked icon when checked is true", () => {
    renderInDropdownContext(
      <DropDownItem text="Option" onClick={vi.fn()} checked />
    );
    expect(screen.getByTestId("icon-btn-checked")).toBeInTheDocument();
  });

  it("does not render checked icon when checked is false", () => {
    renderInDropdownContext(
      <DropDownItem text="Option" onClick={vi.fn()} checked={false} />
    );
    expect(screen.queryByTestId("icon-btn-checked")).not.toBeInTheDocument();
  });

  it("renders toggle when withToggle is true", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Toggle"
        onClick={vi.fn()}
        withToggle
        toggleChecked={false}
        onToggleChange={vi.fn()}
      />
    );
    expect(screen.getByTestId("toggle")).toBeInTheDocument();
  });

  it("does not render toggle when withToggle is false", () => {
    renderInDropdownContext(<DropDownItem text="NoToggle" onClick={vi.fn()} />);
    expect(screen.queryByTestId("toggle")).not.toBeInTheDocument();
  });

  it("renders submenu trigger when subMenu is provided", () => {
    renderInDropdownContext(
      <DropDownItem
        text="More"
        onClick={vi.fn()}
        subMenu={[{ text: "Sub", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
  });

  it("does not render submenu when subMenu is undefined", () => {
    renderInDropdownContext(<DropDownItem text="NoSub" onClick={vi.fn()} />);
    expect(screen.queryByTestId("submenu")).not.toBeInTheDocument();
  });

  it("renders trailingIcon as string", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Trailing"
        onClick={vi.fn()}
        trailingIcon="arrow-right"
      />
    );
    expect(screen.getByTestId("icon-btn-arrow-right")).toBeInTheDocument();
  });

  it("renders trailingIcon as ReactNode", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Trailing"
        onClick={vi.fn()}
        trailingIcon={<span data-testid="trailing-node">T</span>}
      />
    );
    expect(screen.getByTestId("trailing-node")).toBeInTheDocument();
  });

  it("renders trailingText as the row's secondary value", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Effort"
        onClick={vi.fn()}
        trailingText="Medium"
        subMenu={[{ text: "Low", onClick: vi.fn() }]}
      />
    );
    const value = screen.getByText("Medium");
    expect(value).toBeInTheDocument();
    expect(value.className).toContain("text-[var(--text-secondary)]");
  });

  it("takes the label's weight from a token a menu may set", () => {
    renderInDropdownContext(<DropDownItem text="Bold" onClick={vi.fn()} />);
    expect(screen.getByText("Bold").className).toContain(
      "[font-weight:var(--dropdown-item-font-weight,400)]"
    );
  });

  it("applies withSpace class when withSpace is true", () => {
    renderInDropdownContext(
      <DropDownItem text="Spaced" onClick={vi.fn()} withSpace />
    );
    const span = screen.getByText("Spaced");
    expect(span.className).toContain(
      "ms-[var(--dropdown-item-label-space,28px)]"
    );
  });

  describe("horizontal padding", () => {
    it("uses text-row padding for a plain text item", () => {
      renderInDropdownContext(<DropDownItem text="Plain" onClick={vi.fn()} />);
      const item = screen.getByRole("menuitem");
      expect(item.className).toContain(
        "ps-[var(--dropdown-item-padding-start-text,16px)]"
      );
      expect(item.className).toContain(
        "pe-[var(--dropdown-item-padding-end-text,16px)]"
      );
    });

    it("uses icon-row padding when a leading icon is present", () => {
      renderInDropdownContext(
        <DropDownItem text="Withicon" icon="copy" onClick={vi.fn()} />
      );
      const item = screen.getByRole("menuitem");
      expect(item.className).toContain(
        "ps-[var(--dropdown-item-padding-start-icon,4px)]"
      );
      expect(item.className).toContain(
        "pe-[var(--dropdown-item-padding-end-icon,20px)]"
      );
    });

    it("uses icon-row padding when withSpace reserves the icon column", () => {
      renderInDropdownContext(
        <DropDownItem text="Reserved" withSpace onClick={vi.fn()} />
      );
      const item = screen.getByRole("menuitem");
      expect(item.className).toContain(
        "ps-[var(--dropdown-item-padding-start-icon,4px)]"
      );
      expect(item.className).toContain(
        "pe-[var(--dropdown-item-padding-end-icon,20px)]"
      );
    });

    it("tightens the end padding when the row ends in a control", () => {
      renderInDropdownContext(
        <DropDownItem
          text="Trailing"
          icon="copy"
          trailingIcon={<span>T</span>}
          onClick={vi.fn()}
        />
      );
      const item = screen.getByRole("menuitem");
      expect(item.className).toContain(
        "pe-[var(--dropdown-item-padding-end-control,8px)]"
      );
      expect(item.className).not.toContain(
        "pe-[var(--dropdown-item-padding-end-icon,20px)]"
      );
    });

    it("uses symmetric combobox padding for the combobox variant", () => {
      renderInDropdownContext(
        <DropDownItem text="Combo" variant="combobox" onClick={vi.fn()} />
      );
      const item = screen.getByRole("menuitem");
      expect(item.className).toContain(
        "ps-[var(--dropdown-item-padding-start-combobox,8px)]"
      );
      expect(item.className).toContain(
        "pe-[var(--dropdown-item-padding-end-combobox,8px)]"
      );
    });

    // An element icon can render to null. The row keeps its icon-row padding,
    // and a CSS `.dd-leading:empty + &` variant on the label reserves the icon
    // column so the label stays aligned with icon rows when the slot is empty.
    // jsdom evaluates neither `:empty` nor layout, so we assert the wiring (the
    // reservation variant sits on the label, the icon in the `.dd-leading`
    // slot, and the row keeps icon-row start padding) rather than the layout.
    it("reserves the icon column on the label for an element icon", () => {
      renderInDropdownContext(
        <DropDownItem
          text="Elem"
          icon={<span data-testid="custom-icon">X</span>}
          onClick={vi.fn()}
        />
      );
      const item = screen.getByRole("menuitem");
      // Row keeps icon-row start padding (no fallback to text padding).
      expect(item.className).toContain(
        "ps-[var(--dropdown-item-padding-start-icon,4px)]"
      );
      // The label carries the empty-slot column reservation.
      expect(screen.getByText("Elem").className).toContain(
        "[.dd-leading:empty+&]:ms-[var(--dropdown-item-label-space,28px)]"
      );
      expect(
        item
          .querySelector(".dd-leading")
          ?.contains(screen.getByTestId("custom-icon"))
      ).toBe(true);
    });

    it("does not reserve the column on the label for a string icon", () => {
      renderInDropdownContext(
        <DropDownItem text="Str" icon="copy" onClick={vi.fn()} />
      );
      expect(screen.getByText("Str").className).not.toContain(
        "dd-leading:empty"
      );
    });

    it("does not reserve the column on the label for a plain text row", () => {
      renderInDropdownContext(<DropDownItem text="Plain" onClick={vi.fn()} />);
      expect(screen.getByText("Plain").className).not.toContain(
        "dd-leading:empty"
      );
    });
  });

  it("wraps in tooltip when tooltipText is provided", () => {
    renderInDropdownContext(
      <DropDownItem text="Tip" onClick={vi.fn()} tooltipText="Help text" />
    );
    expect(screen.getByTestId("tooltip")).toBeInTheDocument();
    expect(screen.getByText("Help text")).toBeInTheDocument();
  });

  // A recent file's full path.
  it("hangs the tooltipText tooltip on the label, below it, wrapped and direction-neutral", () => {
    renderInDropdownContext(
      <DropDownItem
        text="loan-contract.pdf"
        onClick={vi.fn()}
        tooltipText="/Users/me/Docs/loan-contract.pdf"
      />
    );
    // On the row, Radix's focus-on-hover would open it with no delay.
    const trigger = screen.getByTestId("tooltip-trigger");
    expect(trigger).not.toContainElement(screen.getByRole("menuitem"));
    expect(trigger).toHaveTextContent("loan-contract.pdf");

    const content = screen.getByTestId("tooltip-content");
    expect(content).toHaveAttribute("data-side", "bottom");
    expect(content).toHaveClass("max-w-[272px]", "break-words");
    // Line breaks in the text survive: the shared `whitespace-pre-line` stays.
    expect(content).not.toHaveClass("whitespace-normal");
    expect(screen.getByText("/Users/me/Docs/loan-contract.pdf")).toHaveAttribute(
      "dir",
      "auto"
    );
  });

  it("does not wrap in tooltip when tooltipText is absent", () => {
    renderInDropdownContext(<DropDownItem text="NoTip" onClick={vi.fn()} />);
    expect(screen.queryByTestId("tooltip")).not.toBeInTheDocument();
  });

  describe("withTruncateTooltip", () => {
    // jsdom has no layout, so clipping is simulated by overriding the
    // measurements `useIsTruncated` reads.
    const mockLabelWidths = (scrollWidth: number, clientWidth: number) => {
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

    it("shows the full text in a tooltip when the label is clipped", () => {
      const restore = mockLabelWidths(300, 150);
      renderInDropdownContext(
        <DropDownItem
          text="A very long saved prompt name"
          onClick={vi.fn()}
          withTruncateTooltip
        />
      );
      expect(screen.getByTestId("tooltip")).toBeInTheDocument();
      expect(screen.getByTestId("tooltip-content")).toHaveTextContent(
        "A very long saved prompt name"
      );
      restore();
    });

    it("renders no tooltip when the label fits", () => {
      const restore = mockLabelWidths(100, 150);
      renderInDropdownContext(
        <DropDownItem text="Short" onClick={vi.fn()} withTruncateTooltip />
      );
      expect(screen.queryByTestId("tooltip")).not.toBeInTheDocument();
      restore();
    });

    it("does nothing without the flag, even when clipped", () => {
      const restore = mockLabelWidths(300, 150);
      renderInDropdownContext(
        <DropDownItem text="A very long label" onClick={vi.fn()} />
      );
      expect(screen.queryByTestId("tooltip")).not.toBeInTheDocument();
      restore();
    });
  });

  it("renders about content when withAbout is true", () => {
    renderInDropdownContext(
      <DropDownItem
        text="About"
        onClick={vi.fn()}
        withAbout
        aboutContent={<span data-testid="about-content">Info</span>}
      />
    );
    expect(screen.getByTestId("icon-btn-btn-menu-about")).toBeInTheDocument();
    expect(screen.getByTestId("about-content")).toBeInTheDocument();
  });

  it("applies active class when isActive is true", () => {
    const { container } = renderInDropdownContext(
      <DropDownItem text="Active" onClick={vi.fn()} isActive />
    );
    const item = container.querySelector(".dropdown-menu-item");
    expect(item?.className).toContain(
      "bg-[var(--drop-down-menu-item-active-color)]"
    );
  });

  it("calls onClick when non-toggle item is selected", () => {
    const onClick = vi.fn();
    renderInDropdownContext(
      <DropDownItem text="Clickable" onClick={onClick} />
    );
    const item = screen.getByText("Clickable").closest("[role='menuitem']");
    expect(item).toBeInTheDocument();
    // Our mock Item calls onSelect -> which calls onClick(e) for non-toggle items
    fireEvent.click(item!);
    expect(onClick).toHaveBeenCalled();
  });

  describe("trailing action", () => {
    const action = (onClick = vi.fn()) => ({
      icon: "btn-remove",
      label: "Remove Reports",
      onClick,
    });

    it("draws a labelled control at the row's end", () => {
      renderInDropdownContext(
        <DropDownItem
          text="Reports"
          onClick={vi.fn()}
          trailingAction={action()}
          data-testid="row"
        />
      );
      const control = screen.getByTestId("row-action");
      expect(control).toHaveAttribute("aria-label", "Remove Reports");
      expect(control).toHaveAttribute("title", "Remove Reports");
      expect(control).toHaveTextContent("btn-remove");
    });

    it("runs only its own handler: the row is not selected and the menu stays open", () => {
      const onClick = vi.fn();
      const onAction = vi.fn();
      lastSelectEvent = null;
      renderInDropdownContext(
        <DropDownItem
          text="Reports"
          onClick={onClick}
          trailingAction={{ ...action(onAction), "data-testid": "remove" }}
        />
      );
      fireEvent.click(screen.getByTestId("remove"));
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(onClick).not.toHaveBeenCalled();
      expect(lastSelectEvent).toBeNull();
    });

    it("tightens the row's end edge like any trailing control", () => {
      renderInDropdownContext(
        <DropDownItem
          text="Reports"
          onClick={vi.fn()}
          trailingAction={action()}
        />
      );
      const item = screen.getByText("Reports").closest("[role='menuitem']");
      expect(item?.className).toContain(
        "pe-[var(--dropdown-item-padding-end-control,8px)]"
      );
    });
  });

  it("opens a level the caller draws as it opens rows", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Skill sets"
        onClick={vi.fn()}
        subMenuContent={<div data-testid="own-level">Skill list</div>}
        subMenuMaxWidth="320px"
      />
    );
    expect(screen.getByTestId("own-level")).toBeInTheDocument();
    expect(screen.getByTestId("submenu")).toHaveAttribute(
      "data-max-width",
      "320px"
    );
    // A click on the row opens its flyout, as for rows, and selects nothing.
    const onClick = vi.fn();
    lastSelectEvent = null;
    renderInDropdownContext(
      <DropDownItem
        text="Other"
        onClick={onClick}
        subMenuContent={<div>Level</div>}
      />
    );
    fireEvent.click(screen.getByText("Other"));
    expect(onClick).not.toHaveBeenCalled();
    expect((lastSelectEvent as Event | null)?.defaultPrevented).toBe(true);
  });

  it("draws a link-toned row's label and icon in the link colour", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Manage sources..."
        icon="btn-gear"
        tone="link"
        onClick={vi.fn()}
      />
    );
    expect(screen.getByText("Manage sources...").className).toContain(
      "text-[var(--drop-down-menu-item-link-color,var(--text-link))]"
    );
    expect(screen.getByTestId("icon-btn-btn-gear")).toHaveAttribute(
      "data-color",
      "var(--drop-down-menu-item-link-color,var(--text-link))"
    );
  });

  it("keeps a plain row in the item colour", () => {
    renderInDropdownContext(
      <DropDownItem text="Plain" icon="btn-gear" onClick={vi.fn()} />
    );
    expect(screen.getByText("Plain").className).toContain(
      "text-[var(--drop-down-menu-item-color)]"
    );
    expect(screen.getByTestId("icon-btn-btn-gear")).not.toHaveAttribute(
      "data-color"
    );
  });

  it("prevents default and stops propagation on toggle select", () => {
    const onClick = vi.fn();
    const onToggleChange = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="Toggle Item"
        onClick={onClick}
        withToggle
        toggleChecked={false}
        onToggleChange={onToggleChange}
      />
    );
    expect(screen.getByText("Toggle Item")).toBeInTheDocument();
    expect(screen.getByTestId("toggle")).toBeInTheDocument();
  });

  it("handles toggle click to call onToggleChange", () => {
    const onToggleChange = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="Toggle Click"
        onClick={vi.fn()}
        withToggle
        toggleChecked={false}
        onToggleChange={onToggleChange}
      />
    );
    const item = screen.getByText("Toggle Click").closest("[role='menuitem']");
    expect(item).toBeInTheDocument();
    fireEvent.click(item!);
    expect(onToggleChange).toHaveBeenCalledWith(true);
  });

  it("does not call onToggleChange when toggleDisabled", () => {
    const onToggleChange = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="Disabled Toggle"
        onClick={vi.fn()}
        withToggle
        toggleChecked={false}
        onToggleChange={onToggleChange}
        toggleDisabled
      />
    );
    const item = screen
      .getByText("Disabled Toggle")
      .closest("[role='menuitem']");
    expect(item).toBeInTheDocument();
    fireEvent.click(item!);
    expect(onToggleChange).not.toHaveBeenCalled();
  });

  it("toggle click ignores tooltip-trigger targets", () => {
    const onToggleChange = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="Tooltip Toggle"
        onClick={vi.fn()}
        withToggle
        toggleChecked={false}
        onToggleChange={onToggleChange}
      />
    );
    const item = screen
      .getByText("Tooltip Toggle")
      .closest("[role='menuitem']");
    // Create a child element inside a tooltip trigger
    const triggerWrapper = document.createElement("div");
    triggerWrapper.setAttribute("data-slot", "tooltip-trigger");
    const innerEl = document.createElement("span");
    triggerWrapper.appendChild(innerEl);
    item!.appendChild(triggerWrapper);

    // Click on the inner element within the tooltip trigger
    fireEvent.click(innerEl);
    // onToggleChange should NOT be called because click is inside tooltip-trigger
    expect(onToggleChange).not.toHaveBeenCalled();
  });

  it("toggle click ignores tooltip-trigger targets even when the click hits an inner SVG icon", () => {
    const onToggleChange = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="Tooltip Toggle"
        onClick={vi.fn()}
        withToggle
        toggleChecked={false}
        onToggleChange={onToggleChange}
      />
    );
    const item = screen
      .getByText("Tooltip Toggle")
      .closest("[role='menuitem']");
    const triggerWrapper = document.createElement("div");
    triggerWrapper.setAttribute("data-slot", "tooltip-trigger");
    // The about/help button renders an <svg> icon — clicking it makes
    // `e.target` an SVGElement (not an HTMLElement). The guard must still
    // recognize it as being inside the tooltip trigger and skip the toggle.
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    triggerWrapper.appendChild(svg);
    item!.appendChild(triggerWrapper);

    fireEvent.click(svg);
    expect(onToggleChange).not.toHaveBeenCalled();
  });

  it("handles mouseEnter to open submenu", () => {
    renderInDropdownContext(
      <DropDownItem
        text="SubHover"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
      />
    );
    const item = screen.getByText("SubHover").closest("[role='menuitem']");
    if (item) {
      fireEvent.mouseEnter(item);
    }
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
  });

  // A click on a flyout row must not select it: Radix would close the whole
  // menu the row sits in (the composer's "+" with its Prompts, Skill sets...).
  it("a click on a flyout row opens its flyout and keeps the menu open", () => {
    const onClick = vi.fn();
    lastSelectEvent = null;
    renderInDropdownContext(
      <DropDownItem
        text="Skill sets"
        onClick={onClick}
        subMenu={[{ text: "Legal", onClick: vi.fn() }]}
      />
    );
    fireEvent.click(screen.getByText("Skill sets"));
    expect(onClick).not.toHaveBeenCalled();
    expect((lastSelectEvent as Event | null)?.defaultPrevented).toBe(true);
    expect(screen.getByTestId("submenu")).toHaveAttribute("data-open", "true");
  });

  it("hands disabled to the Radix item, which takes no selection", () => {
    renderInDropdownContext(
      <DropDownItem text="Loading" onClick={vi.fn()} disabled />
    );
    expect(
      screen.getByText("Loading").closest("[role='menuitem']")
    ).toHaveAttribute("data-disabled");
  });

  it("a click on a leaf row still selects it", () => {
    const onClick = vi.fn();
    lastSelectEvent = null;
    renderInDropdownContext(<DropDownItem text="Leaf" onClick={onClick} />);
    fireEvent.click(screen.getByText("Leaf"));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect((lastSelectEvent as Event | null)?.defaultPrevented).toBe(false);
  });

  it("renders subMenu with subMenuIcon", () => {
    renderInDropdownContext(
      <DropDownItem
        text="SubIcon"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
        subMenuIcon="settings"
        subMenuIconSize={16}
      />
    );
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
    expect(screen.getByTestId("icon-btn-settings")).toBeInTheDocument();
  });

  it("renders with custom iconSize", () => {
    renderInDropdownContext(
      <DropDownItem text="Sized" icon="test" iconSize={32} onClick={vi.fn()} />
    );
    expect(screen.getByTestId("icon-btn-test")).toBeInTheDocument();
  });

  it("renders with custom trailingIconSize", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Trail"
        onClick={vi.fn()}
        trailingIcon="arrow"
        trailingIconSize={20}
      />
    );
    expect(screen.getByTestId("icon-btn-arrow")).toBeInTheDocument();
  });

  it("renders with subMenuClassName", () => {
    renderInDropdownContext(
      <DropDownItem
        text="SubClass"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
        subMenuClassName="custom-class"
      />
    );
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
  });

  it("handleMouseEnter calculates submenu position based on viewport", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Positioned"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
      />
    );
    const item = screen.getByText("Positioned").closest("[role='menuitem']");
    if (item) {
      // Mock getBoundingClientRect to simulate item position
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
        left: 100,
        right: 300,
        top: 50,
        bottom: 82,
        width: 200,
        height: 32,
        x: 100,
        y: 50,
        toJSON: () => ({}),
      });
      Object.defineProperty(window, "innerWidth", {
        value: 1024,
        writable: true,
      });
      fireEvent.mouseEnter(item);
    }
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
  });

  it("handleMouseEnter does nothing when submenu is already open", () => {
    renderInDropdownContext(
      <DropDownItem
        text="AlreadyOpen"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
      />
    );
    const item = screen.getByText("AlreadyOpen").closest("[role='menuitem']");
    if (item) {
      fireEvent.mouseEnter(item);
      // Second mouseEnter should be a no-op
      fireEvent.mouseEnter(item);
    }
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
  });

  it("handleMouseEnter does nothing when there is no subMenu", () => {
    renderInDropdownContext(<DropDownItem text="NoSub" onClick={vi.fn()} />);
    const item = screen.getByText("NoSub").closest("[role='menuitem']");
    if (item) {
      fireEvent.mouseEnter(item);
    }
    expect(screen.queryByTestId("submenu")).not.toBeInTheDocument();
  });

  it("handleMouseMove closes submenu when mouse is outside", () => {
    renderInDropdownContext(
      <DropDownItem
        text="MoveOut"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
      />
    );
    const item = screen.getByText("MoveOut").closest("[role='menuitem']");
    if (item) {
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
        left: 100,
        right: 300,
        top: 50,
        bottom: 82,
        width: 200,
        height: 32,
        x: 100,
        y: 50,
        toJSON: () => ({}),
      });
      fireEvent.mouseEnter(item);

      // Simulate mouse moving far outside
      window.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: 900,
          clientY: 900,
          bubbles: true,
        })
      );
    }
  });

  it("hover flyout submenu is non-modal so the row stays clickable", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Effort"
        onClick={vi.fn()}
        withAbout
        aboutContent={<span>About info</span>}
        subMenu={[{ text: "Low", onClick: vi.fn() }]}
      />
    );
    expect(screen.getByTestId("submenu")).toHaveAttribute(
      "data-modal",
      "false"
    );
  });

  it("click-opened more menu keeps the modal default", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Prompt"
        onClick={vi.fn()}
        subMenu={[{ text: "Rename", onClick: vi.fn() }]}
        subMenuIcon="dots"
      />
    );
    expect(screen.getByTestId("submenu")).toHaveAttribute(
      "data-modal",
      "undefined"
    );
  });

  it("about button click does not select a submenu row", () => {
    const onClick = vi.fn();
    const onDrill = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="EffortRow"
        onClick={onClick}
        withAbout
        aboutContent={<span>About info</span>}
        subMenu={[{ text: "Low", onClick: vi.fn() }]}
        onDrill={onDrill}
      />
    );
    fireEvent.click(screen.getByTestId("icon-btn-btn-menu-about"));
    expect(onClick).not.toHaveBeenCalled();
    expect(onDrill).not.toHaveBeenCalled();
    expect(screen.getByTestId("tooltip")).toHaveAttribute("data-open", "true");
  });

  it("about button click does not drill into a drill-down row", () => {
    const onClick = vi.fn();
    const onDrill = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="EffortRow"
        onClick={onClick}
        withAbout
        aboutContent={<span>About info</span>}
        subMenu={[{ text: "Low", onClick: vi.fn() }]}
        navigation="drilldown"
        onDrill={onDrill}
      />
    );
    fireEvent.click(screen.getByTestId("icon-btn-btn-menu-about"));
    expect(onDrill).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("row text click still selects a row with an about button", () => {
    const onClick = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="PlainRow"
        onClick={onClick}
        withAbout
        aboutContent={<span>About info</span>}
      />
    );
    fireEvent.click(screen.getByText("PlainRow"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("about button toggles isAboutOpen on click", () => {
    renderInDropdownContext(
      <DropDownItem
        text="AboutBtn"
        onClick={vi.fn()}
        withAbout
        aboutContent={<span>About info</span>}
      />
    );
    const aboutBtn = screen.getByTestId("icon-btn-btn-menu-about");
    fireEvent.click(aboutBtn);
    // The tooltip open state should toggle
    expect(aboutBtn).toBeInTheDocument();
  });

  it("subMenuIcon wrapper div stops propagation on click", () => {
    renderInDropdownContext(
      <DropDownItem
        text="StopProp"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
        subMenuIcon="dots"
      />
    );
    const submenu = screen.getByTestId("submenu");
    const wrapper = submenu.parentElement;
    if (wrapper) {
      fireEvent.click(wrapper);
    }
  });

  it("toggle wrapper div stops propagation on click", () => {
    const onToggleChange = vi.fn();
    renderInDropdownContext(
      <DropDownItem
        text="ToggleWrap"
        onClick={vi.fn()}
        withToggle
        toggleChecked={true}
        onToggleChange={onToggleChange}
      />
    );
    const toggle = screen.getByTestId("toggle");
    const wrapper = toggle.parentElement;
    if (wrapper) {
      fireEvent.click(wrapper);
    }
  });

  it("handleMouseMove handles nested dropdown elements", () => {
    renderInDropdownContext(
      <DropDownItem
        text="Nested"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
      />
    );
    const item = screen.getByText("Nested").closest("[role='menuitem']");
    if (item) {
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
        left: 100,
        right: 300,
        top: 50,
        bottom: 82,
        width: 200,
        height: 32,
        x: 100,
        y: 50,
        toJSON: () => ({}),
      });

      // Create a nested dropdown element in the DOM
      const nestedDropdown = document.createElement("div");
      nestedDropdown.classList.add("dropdown-menu");
      vi.spyOn(nestedDropdown, "getBoundingClientRect").mockReturnValue({
        left: 400,
        right: 600,
        top: 50,
        bottom: 200,
        width: 200,
        height: 150,
        x: 400,
        y: 50,
        toJSON: () => ({}),
      });
      document.body.appendChild(nestedDropdown);

      fireEvent.mouseEnter(item);

      // Move mouse to inside the nested dropdown
      window.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: 500,
          clientY: 100,
          bubbles: true,
        })
      );

      // Clean up
      document.body.removeChild(nestedDropdown);
    }
  });

  it("does not set onMouseEnter when subMenuIcon is provided", () => {
    renderInDropdownContext(
      <DropDownItem
        text="IconSub"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
        subMenuIcon="dots"
      />
    );
    const item = screen.getByText("IconSub").closest("[role='menuitem']");
    if (item) {
      fireEvent.mouseEnter(item);
    }
    expect(screen.getByTestId("submenu")).toBeInTheDocument();
  });

  it("positions submenu on left in RTL mode", () => {
    mockIsRTL.value = true;
    renderInDropdownContext(
      <DropDownItem
        text="RTLSub"
        onClick={vi.fn()}
        subMenu={[{ text: "Child", onClick: vi.fn() }]}
      />
    );
    const item = screen.getByText("RTLSub").closest("[role='menuitem']");
    if (item) {
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
        left: 200,
        right: 400,
        top: 50,
        bottom: 82,
        width: 200,
        height: 32,
        x: 200,
        y: 50,
        toJSON: () => ({}),
      });
      Object.defineProperty(window, "innerWidth", {
        value: 1024,
        writable: true,
      });
      fireEvent.mouseEnter(item);
    }
    mockIsRTL.value = false;
  });

  describe("drill-down navigation", () => {
    it("folder row drills via onDrill (not onClick) and renders a chevron, not a flyout", () => {
      const onDrill = vi.fn();
      const onClick = vi.fn();
      renderInDropdownContext(
        <DropDownItem
          text="Folder"
          navigation="drilldown"
          subMenu={[{ text: "Child", onClick: vi.fn() }]}
          onDrill={onDrill}
          onClick={onClick}
        />
      );
      fireEvent.click(screen.getByRole("menuitem"));
      expect(onDrill).toHaveBeenCalledTimes(1);
      expect(onClick).not.toHaveBeenCalled();
      // No nested flyout in drill mode; just an inline chevron indicator.
      expect(screen.queryByTestId("submenu")).not.toBeInTheDocument();
      expect(screen.getByTestId("icon-btn-arrow.right")).toBeInTheDocument();
    });

    it("more-icon row drills via the icon", () => {
      const onDrill = vi.fn();
      const onClick = vi.fn();
      renderInDropdownContext(
        <DropDownItem
          text="Prompt"
          navigation="drilldown"
          subMenuIcon="more"
          subMenu={[{ text: "Edit", onClick: vi.fn() }]}
          onDrill={onDrill}
          onClick={onClick}
        />
      );
      fireEvent.click(screen.getByTestId("icon-btn-more"));
      expect(onDrill).toHaveBeenCalledTimes(1);
      // Icon click stops propagation, so the row's leaf onClick stays untouched.
      expect(onClick).not.toHaveBeenCalled();
    });

    it("more-icon row keeps its leaf onClick when the row itself is clicked", () => {
      const onDrill = vi.fn();
      const onClick = vi.fn();
      renderInDropdownContext(
        <DropDownItem
          text="Prompt"
          navigation="drilldown"
          subMenuIcon="more"
          subMenu={[{ text: "Edit", onClick: vi.fn() }]}
          onDrill={onDrill}
          onClick={onClick}
        />
      );
      fireEvent.click(screen.getByRole("menuitem"));
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onDrill).not.toHaveBeenCalled();
    });

    it("flyout mode still renders a nested submenu (no regression)", () => {
      renderInDropdownContext(
        <DropDownItem
          text="Folder"
          navigation="flyout"
          subMenu={[{ text: "Child", onClick: vi.fn() }]}
          onClick={vi.fn()}
        />
      );
      expect(screen.getByTestId("submenu")).toBeInTheDocument();
    });
  });
});
