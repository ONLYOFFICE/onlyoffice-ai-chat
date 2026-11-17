// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const mockClearFolderContext = vi.fn();
const mockPick = vi.fn();
let mockSelected: {
  cloud: string;
  room: { id: string; name: string; path?: string };
} | null = null;
let mockOnPick: (() => void) | undefined;
let mockOnOpen:
  | ((
      cloud: string,
      folder: { id: string; name: string; path?: string }
    ) => void)
  | undefined;

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({
    onPickFolderContext: mockOnPick,
    onOpenFolderContext: mockOnOpen,
  }),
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

type MenuItem = { id?: string; text?: string; onClick?: () => void };
let mockDropdownItems: MenuItem[] = [];
let mockDropdownFooterItems: MenuItem[] = [];
vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    DropdownMenu: ({
      trigger,
      items,
      footerItems,
    }: {
      trigger: React.ReactNode;
      items: MenuItem[];
      footerItems?: MenuItem[];
    }) => {
      mockDropdownItems = items;
      mockDropdownFooterItems = footerItems ?? [];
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
    mockOnOpen = undefined;
    mockDropdownItems = [];
    mockDropdownFooterItems = [];
  });

  it("renders nothing without a folder or a host picker", () => {
    const { container } = render(<ComposerActionFolderContext />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows an empty Folder slot, with a hint, that opens the host's picker", () => {
    mockOnPick = mockPick;
    render(<ComposerActionFolderContext />);
    const slot = screen.getByTestId("composer-folder-context-empty");
    expect(slot).toHaveAttribute("data-source-kind", "context");
    expect(slot).toHaveAttribute("data-empty", "true");
    expect(slot).toHaveTextContent("FolderSource");
    expect(slot).toHaveAttribute("title", "FolderContextHint");
    fireEvent.click(slot);
    fireEvent.keyDown(slot, { key: "Enter" });
    expect(mockPick).toHaveBeenCalledTimes(2);
  });

  it("shows the connected folder as a pill with its path, a picker and a way out", () => {
    mockOnPick = mockPick;
    mockOnOpen = vi.fn();
    const folder = {
      id: "5",
      name: "Q3 reports",
      path: "My documents / Q3 reports",
    };
    mockSelected = { cloud: "docspace", room: folder };
    render(<ComposerActionFolderContext />);
    expect(screen.queryByTestId("composer-folder-context-empty")).toBeNull();
    const pill = screen.getByTestId("composer-folder-context-button");
    expect(pill).toHaveTextContent("Q3 reports");
    expect(pill).toHaveAttribute(
      "title",
      "FolderContextLabel\nMy documents / Q3 reports"
    );
    expect(pill).not.toHaveAttribute("data-empty");

    // The folder's row opens it in the host.
    expect(mockDropdownItems.map((item) => item.text)).toEqual([
      "My documents / Q3 reports",
    ]);
    act(() => mockDropdownItems[0]?.onClick?.());
    expect(mockOnOpen).toHaveBeenCalledWith("docspace", folder);

    // Below a separator: the picker, then the way out.
    expect(mockDropdownFooterItems.map((item) => item.id)).toEqual([
      undefined,
      "change-folder-context",
      "disconnect-folder-context",
    ]);
    act(() => mockDropdownFooterItems[1]?.onClick?.());
    expect(mockPick).toHaveBeenCalledTimes(1);
    act(() => mockDropdownFooterItems[2]?.onClick?.());
    expect(mockClearFolderContext).toHaveBeenCalledTimes(1);
  });

  it("without a host opener the menu holds only the picker and the way out", () => {
    mockOnPick = mockPick;
    mockSelected = { cloud: "docspace", room: { id: "5", name: "Q3 reports" } };
    render(<ComposerActionFolderContext />);
    expect(
      screen.getByTestId("composer-folder-context-button")
    ).toHaveAttribute("title", "FolderContextLabel");
    expect(mockDropdownItems).toEqual([]);
    expect(mockDropdownFooterItems.map((item) => item.id)).toEqual([
      "change-folder-context",
      "disconnect-folder-context",
    ]);
  });
});
