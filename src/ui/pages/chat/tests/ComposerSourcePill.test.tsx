// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

type IconProps = { iconName: string; color?: string; className?: string };
let mockIcons: IconProps[] = [];

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    IconButton: (props: IconProps) => {
      mockIcons.push(props);
      return <span data-testid={`icon-btn-${props.iconName}`} />;
    },
  }),
}));

import { ComposerSourcePill } from "../sub-components/ComposerSourcePill";

describe("ComposerSourcePill", () => {
  beforeEach(() => {
    mockIcons = [];
  });

  it("shows a connected source with its role glyph and a chevron", () => {
    render(
      <ComposerSourcePill
        kind="skills"
        label="Vacations"
        meta="4/5"
        data-testid="pill"
      />
    );
    const pill = screen.getByTestId("pill");
    expect(pill).toHaveAttribute("role", "button");
    expect(pill).toHaveAttribute("title", "Vacations");
    expect(pill).toHaveAttribute("data-source-kind", "skills");
    expect(pill).not.toHaveAttribute("data-empty");
    expect(pill).toHaveTextContent("Vacations");
    expect(pill).toHaveTextContent("4/5");
    expect(screen.getByTestId("icon-btn-source-skills")).toBeInTheDocument();
    expect(screen.getByTestId("icon-btn-arrow")).toBeInTheDocument();
    expect(mockIcons[0].color).toBe("var(--chat-source-skills-icon-color)");
    expect(pill.className).toContain("--chat-source-skills-background-color");
  });

  it("shows an empty slot dashed, without a chevron, still with its glyph", () => {
    render(
      <ComposerSourcePill
        kind="knowledge"
        label="Knowledge"
        empty
        data-testid="pill"
      />
    );
    const pill = screen.getByTestId("pill");
    expect(pill).toHaveAttribute("data-empty", "true");
    expect(pill.className).toContain("border-dashed");
    expect(pill.className).not.toContain(
      "--chat-source-knowledge-background-color"
    );
    expect(screen.getByTestId("icon-btn-source-knowledge")).toBeInTheDocument();
    expect(screen.queryByTestId("icon-btn-arrow")).toBeNull();
  });

  it("turns the chevron and marks the border while its menu is open", () => {
    render(
      <ComposerSourcePill kind="context" label="Q3" isOpen data-testid="pill" />
    );
    expect(screen.getByTestId("pill").className).toContain(
      "--input-active-border-color"
    );
    const arrow = mockIcons.find((icon) => icon.iconName === "arrow");
    expect(arrow?.className).toContain("rotate-180");
  });

  it("takes a title of its own and passes the rest through", () => {
    const onClick = vi.fn();
    render(
      <ComposerSourcePill
        kind="skills"
        label="Skills"
        title="Vacations, Roadmaps"
        onClick={onClick}
        className="extra"
        data-testid="pill"
      />
    );
    const pill = screen.getByTestId("pill");
    expect(pill).toHaveAttribute("title", "Vacations, Roadmaps");
    expect(pill.className).toContain("extra");
    fireEvent.click(pill);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
