// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

let mockText = "";
let mockRoomSkills: { id: string; name: string }[] = [];
let mockDisabled: string[] = [];

vi.mock("@assistant-ui/react", () => ({
  useAuiState: (selector: (s: { composer: { text: string } }) => unknown) =>
    selector({ composer: { text: mockText } }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector: (s: Record<string, unknown>) => unknown) =>
      selector({ roomSkills: mockRoomSkills, disabledSkillIds: mockDisabled }),
  }),
}));

import { ComposerInputHighlights } from "../sub-components/ComposerInputHighlights";

const input = document.createElement("textarea");
const Highlights = () => (
  <ComposerInputHighlights inputRef={{ current: input }} />
);
const coloured = () =>
  Array.from(
    screen
      .getByTestId("composer-input-highlights")
      .querySelectorAll(".aui-skill-ref"),
    (el) => el.textContent
  );

describe("ComposerInputHighlights", () => {
  beforeEach(() => {
    mockText = "";
    mockRoomSkills = [
      { id: "1", name: "sum" },
      { id: "2", name: "draft" },
    ];
    mockDisabled = [];
    input.className = "";
  });

  it("renders nothing and leaves the input alone while no skill is called", () => {
    mockText = "hello and/or /unknown there";
    const { container } = render(<Highlights />);
    expect(container).toBeEmptyDOMElement();
    expect(input).not.toHaveClass("composer-input-highlighted");
  });

  it("colours the called skills and the slash word being typed", () => {
    mockText = "First /sum it, then /draft now /";
    render(<Highlights />);
    expect(coloured()).toEqual(["/sum", "/draft", "/"]);
    expect(input).toHaveClass("composer-input-highlighted");
  });

  it("hands the input its own text back once the draft calls no skill", () => {
    mockText = "/sum it";
    const { rerender } = render(<Highlights />);
    mockText = "it";
    rerender(<Highlights />);
    expect(input).not.toHaveClass("composer-input-highlighted");
  });

  it("ignores switched-off skills and a chat without skills", () => {
    mockText = "/sum it";
    mockDisabled = ["1"];
    const { container, rerender } = render(<Highlights />);
    expect(container).toBeEmptyDOMElement();
    mockText = "/";
    mockRoomSkills = [];
    rerender(<Highlights />);
    expect(container).toBeEmptyDOMElement();
  });
});
