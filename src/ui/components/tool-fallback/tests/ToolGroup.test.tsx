// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ToolGroup, useIsInToolGroup } from "../tool-group";

type Part = Record<string, unknown>;
let message: { content: Part[]; status?: { type: string } };

vi.mock("@assistant-ui/react", () => ({
  useAuiState: (selector: (s: { message: unknown }) => unknown) =>
    selector({ message }),
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, isRTL: false }),
}));

vi.mock("../use-tool-source", () => ({
  useToolSourceResolver: () => (toolName: string) => {
    const [type, ...rest] = toolName.split("_");
    const builtin = toolName.startsWith("web_");
    return {
      type: builtin ? "" : type,
      name: builtin ? toolName : rest.join("_"),
      displayName: toolName,
      sourceLabel: builtin
        ? "ONLYOFFICE"
        : type === "docspace"
          ? "DocSpace"
          : type,
    };
  },
}));

vi.mock("../../icon", () => ({
  Icon: ({ name }: { name: string }) => (
    <span data-testid={`icon-${name}`}>{name}</span>
  ),
}));

const call = (
  intent: string,
  result?: unknown,
  toolName = "docspace_read"
) => ({
  type: "tool-call",
  toolName,
  argsText: JSON.stringify({ aiChatIntent: intent, id: 1 }),
  result,
});

const Row = () => (
  <div data-testid="row" data-in-group={String(useIsInToolGroup())} />
);

const renderGroup = (start: number, end: number) =>
  render(
    <ToolGroup startIndex={start} endIndex={end}>
      <Row />
      <Row />
    </ToolGroup>
  );

describe("ToolGroup", () => {
  beforeEach(() => {
    message = { content: [], status: { type: "complete" } };
  });

  it("starts collapsed and toggles open and closed", () => {
    message.content = [call("Read A", "ok"), call("Read B", "ok")];
    renderGroup(0, 1);
    const header = screen.getByTestId("tool-group-header");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("tool-group-list")).toBeNull();
    fireEvent.click(header);
    expect(screen.getByTestId("tool-group-list")).toBeTruthy();
    fireEvent.click(header);
    expect(screen.queryByTestId("tool-group-list")).toBeNull();
  });

  it("renders a lone call unwrapped", () => {
    message.content = [{ type: "text", text: "hi" }, call("Read", "ok")];
    renderGroup(1, 1);
    expect(screen.queryByTestId("tool-group")).toBeNull();
    expect(screen.getAllByTestId("row")[0].dataset.inGroup).toBe("false");
  });

  it("labels a finished multi-source group by source", () => {
    message.content = [
      call("Read A", "ok"),
      call("Search", "ok", "web_search"),
      call("Read B", "ok"),
    ];
    renderGroup(0, 2);
    expect(screen.getByTestId("tool-group-label").textContent).toBe(
      "DocSpace: 2 · WebSearch: 1"
    );
    expect(screen.queryByTestId("row")).toBeNull();

    fireEvent.click(screen.getByTestId("tool-group-header"));
    const rows = screen.getAllByTestId("row");
    expect(rows).toHaveLength(2);
    expect(rows[0].dataset.inGroup).toBe("true");
  });

  it("labels a finished single-source group with the last intent", () => {
    message.content = [call("Read A", "ok"), call("Set file order.", "ok")];
    renderGroup(0, 1);
    // The test `t` returns keys, so only the key reaches the label here.
    expect(screen.getByTestId("tool-group-label").textContent).toBe(
      "ToolGroupSingleSource"
    );
  });

  it("labels a running group with the pending call's intent", () => {
    message.content = [call("Read A", "ok"), call("Checking page sizes…")];
    message.status = { type: "running" };
    renderGroup(0, 1);
    expect(screen.getByTestId("tool-group-label").textContent).toContain(
      "Checking page sizes"
    );
    expect(screen.getByTestId("loading-dots")).toBeTruthy();
  });

  it("keeps image generation visible", () => {
    message.content = [
      call("Read A", "ok"),
      call("Draw", undefined, "generate_image"),
    ];
    renderGroup(0, 1);
    expect(screen.queryByTestId("tool-group")).toBeNull();
  });
});
