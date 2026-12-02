// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  rehypeSkillRefs,
  skillLabel,
  splitSkillRefs,
  SKILL_TEXT_TAG,
} from "../skill-refs";
import { SkillNamesProvider, SkillText } from "../SkillRefs";

const known = (name: string) => name === "draft-proposal" || name === "sum";
const skills = (text: string, typing = false) =>
  splitSkillRefs(text, known, { typing })
    .filter((part) => part.isSkill)
    .map((part) => part.text);

describe("skillLabel", () => {
  it("reads a skill's name as words", () => {
    expect(skillLabel("document-summary")).toBe("Document summary");
    expect(skillLabel("gollum")).toBe("Gollum");
    expect(skillLabel("---")).toBe("---");
  });
});

describe("splitSkillRefs", () => {
  it("sets apart the known skills and keeps the whole text", () => {
    const text = "First /sum the file, then /draft-proposal it";
    const parts = splitSkillRefs(text, known);
    expect(parts.map((part) => part.text).join("")).toBe(text);
    expect(skills(text)).toEqual(["/sum", "/draft-proposal"]);
  });

  it("leaves unknown slash words, paths and glued slashes plain", () => {
    expect(skills("cd /usr/bin and/or /other")).toEqual([]);
  });

  it("keeps punctuation after a skill out of it", () => {
    expect(skills("use /sum, then (/draft-proposal).")).toEqual(["/sum"]);
    expect(skills("run /draft-proposal.")).toEqual(["/draft-proposal"]);
  });

  it("counts the slash word being typed at the end only when asked", () => {
    expect(skills("/sum then /dr")).toEqual(["/sum"]);
    expect(skills("/sum then /dr", true)).toEqual(["/sum", "/dr"]);
    expect(skills("/sum then /", true)).toEqual(["/sum", "/"]);
    expect(skills("/dr then", true)).toEqual([]);
  });
});

describe("rehypeSkillRefs", () => {
  it("wraps texts with a slash word, but not code or links", () => {
    const text = (value: string) => ({ type: "text", value });
    const el = (tagName: string, children: unknown[]) => ({
      type: "element",
      tagName,
      properties: {},
      children,
    });
    const tree = {
      type: "root",
      children: [
        el("p", [text("run /sum now"), el("code", [text("/sum")])]),
        el("p", [text("no skill here"), el("a", [text("/sum")])]),
      ],
    };
    rehypeSkillRefs()(tree);
    const tags = tree.children.map((p) =>
      (p.children as { tagName?: string; type: string }[]).map(
        (child) => child.tagName ?? child.type
      )
    );
    expect(tags).toEqual([
      [SKILL_TEXT_TAG, "code"],
      ["text", "a"],
    ]);
  });
});

describe("SkillText", () => {
  it("colours the skills the provider names", () => {
    render(
      <SkillNamesProvider value={new Set(["sum"])}>
        <p data-testid="text">
          <SkillText>run /sum and /other</SkillText>
        </p>
      </SkillNamesProvider>
    );
    expect(screen.getByTestId("text")).toHaveTextContent("run /sum and /other");
    expect(screen.getByTestId("skill-ref")).toHaveTextContent(/^\/sum$/);
  });

  it("draws plain text outside a provider", () => {
    render(<SkillText>run /sum</SkillText>);
    expect(screen.queryByTestId("skill-ref")).toBeNull();
  });
});
