// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ConnectedRoomSkill } from "../../../../core/storage";

let mockText = "";
let mockRoomSkills: ConnectedRoomSkill[] = [];
let mockDisabled: string[] = [];
let mockSelected: { cloud: string; room: { id: string; name: string } }[] = [];
let mockPickRooms: (() => void) | undefined;
let mockHideDisconnect = false;
type MockSource = {
  cloud: string;
  room: { id: string; name: string; kind?: "room" | "folder" };
};
let mockKnowledge: MockSource[] = [];
let mockDataSources: MockSource[] = [];
let mockPickKnowledge: (() => void) | undefined;
let mockPickFolder: (() => void) | undefined;
let mockHideKnowledgePicker = false;
let mockHideKnowledgeDisconnect = false;
const mockDeselectKnowledge = vi.fn();
const mockDeselectFolder = vi.fn();
const mockDeselect = vi.fn();
const mockDisconnected = vi.fn();
const mockPick = vi.fn();

const mockSetText = vi.fn();
vi.mock("@assistant-ui/react", () => ({
  useAuiState: (selector: (s: { composer: { text: string } }) => unknown) =>
    selector({ composer: { text: mockText } }),
  useAui: (
    (aui) => () =>
      aui
  )({
    get composer() {
      return { setText: mockSetText };
    },
  }),
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    TooltipContent: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="composer-skills-menu-tooltip">{children}</div>
    ),
  }),
}));

vi.mock("../../../components/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("../../../components/icon", () => ({
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
}));

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({
    onPickContextRooms: mockPickRooms,
    onDisconnectContextRoom: mockDisconnected,
    hideContextRoomDisconnect: mockHideDisconnect,
    onPickKnowledgeRooms: mockPickKnowledge,
    hideKnowledgePicker: mockHideKnowledgePicker,
    hideKnowledgeDisconnect: mockHideKnowledgeDisconnect,
    onPickFolderContext: mockPickFolder,
  }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector: (s: Record<string, unknown>) => unknown) =>
      selector({
        roomSkills: mockRoomSkills,
        disabledSkillIds: mockDisabled,
        selectedContextFolders: mockSelected,
        deselectContextFolder: mockDeselect,
        selectedKnowledgeFolders: mockKnowledge,
        deselectKnowledgeFolder: mockDeselectKnowledge,
        selectedFolderContexts: mockDataSources,
        deselectFolderContext: mockDeselectFolder,
      }),
  }),
}));

import {
  appendSkillCall,
  applySkillPick,
  buildSkillSetGroups,
  ComposerSkillsList,
  ComposerSkillsMenu,
  SkillPicksProvider,
  filterChatSkills,
  getCalledSkillNames,
  getSlashQuery,
  groupSkillsBySet,
  getCalledSkillIds,
  removeLastSkillCall,
  removeSkillCall,
  skillCommand,
} from "../sub-components/ComposerSkillsMenu";

const skill = (
  id: string,
  name: string,
  description: string
): ConnectedRoomSkill => ({
  id,
  name,
  description,
  cloud: "docspace",
  roomId: "10",
});

const REPORT = skill("1", "sales-report", "Writes the weekly sales report.");
const GOLLUM = skill("2", "gollum", "Answers every question as Gollum.");

describe("getSlashQuery", () => {
  it("opens on a slash and one word, and closes on the first space", () => {
    expect(getSlashQuery("/")).toBe("");
    expect(getSlashQuery("/rep")).toBe("rep");
    expect(getSlashQuery("/rep ")).toBeNull();
    expect(getSlashQuery("")).toBeNull();
  });

  it("opens on the word being typed after other text, for a second skill", () => {
    expect(getSlashQuery("/gollum /")).toBe("");
    expect(getSlashQuery("/gollum /rep")).toBe("rep");
    expect(getSlashQuery("hello\n/rep")).toBe("rep");
    expect(getSlashQuery("/gollum /rep ")).toBeNull();
  });

  it("does not open on a slash glued to a word", () => {
    expect(getSlashQuery("and/or")).toBeNull();
    expect(getSlashQuery("see a/b")).toBeNull();
  });
});

