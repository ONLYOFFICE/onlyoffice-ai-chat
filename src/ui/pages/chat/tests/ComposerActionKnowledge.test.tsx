// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const mockDeselectKnowledgeFolder = vi.fn();
const mockClearKnowledgeFolder = vi.fn();
const mockPickKnowledgeRooms = vi.fn();
const mockOpenKnowledgeRoom = vi.fn();

type Selected = { cloud: string; room: { id: string; name: string } };
let mockSelected: Selected[] = [];

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

let mockConfig: {
  onPickKnowledgeRooms?: () => void;
  onOpenKnowledgeRoom?: (cloud: string, room: Selected["room"]) => void;
  hideKnowledgePicker?: boolean;
} = {};
vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => mockConfig,
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector?: (s: Record<string, unknown>) => unknown) => {
      const state = {
        selectedKnowledgeFolders: mockSelected,
        deselectKnowledgeFolder: mockDeselectKnowledgeFolder,
        clearKnowledgeFolder: mockClearKnowledgeFolder,
      };
      return typeof selector === "function" ? selector(state) : state;
    },
  }),
}));

let mockDropdownItems: unknown[] = [];
let mockDropdownFooter: unknown[] = [];
let mockDropdownMaxWidth: string | number | undefined;
let mockDropdownOpen: boolean | undefined;
let mockOnOpenChange: ((open: boolean) => void) | undefined;
vi.mock("../../../components/dropdown", () => ({
  DropdownMenu: ({
    trigger,
    items,
    footerItems,
    open,
    onOpenChange,
    maxWidth,
  }: {
    trigger: React.ReactNode;
    items: unknown[];
    footerItems?: unknown[];
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    maxWidth?: string | number;
  }) => {
    mockDropdownItems = items;
    mockDropdownMaxWidth = maxWidth;
    mockDropdownFooter = footerItems ?? [];
    mockDropdownOpen = open;
    mockOnOpenChange = onOpenChange;
    return (
      <div data-testid="dropdown-menu" data-item-count={items.length}>
        {trigger}
      </div>
    );
  },
}));

vi.mock("../../../components/icon-button", () => ({
  IconButton: (props: Record<string, unknown>) => (
    <span
      data-testid={`icon-btn-${props.iconName}`}
      className={props.className as string}
    >
      {props.iconName as string}
    </span>
  ),
}));

import { ComposerActionKnowledge } from "../sub-components/ComposerActionKnowledge";

type MenuItem = {
  id?: string;
  text: string;
  icon?: React.ReactNode;
  isSeparator?: boolean;
  withToggle?: boolean;
  onClick?: () => void;
  "data-testid"?: string;
};
const items = () => mockDropdownItems as MenuItem[];
const footer = () => mockDropdownFooter as MenuItem[];

const vacations: Selected = {
  cloud: "docspace",
  room: { id: "r1", name: "Vacations" },
};
const roadmaps: Selected = {
  cloud: "docspace",
  room: { id: "r2", name: "Roadmaps" },
};

