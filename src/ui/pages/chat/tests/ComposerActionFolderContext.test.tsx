// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const mockClearFolderContext = vi.fn();
const mockPick = vi.fn();
let mockSelected: { cloud: string; room: { id: string; name: string } } | null =
  null;
let mockOnPick: (() => void) | undefined;

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({ onPickFolderContext: mockOnPick }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector: (s: Record<string, unknown>) => unknown) =>
      selector({
        selectedFolderContext: mockSelected,
        clearFolderContext: mockClearFolderContext,
      }),
  }),
}));

type MenuItem = { id?: string; onClick?: () => void };
let mockDropdownItems: MenuItem[] = [];
vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    DropdownMenu: ({
      trigger,
      items,
    }: {
      trigger: React.ReactNode;
      items: MenuItem[];
    }) => {
      mockDropdownItems = items;
      return <div data-testid="dropdown-menu">{trigger}</div>;
    },
    IconButton: ({ iconName }: { iconName: string }) => (
      <span data-testid={`icon-btn-${iconName}`} />
    ),
  }),
}));

import { ComposerActionFolderContext } from "../sub-components/ComposerActionFolderContext";

describe("ComposerActionFolderContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelected = null;
    mockOnPick = undefined;
    mockDropdownItems = [];
  });

  it("renders nothing without a folder or a host picker", () => {
    const { container } = render(<ComposerActionFolderContext />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows an empty Context slot that opens the host's picker", () => {
    mockOnPick = mockPick;
    render(<ComposerActionFolderContext />);
    const slot = screen.getByTestId("composer-folder-context-empty");
    expect(slot).toHaveAttribute("data-source-kind", "context");
    expect(slot).toHaveAttribute("data-empty", "true");
    expect(slot).toHaveTextContent("ContextSource");
    fireEvent.click(slot);
    fireEvent.keyDown(slot, { key: "Enter" });
    expect(mockPick).toHaveBeenCalledTimes(2);
  });

  it("shows the connected folder as a pill with a way out", () => {
    mockOnPick = mockPick;
    mockSelected = { cloud: "docspace", room: { id: "5", name: "Q3 reports" } };
    render(<ComposerActionFolderContext />);
    expect(screen.queryByTestId("composer-folder-context-empty")).toBeNull();
    const pill = screen.getByTestId("composer-folder-context-button");
    expect(pill).toHaveTextContent("Q3 reports");
    expect(pill).not.toHaveAttribute("data-empty");
    act(() => {
      mockDropdownItems[0]?.onClick?.();
    });
    expect(mockClearFolderContext).toHaveBeenCalledTimes(1);
  });
});