describe("getCalledSkillNames", () => {
  it("collects the skills the draft calls, not the one being typed", () => {
    expect(getCalledSkillNames("/gollum /sales-report do it /rep")).toEqual(
      new Set(["gollum", "sales-report"])
    );
    expect(getCalledSkillNames("and/or /")).toEqual(new Set());
  });
});

describe("applySkillPick", () => {
  it("replaces only the query being typed and keeps the rest of the draft", () => {
    expect(applySkillPick("/", "gollum")).toBe("/gollum ");
    expect(applySkillPick("/gollum /re", "sales-report")).toBe(
      "/gollum /sales-report "
    );
    expect(applySkillPick("Summarise this /", "gollum")).toBe(
      "Summarise this /gollum "
    );
  });
});

describe("skillCommand", () => {
  it("calls the skill by name and leaves room for the request", () => {
    expect(skillCommand("gollum")).toBe("/gollum ");
  });
});

describe("filterChatSkills", () => {
  it("drops switched-off skills and matches the name or the description", () => {
    expect(filterChatSkills([REPORT, GOLLUM], ["2"], "")).toEqual([REPORT]);
    expect(filterChatSkills([REPORT, GOLLUM], [], "QUESTION")).toEqual([
      GOLLUM,
    ]);
    expect(filterChatSkills([REPORT, GOLLUM], [], "sales")).toEqual([REPORT]);
  });
});

/** The menu next to a composer input, which the keys are typed into. */
const input = document.createElement("textarea");
document.body.appendChild(input);
const inputRef = { current: input };
const Menu = () => <ComposerSkillsMenu onPick={mockPick} inputRef={inputRef} />;

describe("removeSkillCall", () => {
  it("drops every call of the skill and nothing else", () => {
    expect(removeSkillCall("/a /b /", "a")).toBe("/b /");
    expect(removeSkillCall("x /a /a y /a", "a")).toBe("x y /a");
    expect(removeSkillCall("/ab /a.b /", "a.b")).toBe("/ab /");
    expect(removeSkillCall("and/a b", "a")).toBe("and/a b");
  });
});

describe("removeLastSkillCall", () => {
  it("drops one call, the last, and keeps the others of that name", () => {
    expect(removeLastSkillCall("/a x /a /", "a")).toBe("/a x /");
    expect(removeLastSkillCall("/b /", "a")).toBe("/b /");
  });
});

describe("getCalledSkillIds", () => {
  const twin = { ...GOLLUM, id: "9" };
  it("ticks the picked one of several skills named alike", () => {
    expect(
      getCalledSkillIds([GOLLUM, twin, REPORT], new Set(["gollum"]), ["9"])
    ).toEqual(new Set(["9"]));
  });

  it("ticks the first one when the name was typed, not picked", () => {
    expect(
      getCalledSkillIds([GOLLUM, twin, REPORT], new Set(["gollum"]), [])
    ).toEqual(new Set(["2"]));
  });
});

describe("groupSkillsBySet", () => {
  it("groups by room, keeping the order the skills come in", () => {
    const other = { ...GOLLUM, roomId: "11" };
    const groups = groupSkillsBySet([REPORT, other, { ...REPORT, id: "4" }]);
    expect(groups.map((g) => [g.roomId, g.skills.length])).toEqual([
      ["10", 2],
      ["11", 1],
    ]);
  });
});

describe("appendSkillCall", () => {
  it("adds the call at the end of the draft, after a space", () => {
    expect(appendSkillCall("Check this", "contract-review")).toBe(
      "Check this /contract-review "
    );
    expect(appendSkillCall("", "gollum")).toBe("/gollum ");
    expect(appendSkillCall("/gollum ", "sales-report")).toBe(
      "/gollum /sales-report "
    );
  });

  it("turns a /query being typed into the call, as the slash menu does", () => {
    expect(appendSkillCall("hi /rep", "sales-report")).toBe(
      "hi /sales-report "
    );
  });
});

