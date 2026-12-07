// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { useEffect } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  ToolGroup,
  useIsInCollapsedToolGroup,
  useIsInToolGroup,
} from "../tool-group";

type Part = Record<string, unknown>;
let message: { content: Part[]; status?: { type: string } };

vi.mock("@assistant-ui/react", () => ({
  useAuiState: (selector: (s: { message: unknown }) => unknown) =>
    selector({ message }),
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, isRTL: false }),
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
  <div
    data-testid="row"
    data-in-group={String(useIsInToolGroup())}
    data-collapsed={String(useIsInCollapsedToolGroup())}
  />
);

const renderGroup = (start: number, end: number) =>
  render(
    <ToolGroup startIndex={start} endIndex={end}>
      {Array.from({ length: end - start + 1 }, (_, i) => (
        <Row key={i} />
      ))}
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

  it("keeps the calls mounted while collapsed and tells them so", () => {
    message.content = [call("Read A", "ok"), call("Read B", "ok")];
    renderGroup(0, 1);
    const rows = screen.getAllByTestId("row");
    expect(rows).toHaveLength(2);
    expect(rows[0].dataset.inGroup).toBe("true");
    expect(rows[0].dataset.collapsed).toBe("true");

    fireEvent.click(screen.getByTestId("tool-group-header"));
    expect(screen.getAllByTestId("row")[0].dataset.collapsed).toBe("false");
  });

  it("renders a lone call unwrapped", () => {
    message.content = [{ type: "text", text: "hi" }, call("Read", "ok")];
    renderGroup(1, 1);
    expect(screen.queryByTestId("tool-group")).toBeNull();
    expect(screen.getAllByTestId("row")[0].dataset.inGroup).toBe("false");
  });

  it("labels the group with the action count only", () => {
    message.content = [
      call("Read A", "ok"),
      call("Search", "ok", "web_search"),
      call("Set file order.", "ok"),
    ];
    renderGroup(0, 2);
    // The test `t` returns keys, so only the key reaches the label here.
    expect(screen.getByTestId("tool-group-label").textContent).toBe(
      "ToolGroupActions"
    );
    expect(screen.getByTestId("tool-group").dataset.count).toBe("3");
    expect(screen.queryByTestId("loading-dots")).toBeNull();
  });

  it("is open with dots while a call runs, and closes once the run is done", () => {
    message.content = [call("Read A", "ok"), call("Checking page sizes…")];
    message.status = { type: "running" };
    const view = renderGroup(0, 1);
    expect(screen.getByTestId("tool-group-label").textContent).toContain(
      "ToolGroupActions"
    );
    expect(screen.getByTestId("loading-dots")).toBeTruthy();
    expect(screen.getByTestId("tool-group-list")).toBeTruthy();

    message = {
      content: [call("Read A", "ok"), call("Checking page sizes…", "ok")],
      status: { type: "complete" },
    };
    view.rerender(
      <ToolGroup startIndex={0} endIndex={1}>
        <Row key={0} />
        <Row key={1} />
      </ToolGroup>
    );
    expect(screen.queryByTestId("loading-dots")).toBeNull();
    expect(screen.queryByTestId("tool-group-list")).toBeNull();
  });

  it("stays as the reader left it when the run ends", () => {
    message.content = [call("Read A", "ok"), call("Read B")];
    message.status = { type: "running" };
    renderGroup(0, 1);
    const header = screen.getByTestId("tool-group-header");
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
  });

  it.each([
    { type: "incomplete", reason: "cancelled" },
    { type: "incomplete", reason: "error" },
    { type: "complete" },
  ])(
    "does not run a call left without a result once the reply is $type",
    (status) => {
      message.content = [
        call("Read A", JSON.stringify({ data: { error: "boom" } })),
        call("Read B"),
      ];
      message.status = status;
      renderGroup(0, 1);
      expect(screen.queryByTestId("loading-dots")).toBeNull();
      expect(screen.getByTestId("icon-status.error")).toBeTruthy();
    }
  );

  it("runs a call paused on the user, on the last reply only", () => {
    message.content = [call("Read A", "ok"), call("Read B")];
    message.status = { type: "requires-action" };
    const view = renderGroup(0, 1);
    expect(screen.getByTestId("loading-dots")).toBeTruthy();
    view.unmount();

    (message as { isLast?: boolean }).isLast = false;
    renderGroup(0, 1);
    expect(screen.queryByTestId("loading-dots")).toBeNull();
  });

  it("keeps the first call mounted when a second one makes it a group", () => {
    let mounts = 0;
    const Counted = () => {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <div data-testid="counted" />;
    };
    message.content = [call("Read A", "ok")];
    message.status = { type: "running" };
    const view = render(
      <ToolGroup startIndex={0} endIndex={0}>
        <Counted key="a" />
      </ToolGroup>
    );
    expect(screen.queryByTestId("tool-group")).toBeNull();

    message = {
      content: [call("Read A", "ok"), call("Read B")],
      status: { type: "running" },
    };
    view.rerender(
      <ToolGroup startIndex={0} endIndex={1}>
        <Counted key="a" />
        <Row key="b" />
      </ToolGroup>
    );
    expect(screen.getByTestId("tool-group")).toBeTruthy();
    expect(mounts).toBe(1);
  });

  it.each(["generate_image", "ask_user_question"])(
    "keeps %s out of the group and splits the run on it",
    (toolName) => {
      message.content = [
        call("Read A", "ok"),
        call("Read B", "ok"),
        call("Alone", undefined, toolName),
        call("Read C", "ok"),
        call("Read D", "ok"),
        call("Read E", "ok"),
      ];
      renderGroup(0, 5);
      const groups = screen.getAllByTestId("tool-group");
      expect(groups.map((g) => g.dataset.count)).toEqual(["2", "3"]);
      const rows = screen.getAllByTestId("row");
      expect(rows.map((r) => r.dataset.inGroup)).toEqual([
        "true",
        "true",
        "false",
        "true",
        "true",
        "true",
      ]);
      // In reply order: group, the lone call, group.
      expect(
        groups[0].compareDocumentPosition(rows[2]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        rows[2].compareDocumentPosition(groups[1]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
  );

  it("does not count the calls a program made", () => {
    message.content = [
      {
        type: "tool-call",
        toolName: "run_program",
        toolCallId: "p1",
        result: "ok",
        artifact: { program: { provider: "openai" } },
      },
      {
        ...call("Inside", "ok"),
        toolCallId: "c1",
        artifact: { caller: "p1" },
      },
      call("Read A", "ok"),
    ];
    renderGroup(0, 2);
    expect(screen.getByTestId("tool-group").dataset.count).toBe("2");
  });

  it("leaves a call next to a lone one unwrapped", () => {
    message.content = [
      call("Read A", "ok"),
      call("Ask", undefined, "ask_user_question"),
    ];
    renderGroup(0, 1);
    expect(screen.queryByTestId("tool-group")).toBeNull();
  });
});
