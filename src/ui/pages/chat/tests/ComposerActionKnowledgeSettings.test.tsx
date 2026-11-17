// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { ContextFolder } from "../../../../core/storage";

const mockFetchKnowledgeFolders = vi.fn();
const mockSelectKnowledgeFolder = vi.fn();
let mockKnowledgeFolders: ContextFolder[] = [];
let mockSelectedKnowledgeFolder: {
  cloud: string;
  room: { id: string; name: string };
} | null = null;

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

let mockWidgetConfig: Record<string, unknown> = {};
vi.mock("../../../../widget-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../widget-config")>();
  return {
    ...actual,
    useWidgetConfig: () => ({
      ...actual.useWidgetConfig(),
      ...mockWidgetConfig,
    }),
  };
});

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector?: (s: Record<string, unknown>) => unknown) => {
      const state = {
        knowledgeFolders: mockKnowledgeFolders,
        fetchKnowledgeFolders: mockFetchKnowledgeFolders,
        selectedKnowledgeFolders: mockSelectedKnowledgeFolder
          ? [mockSelectedKnowledgeFolder]
          : [],
        selectKnowledgeFolder: mockSelectKnowledgeFolder,
      };
      return typeof selector === "function" ? selector(state) : state;
    },
  }),
}));

type MenuItem = {
  id?: string;
  text: string;
  checked?: boolean;
  onClick?: () => void;
};

let mockDropdownItems: MenuItem[] = [];
let mockDropdownOpen: boolean | undefined;
vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    DropdownMenu: ({
      trigger,
      items,
      headerContent,
      open,
    }: {
      trigger: React.ReactNode;
      items: MenuItem[];
      headerContent?: React.ReactNode;
      open?: boolean;
    }) => {
      mockDropdownItems = items;
      mockDropdownOpen = open;
      return (
        <div data-testid="dropdown-menu">
          {trigger}
          {headerContent}
        </div>
      );
    },
    HelpButton: () => <span data-testid="help" />,
    IconButton: ({
      iconName,
      isActive,
      ...rest
    }: {
      iconName: string;
      isActive?: boolean;
      "data-testid"?: string;
    }) => (
      <span data-testid={rest["data-testid"]} data-active={isActive}>
        {iconName}
      </span>
    ),
    TooltipIconButton: ({ children }: { children: React.ReactNode }) => (
      <>{children}</>
    ),
  }),
}));

import { ComposerActionKnowledgeSettings } from "../sub-components/ComposerActionKnowledgeSettings";

const legal = { id: "77", name: "Legal" };
const hr = { id: "78", name: "HR" };

describe("ComposerActionKnowledgeSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKnowledgeFolders = [];
    mockSelectedKnowledgeFolder = null;
    mockWidgetConfig = {};
    mockDropdownItems = [];
    mockDropdownOpen = undefined;
  });

  describe("with the host's room picker", () => {
    const onPickKnowledgeRooms = vi.fn();
    beforeEach(() => {
      mockWidgetConfig = { onPickKnowledgeRooms };
    });

    it("shows the empty slot that opens the host picker, without the engine list", () => {
      render(<ComposerActionKnowledgeSettings />);
      expect(mockFetchKnowledgeFolders).not.toHaveBeenCalled();
      expect(screen.queryByTestId("dropdown-menu")).toBeNull();
      const slot = screen.getByTestId("composer-knowledge-settings-button");
      expect(slot).toHaveAttribute("data-empty", "true");
      act(() => slot.click());
      expect(onPickKnowledgeRooms).toHaveBeenCalledTimes(1);
    });

    it("leaves the slot to the bases' pill once one is connected", () => {
      mockSelectedKnowledgeFolder = { cloud: "docspace", room: legal };
      const { container } = render(<ComposerActionKnowledgeSettings />);
      expect(container).toBeEmptyDOMElement();
    });

    it("renders no slot while the host hides the knowledge picker", () => {
      mockWidgetConfig = { onPickKnowledgeRooms, hideKnowledgePicker: true };
      const { container } = render(<ComposerActionKnowledgeSettings />);
      expect(container).toBeEmptyDOMElement();
      expect(onPickKnowledgeRooms).not.toHaveBeenCalled();
    });
  });

  it("neither reads the bases nor renders while the picker is hidden", () => {
    mockWidgetConfig = { hideKnowledgePicker: true };
    const { container } = render(<ComposerActionKnowledgeSettings />);
    expect(mockFetchKnowledgeFolders).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("reads the knowledge bases on mount and renders nothing without any", () => {
    render(<ComposerActionKnowledgeSettings />);
    expect(mockFetchKnowledgeFolders).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("dropdown-menu")).toBeNull();
  });

  it("lists the rooms of every cloud at the root under its own heading", () => {
    mockKnowledgeFolders = [
      { cloud: "docspace", rooms: [legal] },
      { cloud: "other", rooms: [hr] },
    ];
    render(<ComposerActionKnowledgeSettings />);
    expect(
      screen.getByTestId("composer-knowledge-settings-header")
    ).toHaveTextContent("AddKnowledgeContext");
    expect(mockDropdownItems.map((i) => i.id)).toEqual([
      "knowledge-room:docspace:77",
      "knowledge-room:other:78",
    ]);
  });

  it("shows an empty Knowledge slot as the trigger", () => {
    mockKnowledgeFolders = [{ cloud: "docspace", rooms: [legal] }];
    render(<ComposerActionKnowledgeSettings />);
    const slot = screen.getByTestId("composer-knowledge-settings-button");
    expect(slot).toHaveAttribute("data-source-kind", "knowledge");
    expect(slot).toHaveAttribute("data-empty", "true");
    expect(slot).toHaveTextContent("KnowledgeSource");
  });

  it("connects a room and closes the menu", () => {
    mockKnowledgeFolders = [{ cloud: "docspace", rooms: [legal] }];
    render(<ComposerActionKnowledgeSettings />);
    act(() => {
      mockDropdownItems[0]?.onClick?.();
    });
    expect(mockSelectKnowledgeFolder).toHaveBeenCalledWith("docspace", legal);
    expect(mockDropdownOpen).toBe(false);
  });

  it("offers only the rooms not yet connected", () => {
    mockKnowledgeFolders = [{ cloud: "docspace", rooms: [legal, hr] }];
    mockSelectedKnowledgeFolder = { cloud: "docspace", room: legal };
    render(<ComposerActionKnowledgeSettings />);
    expect(mockFetchKnowledgeFolders).toHaveBeenCalledTimes(1);
    expect(mockDropdownItems.map((item) => item.text)).toEqual([hr.name]);
  });

  it("gives way to the pills once every knowledge base is connected", () => {
    mockKnowledgeFolders = [{ cloud: "docspace", rooms: [legal] }];
    mockSelectedKnowledgeFolder = { cloud: "docspace", room: legal };
    render(<ComposerActionKnowledgeSettings />);
    expect(screen.queryByTestId("dropdown-menu")).toBeNull();
  });
});