describe("buildSkillSetGroups", () => {
  const sales = { cloud: "docspace", room: { id: "10", name: "Sales" } };
  const empty = { cloud: "docspace", room: { id: "12", name: "Empty" } };

  it("lists every connected set in order, one with no skill as an empty group", () => {
    const groups = buildSkillSetGroups(
      [empty, sales],
      [REPORT, { ...GOLLUM, roomId: "11" }],
      false
    );
    expect(groups.map((g) => [g.roomId, g.skills.length])).toEqual([
      ["12", 0],
      ["10", 1],
      ["11", 1],
    ]);
  });

  it("leaves the sets with no match out while filtering", () => {
    expect(
      buildSkillSetGroups([empty, sales], [REPORT], true).map((g) => g.roomId)
    ).toEqual(["10"]);
  });
});

describe("ComposerSkillsList", () => {
  beforeEach(() => {
    mockText = "";
    mockRoomSkills = [REPORT, GOLLUM];
    mockDisabled = [];
    mockSelected = [{ cloud: "docspace", room: { id: "10", name: "Sales" } }];
    mockHideDisconnect = false;
    mockSetText.mockClear();
    mockDeselect.mockClear();
    mockDisconnected.mockClear();
  });

  it("shows the slash menu's caption, hint and sets with their skills", () => {
    render(<ComposerSkillsList />);
    expect(screen.getByTestId("composer-skills-menu-title")).toHaveTextContent(
      "SkillSets"
    );
    expect(screen.getByTestId("composer-skills-menu-hint")).toHaveTextContent(
      "SkillSetsHint"
    );
    expect(screen.getByTestId("composer-skills-menu-set")).toHaveTextContent(
      "Sales"
    );
    expect(
      screen
        .getAllByTestId("composer-skills-menu-item-name")
        .map((item) => item.textContent)
    ).toEqual(["Sales report", "Gollum"]);
    expect(screen.queryByTestId("composer-skills-menu-manage")).toBeNull();
  });

  it("adds a skill's call to the end of the draft, and takes a called one out", () => {
    mockText = "Check this";
    const { rerender } = render(<ComposerSkillsList />);
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[0]);
    expect(mockSetText).toHaveBeenLastCalledWith("Check this /sales-report ");

    mockText = "Check this /sales-report ";
    rerender(<ComposerSkillsList />);
    expect(
      screen.getAllByTestId("composer-skills-menu-item")[0]
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[0]);
    expect(mockSetText).toHaveBeenLastCalledWith("Check this ");
  });

  it("disconnects a set from its bin, unless the host keeps it", () => {
    const { rerender } = render(<ComposerSkillsList />);
    fireEvent.click(screen.getByTestId("composer-skills-menu-set-remove"));
    expect(mockDeselect).toHaveBeenCalledWith("docspace", "10");
    expect(mockDisconnected).toHaveBeenCalledWith("docspace", "10");
    mockHideDisconnect = true;
    rerender(<ComposerSkillsList />);
    expect(screen.queryByTestId("composer-skills-menu-set-remove")).toBeNull();
  });

  it("ends with Manage skill sets when the host gives it somewhere to go", () => {
    const onManage = vi.fn();
    render(<ComposerSkillsList onManage={onManage} />);
    fireEvent.click(screen.getByTestId("composer-skills-menu-manage"));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  it("ticks in the slash menu the one of two skills named alike it picked", () => {
    const first = skill("31", "summary", "From Sales.");
    const second = { ...skill("32", "summary", "From Legal."), roomId: "11" };
    mockRoomSkills = [first, second];
    mockSelected = [
      { cloud: "docspace", room: { id: "10", name: "Sales" } },
      { cloud: "docspace", room: { id: "11", name: "Legal" } },
    ];
    const { rerender } = render(
      <SkillPicksProvider>
        <ComposerSkillsList />
        <Menu />
      </SkillPicksProvider>
    );
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[1]);
    expect(mockSetText).toHaveBeenLastCalledWith("/summary ");

    mockText = "/summary /";
    rerender(
      <SkillPicksProvider>
        <ComposerSkillsList />
        <Menu />
      </SkillPicksProvider>
    );
    const menu = screen.getByTestId("composer-skills-menu");
    const ticks = Array.from(
      menu.querySelectorAll('[data-testid="composer-skills-menu-item"]')
    ).map((row) => row.getAttribute("aria-checked"));
    expect(ticks).toEqual(["false", "true"]);
  });
});

