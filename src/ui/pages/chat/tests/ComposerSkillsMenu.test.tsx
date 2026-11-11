// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ConnectedRoomSkill } from "../../../../core/storage";

let mockText = "";
let mockRoomSkills: ConnectedRoomSkill[] = [];
let mockDisabled: string[] = [];
const mockPick = vi.fn();

vi.mock("@assistant-ui/react", () => ({
  useComposer: (selector: (s: { text: string }) => unknown) =>
    selector({ text: mockText }),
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

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector: (s: Record<string, unknown>) => unknown) =>
      selector({ roomSkills: mockRoomSkills, disabledSkillIds: mockDisabled }),
  }),
}));

import {
  applySkillPick,
  ComposerSkillsMenu,
  filterChatSkills,
  getCalledSkillNames,
  getSlashQuery,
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

describe("ComposerSkillsMenu", () => {
  beforeEach(() => {
    mockText = "";
    mockRoomSkills = [REPORT, GOLLUM];
    mockDisabled = [];
    mockPick.mockClear();
  });

  it("renders nothing unless the word being typed starts with a slash", () => {
    mockText = "hello";
    const { container } = render(<ComposerSkillsMenu onPick={mockPick} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists each skill on one line: its name, then its description", () => {
    mockText = "/";
    render(<ComposerSkillsMenu onPick={mockPick} />);
    const items = screen.getAllByTestId("composer-skills-menu-item");
    expect(items).toHaveLength(2);
    expect(
      screen.getAllByTestId("composer-skills-menu-item-name")[0]
    ).toHaveTextContent(/^sales-report$/);
    expect(
      screen.getAllByTestId("composer-skills-menu-item-description")[0]
    ).toHaveTextContent("Writes the weekly sales report.");
  });

  it("picks a skill on click, leaving the input focused", () => {
    mockText = "/";
    render(<ComposerSkillsMenu onPick={mockPick} />);
    const item = screen.getAllByTestId("composer-skills-menu-item")[1];
    const mouseDown = fireEvent.mouseDown(item);
    expect(mouseDown).toBe(false);
    fireEvent.click(item);
    expect(mockPick).toHaveBeenCalledWith("/gollum ");
  });

  it("moves with the arrows and picks with Enter or Tab before the composer sees them", () => {
    mockText = "/";
    render(<ComposerSkillsMenu onPick={mockPick} />);
    const options = () => screen.getAllByRole("option");
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowDown" });
    });
    expect(options()[1]).toHaveAttribute("aria-selected", "true");
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowDown" });
    });
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(true);
    expect(mockPick).toHaveBeenLastCalledWith("/sales-report ");
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowUp" });
    });
    act(() => {
      fireEvent.keyDown(window, { key: "Tab" });
    });
    expect(mockPick).toHaveBeenLastCalledWith("/gollum ");
  });

  it("leaves Enter to the composer when nothing matches", () => {
    mockText = "/zzz";
    render(<ComposerSkillsMenu onPick={mockPick} />);
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      cancelable: true,
    });
    window.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(mockPick).not.toHaveBeenCalled();
  });

  it("names no --text-tertiary in a class, which DocSpace shrinks to a caption", () => {
    mockText = "/";
    render(<ComposerSkillsMenu onPick={mockPick} />);
    const menu = screen.getByTestId("composer-skills-menu");
    expect(menu.querySelector('[class*="--text-tertiary"]')).toBeNull();
  });

  it("shows a skill's description in its tooltip", () => {
    mockText = "/";
    mockRoomSkills = [
      skill("3", "long", "A long description. ".repeat(20).trim()),
    ];
    render(<ComposerSkillsMenu onPick={mockPick} />);
    expect(
      screen.getByTestId("composer-skills-menu-tooltip")
    ).toHaveTextContent(mockRoomSkills[0].description);
  });

  it("filters by the query and says when nothing matches", () => {
    mockText = "/gol";
    const { rerender } = render(<ComposerSkillsMenu onPick={mockPick} />);
    expect(screen.getAllByTestId("composer-skills-menu-item")).toHaveLength(1);
    mockText = "/zzz";
    rerender(<ComposerSkillsMenu onPick={mockPick} />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoMatchingSkills"
    );
  });

  it("says when no skill is connected", () => {
    mockText = "/";
    mockRoomSkills = [];
    render(<ComposerSkillsMenu onPick={mockPick} />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoConnectedSkills"
    );
  });

  it("hides on Escape until the query changes", () => {
    mockText = "/";
    const { rerender } = render(<ComposerSkillsMenu onPick={mockPick} />);
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByTestId("composer-skills-menu")).toBeNull();
    mockText = "/s";
    rerender(<ComposerSkillsMenu onPick={mockPick} />);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });

  it("opens on the next bare slash once the draft has left the command", () => {
    mockText = "/";
    const { rerender } = render(<ComposerSkillsMenu onPick={mockPick} />);
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    mockText = "";
    rerender(<ComposerSkillsMenu onPick={mockPick} />);
    mockText = "/";
    rerender(<ComposerSkillsMenu onPick={mockPick} />);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });

  it("offers a second skill after the first, without the one already called", () => {
    mockText = "/gollum /";
    render(<ComposerSkillsMenu onPick={mockPick} />);
    const names = screen
      .getAllByTestId("composer-skills-menu-item-name")
      .map((item) => item.textContent);
    expect(names).toEqual(["sales-report"]);
    fireEvent.click(screen.getByTestId("composer-skills-menu-item"));
    expect(mockPick).toHaveBeenCalledWith("/gollum /sales-report ");
  });
});
