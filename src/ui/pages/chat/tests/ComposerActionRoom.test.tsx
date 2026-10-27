// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { RoomSkill } from "../../../../core/storage";

const mockFetchRoomSkills = vi.fn();
const mockSetSkillEnabled = vi.fn();
const mockDeselectContextFolder = vi.fn();

let mockSelected: { cloud: string; room: { id: string; name: string } } | null =
  null;
let mockRoomSkills: RoomSkill[] = [];
let mockDisabledSkillIds: string[] = [];
// Further connected rooms and their (already tagged) skills.
let mockOtherRooms: { cloud: string; room: { id: string; name: string } }[] =
  [];
let mockOtherSkills: (RoomSkill & { cloud: string; roomId: string })[] = [];

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

let mockHideDisconnect = false;
vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({ hideContextRoomDisconnect: mockHideDisconnect }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector?: (s: Record<string, unknown>) => unknown) => {
      const state = {
        selectedContextFolders: [
          ...(mockSelected ? [mockSelected] : []),
          ...mockOtherRooms,
        ],
        roomSkills: [
          ...mockRoomSkills.map((skill) => ({
            ...skill,
            cloud: mockSelected?.cloud ?? "",
            roomId: mockSelected?.room.id ?? "",
          })),
          ...mockOtherSkills,
        ],
        disabledSkillIds: mockDisabledSkillIds,
        fetchRoomSkills: mockFetchRoomSkills,
        setSkillEnabled: mockSetSkillEnabled,
        deselectContextFolder: mockDeselectContextFolder,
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
  toggleChecked?: boolean;
  onToggleChange?: (checked: boolean) => void;
  onClick?: () => void;
  "data-testid"?: string;
};
const items = () => mockDropdownItems as MenuItem[];
const footer = () => mockDropdownFooter as MenuItem[];

describe("ComposerActionRoom", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelected = null;
    mockRoomSkills = [];
    mockDisabledSkillIds = [];
    mockOtherRooms = [];
    mockOtherSkills = [];
    mockHideDisconnect = false;
    mockDropdownItems = [];
    mockDropdownOpen = undefined;
    mockOnOpenChange = undefined;
  });

  it("renders nothing while no room is connected", () => {
    const { container } = render(<ComposerActionRoom />);
    expect(container).toBeEmptyDOMElement();
  });

  describe("with a connected room", () => {
    beforeEach(() => {
      mockSelected = {
        cloud: "nct2.onlyoffice.com",
        room: { id: "r1", name: "Vacations" },
      };
      mockRoomSkills = [
        { id: "s1", name: "Skill 1", description: "" },
        { id: "s1b", name: "Skill 1", description: "" },
        { id: "s2", name: "Skill 2", description: "" },
      ];
    });

    it("shows a skills pill with the room name and a chevron as the trigger", () => {
      render(<ComposerActionRoom />);
      const button = screen.getByTestId("composer-room-button");
      expect(button.textContent).toContain("Vacations");
      expect(button.getAttribute("title")).toBe("Vacations");
      expect(button).toHaveAttribute("data-source-kind", "skills");
      expect(button).not.toHaveAttribute("data-empty");
      expect(screen.getByTestId("icon-btn-source-skills")).toBeInTheDocument();
      expect(screen.getByTestId("icon-btn-arrow")).toBeInTheDocument();
    });

    it("counts the switched-on skills on the pill", () => {
      mockDisabledSkillIds = ["s2"];
      render(<ComposerActionRoom />);
      expect(screen.getByTestId("composer-room-button").textContent).toContain(
        "2/3"
      );
    });

    it("never reads the skills itself — the store does that on the pick", () => {
      const { rerender } = render(<ComposerActionRoom />);
      mockSelected = {
        cloud: "nct2.onlyoffice.com",
        room: { id: "r2", name: "Roadmaps" },
      };
      rerender(<ComposerActionRoom />);
      expect(mockFetchRoomSkills).not.toHaveBeenCalled();
      expect(screen.getByTestId("composer-room-button").textContent).toContain(
        "Roadmaps"
      );
    });

    it("lists one switch per skill, with a separator and Disconnect room pinned below", () => {
      render(<ComposerActionRoom />);
      expect(items().map((i) => i.text)).toEqual([
        "Skill 1",
        "Skill 1",
        "Skill 2",
      ]);
      // Duplicate names stay apart through the id.
      expect(items().map((i) => i.id)).toEqual([
        "room-skill:s1",
        "room-skill:s1b",
        "room-skill:s2",
      ]);
      // The way out never scrolls away with a long skill list.
      expect(footer().map((i) => i.text)).toEqual(["", "DisconnectRoom"]);
      expect(footer()[0].isSeparator).toBe(true);
    });

    it("caps the menu width so a long skill name truncates", () => {
      render(<ComposerActionRoom />);
      expect(mockDropdownMaxWidth).toContain(
        "--chat-composer-room-menu-max-width"
      );
    });

    it("marks skill rows and Disconnect room with their test ids", () => {
      render(<ComposerActionRoom />);
      expect(items().map((i) => i["data-testid"])).toEqual([
        "composer-room-skill",
        "composer-room-skill",
        "composer-room-skill",
      ]);
      expect(footer()[1]["data-testid"]).toBe("composer-room-disconnect");
    });

    it("skill rows carry the code icon and are on unless disabled", () => {
      mockDisabledSkillIds = ["s2"];
      render(<ComposerActionRoom />);
      const skills = items().slice(0, 3);
      for (const skill of skills) {
        expect(skill.withToggle).toBe(true);
        const { container } = render(<>{skill.icon}</>);
        expect(container.textContent).toBe("code.small");
      }
      expect(skills.map((s) => s.toggleChecked)).toEqual([true, true, false]);
    });

    it("flipping a switch updates that skill only", () => {
      render(<ComposerActionRoom />);
      items()[2].onToggleChange!(false);
      expect(mockSetSkillEnabled).toHaveBeenCalledWith("s2", false);
      items()[0].onToggleChange!(true);
      expect(mockSetSkillEnabled).toHaveBeenCalledWith("s1", true);
      expect(mockDeselectContextFolder).not.toHaveBeenCalled();
    });

    it("clicking a skill row itself changes nothing", () => {
      render(<ComposerActionRoom />);
      items()[0].onClick!();
      expect(mockSetSkillEnabled).not.toHaveBeenCalled();
      expect(mockDeselectContextFolder).not.toHaveBeenCalled();
    });

    it("Disconnect room disconnects that room and closes the menu", () => {
      render(<ComposerActionRoom />);
      act(() => {
        mockOnOpenChange!(true);
      });
      expect(mockDropdownOpen).toBe(true);
      act(() => {
        footer().find((i) => i.id === "disconnect-room")!.onClick!();
      });
      expect(mockDeselectContextFolder).toHaveBeenCalledWith(
        "nct2.onlyoffice.com",
        "r1"
      );
      expect(mockDropdownOpen).toBe(false);
    });

    it("offers only Disconnect room when the room has no skills", () => {
      mockRoomSkills = [];
      render(<ComposerActionRoom />);
      expect(items()).toEqual([]);
      // With nothing above it the separator would separate nothing.
      expect(footer().map((i) => i.text)).toEqual(["DisconnectRoom"]);
      expect(footer().find((i) => i.isSeparator)).toBeUndefined();
    });

    describe("with hideContextRoomDisconnect", () => {
      beforeEach(() => {
        mockHideDisconnect = true;
      });

      it("lists the switches only — no separator, no Disconnect room", () => {
        render(<ComposerActionRoom />);
        expect(items().map((i) => i.text)).toEqual([
          "Skill 1",
          "Skill 1",
          "Skill 2",
        ]);
        expect(items().find((i) => i.isSeparator)).toBeUndefined();
        expect(footer()).toEqual([]);
        expect(screen.getByTestId("icon-btn-arrow")).toBeInTheDocument();
      });

      it("renders nothing for a room without skills", () => {
        mockRoomSkills = [];
        const { container } = render(<ComposerActionRoom />);
        expect(container).toBeEmptyDOMElement();
      });
    });

    it("draws one pill per connected room, each with its own skills", () => {
      mockOtherRooms = [
        { cloud: "nct2.onlyoffice.com", room: { id: "r2", name: "Legal" } },
      ];
      mockOtherSkills = [
        { id: "l1", name: "Legal 1", description: "", cloud: "nct2.onlyoffice.com", roomId: "r2" },
      ];
      render(<ComposerActionRoom />);
      const pills = screen.getAllByTestId("composer-room-button");
      expect(pills).toHaveLength(2);
      expect(pills[0]).toHaveTextContent("Vacations");
      expect(pills[1]).toHaveTextContent("Legal");
      // The last rendered menu is the second pill's: only its room's skill.
      expect(items().map((i) => i.text)).toEqual(["Legal 1"]);
    });

    it("disappears once the room is disconnected", () => {
      const { rerender, container } = render(<ComposerActionRoom />);
      mockSelected = null;
      rerender(<ComposerActionRoom />);
      expect(container).toBeEmptyDOMElement();
    });
  });
});
