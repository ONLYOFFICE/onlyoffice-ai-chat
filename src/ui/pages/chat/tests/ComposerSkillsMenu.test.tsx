// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ConnectedRoomSkill } from "../../../../core/storage";

let mockText = "";
let mockRoomSkills: ConnectedRoomSkill[] = [];
let mockDisabled: string[] = [];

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
  ComposerSkillsMenu,
  filterChatSkills,
  getSlashQuery,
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
    expect(getSlashQuery("hello /")).toBeNull();
    expect(getSlashQuery("")).toBeNull();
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
  });

  it("renders nothing unless the draft starts with a slash", () => {
    mockText = "hello";
    const { container } = render(<ComposerSkillsMenu />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists each skill on one line: its name, then its description", () => {
    mockText = "/";
    render(<ComposerSkillsMenu />);
    const items = screen.getAllByTestId("composer-skills-menu-item");
    expect(items).toHaveLength(2);
    expect(
      screen.getAllByTestId("composer-skills-menu-item-name")[0]
    ).toHaveTextContent(/^sales-report$/);
    expect(
      screen.getAllByTestId("composer-skills-menu-item-description")[0]
    ).toHaveTextContent("Writes the weekly sales report.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("names no --text-tertiary in a class, which DocSpace shrinks to a caption", () => {
    mockText = "/";
    render(<ComposerSkillsMenu />);
    const menu = screen.getByTestId("composer-skills-menu");
    expect(menu.querySelector('[class*="--text-tertiary"]')).toBeNull();
  });

  it("shows a skill's description in its tooltip", () => {
    mockText = "/";
    mockRoomSkills = [
      skill("3", "long", "A long description. ".repeat(20).trim()),
    ];
    render(<ComposerSkillsMenu />);
    expect(
      screen.getByTestId("composer-skills-menu-tooltip")
    ).toHaveTextContent(mockRoomSkills[0].description);
  });

  it("filters by the query and says when nothing matches", () => {
    mockText = "/gol";
    const { rerender } = render(<ComposerSkillsMenu />);
    expect(screen.getAllByTestId("composer-skills-menu-item")).toHaveLength(1);
    mockText = "/zzz";
    rerender(<ComposerSkillsMenu />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoMatchingSkills"
    );
  });

  it("says when no skill is connected", () => {
    mockText = "/";
    mockRoomSkills = [];
    render(<ComposerSkillsMenu />);
    expect(screen.getByTestId("composer-skills-menu-empty")).toHaveTextContent(
      "NoConnectedSkills"
    );
  });

  it("hides on Escape until the query changes", () => {
    mockText = "/";
    const { rerender } = render(<ComposerSkillsMenu />);
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByTestId("composer-skills-menu")).toBeNull();
    mockText = "/s";
    rerender(<ComposerSkillsMenu />);
    expect(screen.getByTestId("composer-skills-menu")).toBeInTheDocument();
  });
});
