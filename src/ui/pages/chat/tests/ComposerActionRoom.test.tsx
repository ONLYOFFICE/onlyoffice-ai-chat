// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const mockFetchRoomSkills = vi.fn();
const mockDeselectContextFolder = vi.fn();
const mockClearContextFolder = vi.fn();
const mockPickContextRooms = vi.fn();
const mockOpenContextRoom = vi.fn();

type Selected = { cloud: string; room: { id: string; name: string } };
let mockSelected: Selected[] = [];

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

let mockConfig: {
  hideContextRoomDisconnect?: boolean;
  onPickContextRooms?: () => void;
  onOpenContextRoom?: (cloud: string, room: Selected["room"]) => void;
} = {};
vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => mockConfig,
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector?: (s: Record<string, unknown>) => unknown) => {
      const state = {
        selectedContextFolders: mockSelected,
        fetchRoomSkills: mockFetchRoomSkills,
        deselectContextFolder: mockDeselectContextFolder,
        clearContextFolder: mockClearContextFolder,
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

import { ComposerActionRoom } from "../sub-components/ComposerActionRoom";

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

describe("ComposerActionRoom", () => {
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
    const { container } = render(<ComposerActionRoom />);
    expect(container).toBeEmptyDOMElement();
  });

  describe("with one connected room", () => {
    beforeEach(() => {
      mockSelected = [vacations];
    });

    it("shows a skills pill with the room name and a chevron, no count", () => {
      render(<ComposerActionRoom />);
      const button = screen.getByTestId("composer-room-button");
      expect(button.textContent).toContain("Vacations");
      expect(button.textContent).not.toMatch(/\d/);
      expect(button.getAttribute("title")).toBe("Vacations");
      expect(button).toHaveAttribute("data-source-kind", "skills");
      expect(button).not.toHaveAttribute("data-empty");
      expect(screen.getByTestId("icon-btn-arrow")).toBeInTheDocument();
    });

    it("lists the room, without skill switches, and Disconnect room below", () => {
      render(<ComposerActionRoom />);
      expect(items().map((item) => item.text)).toEqual(["Vacations"]);
      expect(items().some((item) => item.withToggle)).toBe(false);
      expect(items()[0]["data-testid"]).toBe("composer-room-item");
      expect(footer().map((item) => item.isSeparator ?? false)).toEqual([
        true,
        false,
      ]);
      expect(footer()[1].text).toBe("DisconnectRoom");
    });

    it("never reads the skills itself — the store does that on the pick", () => {
      render(<ComposerActionRoom />);
      expect(mockFetchRoomSkills).not.toHaveBeenCalled();
    });

    it("caps the menu width so a long room name truncates", () => {
      render(<ComposerActionRoom />);
      expect(String(mockDropdownMaxWidth)).toContain(
        "--chat-composer-room-menu-max-width"
      );
    });

    it("Disconnect room disconnects that room and closes the menu", () => {
      render(<ComposerActionRoom />);
      act(() => mockOnOpenChange?.(true));
      expect(mockDropdownOpen).toBe(true);
      act(() => footer()[1].onClick?.());
      expect(mockDeselectContextFolder).toHaveBeenCalledWith("docspace", "r1");
      expect(mockClearContextFolder).not.toHaveBeenCalled();
      expect(mockDropdownOpen).toBe(false);
    });

    it("a room row opens the room through the host", () => {
      mockConfig = { onOpenContextRoom: mockOpenContextRoom };
      render(<ComposerActionRoom />);
      act(() => mockOnOpenChange?.(true));
      act(() => items()[0].onClick?.());
      expect(mockOpenContextRoom).toHaveBeenCalledWith(
        "docspace",
        vacations.room
      );
      expect(mockDropdownOpen).toBe(false);
    });

    it("a room row does nothing without a host to open it", () => {
      render(<ComposerActionRoom />);
      act(() => mockOnOpenChange?.(true));
      act(() => items()[0].onClick?.());
      expect(mockDropdownOpen).toBe(true);
    });

    it("offers Change rooms when the host has a room picker", () => {
      mockConfig = { onPickContextRooms: mockPickContextRooms };
      render(<ComposerActionRoom />);
      expect(footer().map((item) => item.text)).toEqual([
        "",
        "ChangeRooms",
        "DisconnectRoom",
      ]);
      act(() => footer()[1].onClick?.());
      expect(mockPickContextRooms).toHaveBeenCalledTimes(1);
    });

    it("with hideContextRoomDisconnect lists the room only", () => {
      mockConfig = { hideContextRoomDisconnect: true };
      render(<ComposerActionRoom />);
      expect(items()).toHaveLength(1);
      expect(footer()).toEqual([]);
    });
  });

  describe("with two and more connected rooms", () => {
    beforeEach(() => {
      mockSelected = [vacations, roadmaps];
    });

    it("shows one Skills pill with the number of rooms", () => {
      render(<ComposerActionRoom />);
      const buttons = screen.getAllByTestId("composer-room-button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0].textContent).toContain("SkillsSource");
      expect(buttons[0].textContent).toContain("2");
      expect(buttons[0].getAttribute("title")).toBe("Vacations, Roadmaps");
    });

    it("lists every connected room", () => {
      render(<ComposerActionRoom />);
      expect(items().map((item) => item.text)).toEqual([
        "Vacations",
        "Roadmaps",
      ]);
    });

    it("Disconnect rooms disconnects them all", () => {
      render(<ComposerActionRoom />);
      expect(footer()[1].text).toBe("DisconnectRooms");
      act(() => footer()[1].onClick?.());
      expect(mockClearContextFolder).toHaveBeenCalledTimes(1);
      expect(mockDeselectContextFolder).not.toHaveBeenCalled();
    });
  });
});