describe("ComposerActionKnowledge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelected = [];
    mockConfig = {};
    mockDropdownItems = [];
    mockDropdownFooter = [];
    mockDropdownOpen = undefined;
    mockOnOpenChange = undefined;
  });

  it("renders nothing while no room is connected", () => {
    const { container } = render(<ComposerActionKnowledge />);
    expect(container).toBeEmptyDOMElement();
  });

  describe("with one connected room", () => {
    beforeEach(() => {
      mockSelected = [vacations];
    });

    it("shows a knowledge pill with the base name and a chevron, no count", () => {
      render(<ComposerActionKnowledge />);
      const button = screen.getByTestId("composer-knowledge-button");
      expect(button.textContent).toContain("Vacations");
      expect(button.textContent).not.toMatch(/\d/);
      expect(button.getAttribute("title")).toBe("Vacations");
      expect(button).toHaveAttribute("data-source-kind", "knowledge");
      expect(button).not.toHaveAttribute("data-empty");
      expect(screen.getByTestId("icon-btn-arrow")).toBeInTheDocument();
    });

    it("lists the room, without skill switches, and Disconnect room below", () => {
      render(<ComposerActionKnowledge />);
      expect(items().map((item) => item.text)).toEqual(["Vacations"]);
      expect(items().some((item) => item.withToggle)).toBe(false);
      expect(items()[0]["data-testid"]).toBe("composer-knowledge-item");
      expect(footer().map((item) => item.isSeparator ?? false)).toEqual([
        true,
        false,
      ]);
      expect(footer()[1].text).toBe("DisconnectKnowledge");
    });


    it("caps the menu width so a long room name truncates", () => {
      render(<ComposerActionKnowledge />);
      expect(String(mockDropdownMaxWidth)).toContain(
        "--chat-composer-room-menu-max-width"
      );
    });

    it("Disconnect knowledge disconnects that base and closes the menu", () => {
      render(<ComposerActionKnowledge />);
      act(() => mockOnOpenChange?.(true));
      expect(mockDropdownOpen).toBe(true);
      act(() => footer()[1].onClick?.());
      expect(mockDeselectKnowledgeFolder).toHaveBeenCalledWith("docspace", "r1");
      expect(mockClearKnowledgeFolder).not.toHaveBeenCalled();
      expect(mockDropdownOpen).toBe(false);
    });

    it("a room row opens the room through the host", () => {
      mockConfig = { onOpenKnowledgeRoom: mockOpenKnowledgeRoom };
      render(<ComposerActionKnowledge />);
      act(() => mockOnOpenChange?.(true));
      act(() => items()[0].onClick?.());
      expect(mockOpenKnowledgeRoom).toHaveBeenCalledWith(
        "docspace",
        vacations.room
      );
      expect(mockDropdownOpen).toBe(false);
    });

    it("a room row does nothing without a host to open it", () => {
      render(<ComposerActionKnowledge />);
      act(() => mockOnOpenChange?.(true));
      act(() => items()[0].onClick?.());
      expect(mockDropdownOpen).toBe(true);
    });

    it("offers Change rooms when the host has a room picker", () => {
      mockConfig = { onPickKnowledgeRooms: mockPickKnowledgeRooms };
      render(<ComposerActionKnowledge />);
      expect(footer().map((item) => item.text)).toEqual([
        "",
        "ChangeRooms",
        "DisconnectKnowledge",
      ]);
      act(() => footer()[1].onClick?.());
      expect(mockPickKnowledgeRooms).toHaveBeenCalledTimes(1);
    });

    it("keeps the pill and Disconnect, without Change rooms, while the host hides the picker", () => {
      mockConfig = {
        onPickKnowledgeRooms: mockPickKnowledgeRooms,
        hideKnowledgePicker: true,
      };
      render(<ComposerActionKnowledge />);
      expect(screen.getByTestId("composer-knowledge-button")).toBeInTheDocument();
      expect(footer().map((item) => item.text)).toEqual([
        "",
        "DisconnectKnowledge",
      ]);
    });
  });

  describe("with two and more connected rooms", () => {
    beforeEach(() => {
      mockSelected = [vacations, roadmaps];
    });

    it("shows one Knowledge pill with the number of bases", () => {
      render(<ComposerActionKnowledge />);
      const buttons = screen.getAllByTestId("composer-knowledge-button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0].textContent).toContain("KnowledgeSource");
      expect(buttons[0].textContent).toContain("2");
      expect(buttons[0].getAttribute("title")).toBe("Vacations, Roadmaps");
    });

    it("lists every connected room", () => {
      render(<ComposerActionKnowledge />);
      expect(items().map((item) => item.text)).toEqual([
        "Vacations",
        "Roadmaps",
      ]);
    });

    it("Disconnect knowledge bases disconnects them all", () => {
      render(<ComposerActionKnowledge />);
      expect(footer()[1].text).toBe("DisconnectKnowledgeBases");
      act(() => footer()[1].onClick?.());
      expect(mockClearKnowledgeFolder).toHaveBeenCalledTimes(1);
      expect(mockDeselectKnowledgeFolder).not.toHaveBeenCalled();
    });
  });
});