describe("ComposerSkillsMenu", () => {
  beforeEach(() => {
    mockText = "";
    mockRoomSkills = [REPORT, GOLLUM];
    mockDisabled = [];
    mockSelected = [{ cloud: "docspace", room: { id: "10", name: "Sales" } }];
    mockPickRooms = undefined;
    mockPick.mockClear();
    mockHideDisconnect = false;
    mockDeselect.mockClear();
    mockDisconnected.mockClear();
    mockKnowledge = [];
    mockDataSources = [];
    mockPickKnowledge = undefined;
    mockPickFolder = undefined;
    mockHideKnowledgePicker = false;
    mockHideKnowledgeDisconnect = false;
    mockDeselectKnowledge.mockClear();
    mockDeselectFolder.mockClear();
  });

  it("renders nothing unless the word being typed starts with a slash", () => {
    mockText = "hello";
    const { container } = render(<Menu />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists the skills under their skill set, with readable names", () => {
    mockText = "/";
    render(<Menu />);
    expect(screen.getByTestId("composer-skills-menu-title")).toHaveTextContent(
      "SkillSets"
    );
    expect(screen.getByTestId("composer-skills-menu-hint")).toHaveTextContent(
      "SkillSetsHint"
    );
    expect(screen.getByTestId("composer-skills-menu-set")).toHaveTextContent(
      "Sales"
    );
    const names = screen
      .getAllByTestId("composer-skills-menu-item-name")
      .map((item) => item.textContent);
    expect(names).toEqual(["Sales report", "Gollum"]);
  });

  it("groups the skills of several rooms and names a set the store forgot by its cloud", () => {
    mockText = "/";
    mockRoomSkills = [REPORT, { ...GOLLUM, roomId: "11" }];
    render(<Menu />);
    const sets = screen
      .getAllByTestId("composer-skills-menu-set")
      .map((item) => item.textContent);
    expect(sets).toEqual(["Sales", "docspace"]);
  });

  it("folds a set on a click on its row and takes its skills off the arrows", () => {
    mockText = "/";
    mockRoomSkills = [REPORT, { ...GOLLUM, roomId: "11" }];
    render(<Menu />);
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-set")[0]);
    const names = screen
      .getAllByTestId("composer-skills-menu-item-name")
      .map((item) => item.textContent);
    expect(names).toEqual(["Gollum"]);
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(mockPick).toHaveBeenCalledWith("/gollum ");
  });

  it("unfolds every set while a query filters the list", () => {
    mockText = "/";
    const { rerender } = render(<Menu />);
    fireEvent.click(screen.getByTestId("composer-skills-menu-set"));
    expect(screen.queryByTestId("composer-skills-menu-item")).toBeNull();
    mockText = "/gol";
    rerender(<Menu />);
    expect(screen.getAllByTestId("composer-skills-menu-item")).toHaveLength(1);
  });

  it("matches the query against the readable name too", () => {
    mockText = "/sales";
    render(<Menu />);
    expect(screen.getAllByTestId("composer-skills-menu-item")).toHaveLength(1);
  });

  it("offers Manage skill sets only with a host picker, and stays open under it", () => {
    mockText = "/";
    const { rerender } = render(<Menu />);
    expect(screen.queryByTestId("composer-skills-menu-manage")).toBeNull();
    mockPickRooms = vi.fn();
    rerender(<Menu />);
    fireEvent.click(screen.getByTestId("composer-skills-menu-manage"));
    expect(mockPickRooms).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });

  it("draws a gear on every Manage row", () => {
    mockText = "/";
    mockPickRooms = vi.fn();
    mockPickKnowledge = vi.fn();
    mockPickFolder = vi.fn();
    render(<Menu />);
    for (const id of [
      "composer-skills-menu-manage",
      "composer-skills-menu-knowledge-manage",
      "composer-skills-menu-data-sources-manage",
    ]) {
      const icon = screen.getByTestId(id).querySelector("[data-icon]");
      expect(icon?.getAttribute("data-icon")).toBe("btn-gear");
    }
  });

  it("says under each sources caption what the assistant does with them", () => {
    mockText = "/";
    mockPickKnowledge = vi.fn();
    mockPickFolder = vi.fn();
    render(<Menu />);
    expect(
      screen.getByTestId("composer-skills-menu-knowledge-title")
    ).toHaveTextContent("KnowledgeBases");
    expect(
      screen.getByTestId("composer-skills-menu-knowledge-hint")
    ).toHaveTextContent("KnowledgeBasesHint");
    expect(
      screen.getByTestId("composer-skills-menu-data-sources-title")
    ).toHaveTextContent("DataSources");
    expect(
      screen.getByTestId("composer-skills-menu-data-sources-hint")
    ).toHaveTextContent("DataSourcesHint");
  });

  it("leaves out a sources section with nothing connected and no picker", () => {
    mockText = "/";
    render(<Menu />);
    expect(screen.queryByTestId("composer-skills-menu-knowledge")).toBeNull();
    expect(
      screen.queryByTestId("composer-skills-menu-data-sources")
    ).toBeNull();
  });

  it("lists the knowledge bases and disconnects one from its row, staying open", () => {
    mockText = "/";
    mockKnowledge = [
      { cloud: "docspace", room: { id: "20", name: "Handbook" } },
      { cloud: "docspace", room: { id: "21", name: "Contracts" } },
    ];
    render(<Menu />);
    const rows = screen.getAllByTestId("composer-skills-menu-knowledge-item");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Handbook",
      "Contracts",
    ]);
    const remove = screen.getAllByTestId(
      "composer-skills-menu-knowledge-remove"
    )[1];
    expect(fireEvent.mouseDown(remove)).toBe(false);
    fireEvent.click(remove);
    expect(mockDeselectKnowledge).toHaveBeenCalledWith("docspace", "21");
    expect(mockPick).not.toHaveBeenCalled();
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
    // No picker: the bases are listed, with no way to add one.
    expect(
      screen.queryByTestId("composer-skills-menu-knowledge-manage")
    ).toBeNull();
  });

  it("opens the host's knowledge picker, unless the picker is switched off", () => {
    mockText = "/";
    mockPickKnowledge = vi.fn();
    const { rerender } = render(<Menu />);
    fireEvent.click(
      screen.getByTestId("composer-skills-menu-knowledge-manage")
    );
    expect(mockPickKnowledge).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
    mockHideKnowledgePicker = true;
    rerender(<Menu />);
    expect(screen.queryByTestId("composer-skills-menu-knowledge")).toBeNull();
  });

  it("offers no way to disconnect a base the host keeps connected", () => {
    mockText = "/";
    mockKnowledge = [
      { cloud: "docspace", room: { id: "20", name: "Handbook" } },
    ];
    mockHideKnowledgeDisconnect = true;
    render(<Menu />);
    expect(
      screen.getByTestId("composer-skills-menu-knowledge-item")
    ).toHaveTextContent("Handbook");
    expect(
      screen.queryByTestId("composer-skills-menu-knowledge-remove")
    ).toBeNull();
  });

  it("lists the data sources, disconnects one and opens the host's folder picker", () => {
    mockText = "/";
    mockDataSources = [
      { cloud: "docspace", room: { id: "30", name: "Reports" } },
    ];
    mockPickFolder = vi.fn();
    render(<Menu />);
    expect(
      screen.getByTestId("composer-skills-menu-data-sources-item")
    ).toHaveTextContent("Reports");
    fireEvent.click(
      screen.getByTestId("composer-skills-menu-data-sources-remove")
    );
    expect(mockDeselectFolder).toHaveBeenCalledWith("docspace", "30");
    fireEvent.click(
      screen.getByTestId("composer-skills-menu-data-sources-manage")
    );
    expect(mockPickFolder).toHaveBeenCalledTimes(1);
  });

  it("draws a room among the data sources as a room, and a folder or an entry of no kind as a folder", () => {
    mockText = "/";
    mockDataSources = [
      { cloud: "docspace", room: { id: "11", name: "11", kind: "room" } },
      {
        cloud: "docspace",
        room: { id: "30", name: "Reports", kind: "folder" },
      },
      { cloud: "docspace", room: { id: "31", name: "Old" } },
    ];
    render(<Menu />);
    const rows = screen.getAllByTestId(
      "composer-skills-menu-data-sources-item"
    );
    expect(
      rows.map((row) =>
        row.querySelector("[data-icon]")?.getAttribute("data-icon")
      )
    ).toEqual(["btn-room", "source-context", "source-context"]);
    expect(
      screen
        .getAllByTestId("composer-skills-menu-data-sources-remove")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      "DisconnectRoom: 11",
      "DisconnectFolderContext: Reports",
      "DisconnectFolderContext: Old",
    ]);
  });

  it("offers no more data sources once the chat holds the limit", () => {
    mockText = "/";
    mockDataSources = Array.from({ length: 20 }, (_, i) => ({
      cloud: "docspace",
      room: { id: String(100 + i), name: `Folder ${i}` },
    }));
    mockPickFolder = vi.fn();
    render(<Menu />);
    expect(
      screen.getAllByTestId("composer-skills-menu-data-sources-item")
    ).toHaveLength(20);
    expect(
      screen.queryByTestId("composer-skills-menu-data-sources-manage")
    ).toBeNull();
  });

  it("narrows the sources by the query and hides their picker rows", () => {
    mockText = "/hand";
    mockKnowledge = [
      { cloud: "docspace", room: { id: "20", name: "Handbook" } },
      { cloud: "docspace", room: { id: "21", name: "Contracts" } },
    ];
    mockDataSources = [
      { cloud: "docspace", room: { id: "30", name: "Reports" } },
    ];
    mockPickKnowledge = vi.fn();
    mockPickFolder = vi.fn();
    render(<Menu />);
    expect(
      screen.getByTestId("composer-skills-menu-knowledge-item")
    ).toHaveTextContent("Handbook");
    expect(
      screen.queryByTestId("composer-skills-menu-knowledge-manage")
    ).toBeNull();
    expect(
      screen.queryByTestId("composer-skills-menu-data-sources")
    ).toBeNull();
  });

  it("keeps the sources out of the arrows' walk", () => {
    mockText = "/";
    mockKnowledge = [
      { cloud: "docspace", room: { id: "20", name: "Handbook" } },
    ];
    render(<Menu />);
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("disconnects a set from its row, without folding it, and drops its calls", () => {
    mockText = "/gollum hi /";
    render(<Menu />);
    const remove = screen.getByTestId("composer-skills-menu-set-remove");
    expect(fireEvent.mouseDown(remove)).toBe(false);
    fireEvent.click(remove);
    expect(mockDeselect).toHaveBeenCalledWith("docspace", "10");
    expect(mockDisconnected).toHaveBeenCalledWith("docspace", "10");
    expect(mockPick).toHaveBeenCalledWith("hi /");
    expect(screen.getByTestId("composer-skills-menu-set")).toHaveAttribute(
      "data-folded",
      "false"
    );
  });

  it("offers no way to disconnect a set the host keeps connected", () => {
    mockText = "/";
    mockHideDisconnect = true;
    render(<Menu />);
    expect(screen.queryByTestId("composer-skills-menu-set-remove")).toBeNull();
  });

  it("picks a skill on click, leaving the input focused", () => {
    mockText = "/";
    render(<Menu />);
    const item = screen.getAllByTestId("composer-skills-menu-item")[1];
    const mouseDown = fireEvent.mouseDown(item);
    expect(mouseDown).toBe(false);
    fireEvent.click(item);
    expect(mockPick).toHaveBeenCalledWith("/gollum ");
  });

  it("moves with the arrows and picks with Enter or Tab before the composer sees them", () => {
    mockText = "/";
    render(<Menu />);
    const options = () => screen.getAllByRole("option");
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
    act(() => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    expect(options()[1]).toHaveAttribute("aria-selected", "true");
    act(() => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      input.dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(true);
    expect(mockPick).toHaveBeenLastCalledWith("/sales-report ");
    act(() => {
      fireEvent.keyDown(input, { key: "ArrowUp" });
    });
    act(() => {
      fireEvent.keyDown(input, { key: "Tab" });
    });
    expect(mockPick).toHaveBeenLastCalledWith("/gollum ");
  });

  it("leaves the keys typed outside the composer input alone", () => {
    mockText = "/";
    render(<Menu />);
    // e.g. a dialog's field, or a host page input, while the draft ends in "/".
    const other = document.createElement("input");
    document.body.appendChild(other);
    for (const key of ["ArrowDown", "Enter", "Tab", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        other.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
    }
    other.remove();
    expect(mockPick).not.toHaveBeenCalled();
    expect(screen.getAllByRole("option")[0]).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });

  it("points the input at the list and at the highlighted row", () => {
    mockText = "/";
    const { rerender, unmount } = render(<Menu />);
    const listbox = screen.getByRole("listbox");
    const options = screen.getAllByRole("option");
    expect(listbox.id).not.toBe("");
    expect(new Set(options.map((o) => o.id)).size).toBe(options.length);
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);

    act(() => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);

    // Nothing to point at with no match, and nothing once the list closes.
    mockText = "/zzz";
    rerender(<Menu />);
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    expect(input).not.toHaveAttribute("aria-controls");
    mockText = "hello";
    rerender(<Menu />);
    expect(input).toHaveAttribute("aria-expanded", "false");

    unmount();
    expect(input).not.toHaveAttribute("aria-expanded");
    expect(input).not.toHaveAttribute("aria-autocomplete");
  });

  it("leaves Enter to the composer when nothing matches", () => {
    mockText = "/zzz";
    render(<Menu />);
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(mockPick).not.toHaveBeenCalled();
  });

  it("names no --text-tertiary in a class, which DocSpace shrinks to a caption", () => {
    mockText = "/";
    render(<Menu />);
    const menu = screen.getByTestId("composer-skills-menu");
    expect(menu.querySelector('[class*="--text-tertiary"]')).toBeNull();
  });

  it("stands off the input and grows with the list, as on the boards", () => {
    mockText = "/";
    render(<Menu />);
    const { className } = screen.getByTestId("composer-skills-menu");
    expect(className).toContain("mb-[var(--chat-skills-menu-gap,10px)]");
    expect(className).toContain(
      "max-h-[var(--chat-skills-menu-max-height,min(560px,60vh))]"
    );
    expect(className).toContain("w-[min(var(--chat-skills-menu-width,320px)");
  });

  it("shows a skill's description in its tooltip", () => {
    mockText = "/";
    mockRoomSkills = [
      skill("3", "long", "A long description. ".repeat(20).trim()),
    ];
    render(<Menu />);
    expect(
      screen.getByTestId("composer-skills-menu-tooltip")
    ).toHaveTextContent(mockRoomSkills[0].description);
  });

  it("filters by the query and says when nothing matches", () => {
    mockText = "/gol";
    const { rerender } = render(<Menu />);
    expect(screen.getAllByTestId("composer-skills-menu-item")).toHaveLength(1);
    mockText = "/zzz";
    rerender(<Menu />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoMatchingSkills"
    );
  });

  it("says when no skill set is connected", () => {
    mockText = "/";
    mockRoomSkills = [];
    mockSelected = [];
    render(<Menu />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoConnectedSkills"
    );
  });

  it("lists a connected set with no skill as a group with no rows", () => {
    mockText = "/";
    mockRoomSkills = [REPORT];
    mockSelected = [
      { cloud: "docspace", room: { id: "10", name: "Sales" } },
      { cloud: "docspace", room: { id: "12", name: "Empty set" } },
    ];
    render(<Menu />);
    expect(
      screen
        .getAllByTestId("composer-skills-menu-set")
        .map((row) => row.textContent)
    ).toEqual(["Sales", "Empty set"]);
    expect(screen.getAllByTestId("composer-skills-menu-item")).toHaveLength(1);
    // Its bin disconnects it like any other set.
    fireEvent.click(
      screen.getAllByTestId("composer-skills-menu-set-remove")[1]
    );
    expect(mockDeselect).toHaveBeenCalledWith("docspace", "12");
  });

  it("leaves a set with no match out while a query filters the list", () => {
    mockText = "/sales";
    mockSelected = [
      { cloud: "docspace", room: { id: "10", name: "Sales" } },
      { cloud: "docspace", room: { id: "12", name: "Empty set" } },
    ];
    render(<Menu />);
    expect(
      screen
        .getAllByTestId("composer-skills-menu-set")
        .map((row) => row.textContent)
    ).toEqual(["Sales"]);
  });

  it("hides on Escape until the query changes", () => {
    mockText = "/";
    const { rerender } = render(<Menu />);
    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    expect(screen.queryByTestId("composer-skills-menu")).toBeNull();
    mockText = "/s";
    rerender(<Menu />);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });

  it("opens on the next bare slash once the draft has left the command", () => {
    mockText = "/";
    const { rerender } = render(<Menu />);
    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    mockText = "";
    rerender(<Menu />);
    mockText = "/";
    rerender(<Menu />);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });

  it("keeps a called skill listed, ticked, and offers the others", () => {
    mockText = "/gollum /";
    render(<Menu />);
    const items = screen.getAllByTestId("composer-skills-menu-item");
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
    ]);
    expect(
      screen.getAllByTestId("composer-skills-menu-item-check")
    ).toHaveLength(1);
    fireEvent.click(items[0]);
    expect(mockPick).toHaveBeenCalledWith("/gollum /sales-report ");
  });

  it("takes a called skill out of the draft on a second pick, keeping the query", () => {
    mockText = "do /gollum /sales-report it /";
    render(<Menu />);
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[1]);
    expect(mockPick).toHaveBeenCalledWith("do /sales-report it /");
  });

  it("tells skills named alike apart by id: a pick ticks only that one", () => {
    const twin = { ...GOLLUM, id: "9" };
    mockRoomSkills = [GOLLUM, twin];
    mockText = "/";
    const { rerender } = render(<Menu />);
    const checked = () =>
      screen
        .getAllByTestId("composer-skills-menu-item")
        .map((item) => item.getAttribute("aria-checked"));

    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[1]);
    expect(mockPick).toHaveBeenLastCalledWith("/gollum ");
    mockText = "/gollum /";
    rerender(<Menu />);
    expect(checked()).toEqual(["false", "true"]);

    // The other one adds a call of its own; taking one out leaves the other.
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[0]);
    expect(mockPick).toHaveBeenLastCalledWith("/gollum /gollum ");
    mockText = "/gollum /gollum /";
    rerender(<Menu />);
    expect(checked()).toEqual(["true", "true"]);
    fireEvent.click(screen.getAllByTestId("composer-skills-menu-item")[1]);
    expect(mockPick).toHaveBeenLastCalledWith("/gollum /");
    mockText = "/gollum /";
    rerender(<Menu />);
    expect(checked()).toEqual(["true", "false"]);
  });
});
