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

/** The menu next to a composer input, which the keys are typed into. */
const input = document.createElement("textarea");
document.body.appendChild(input);
const inputRef = { current: input };
const Menu = () => (
  <ComposerSkillsMenu onPick={mockPick} inputRef={inputRef} />
);

describe("ComposerSkillsMenu", () => {
  beforeEach(() => {
    mockText = "";
    mockRoomSkills = [REPORT, GOLLUM];
    mockDisabled = [];
    mockPick.mockClear();
  });

  it("renders nothing unless the word being typed starts with a slash", () => {
    mockText = "hello";
    const { container } = render(<Menu />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists each skill on one line: its name, then its description", () => {
    mockText = "/";
    render(<Menu />);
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

  it("says when no skill is connected", () => {
    mockText = "/";
    mockRoomSkills = [];
    render(<Menu />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoConnectedSkills"
    );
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

  it("offers a second skill after the first, without the one already called", () => {
    mockText = "/gollum /";
    render(<Menu />);
    const names = screen
      .getAllByTestId("composer-skills-menu-item-name")
      .map((item) => item.textContent);
    expect(names).toEqual(["sales-report"]);
    fireEvent.click(screen.getByTestId("composer-skills-menu-item"));
    expect(mockPick).toHaveBeenCalledWith("/gollum /sales-report ");
  });
});
