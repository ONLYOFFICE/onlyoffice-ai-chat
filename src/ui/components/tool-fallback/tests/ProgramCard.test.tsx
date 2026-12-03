// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type {
  ThreadMessageLike,
  ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { RUN_PROGRAM_TOOL } from "../../../../shared/programmatic-tools";
import { TOOL_INTENT_FIELD } from "../../../../shared/tool-intent";

vi.mock("../../icon", () => ({
  Icon: ({ name }: { name: string }) => (
    <span data-testid={`icon-${name}`}>{name}</span>
  ),
}));

vi.mock("../index", () => ({
  ToolFallback: ({ toolName }: { toolName: string }) => (
    <div data-testid="tool-fallback">{toolName}</div>
  ),
}));

const copySpy = vi.fn();
vi.mock("../../markdown/hooks/useCopyToClipboard", () => ({
  default: () => ({ isCopied: false, copyToClipboard: copySpy }),
}));

let content: unknown[] = [];
vi.mock("@assistant-ui/react", () => ({
  useAuiState: (
    selector: (s: { message: { content: unknown[] } }) => unknown
  ) => selector({ message: { content } }),
}));

import { ProgramCard } from "../program-card";
import { ToolCall } from "../tool-call";

type Props = ToolCallMessagePartProps;

const call = (id: string, intent?: string, result?: string) => ({
  type: "tool-call",
  toolCallId: id,
  toolName: "get_demand",
  args: intent ? { [TOOL_INTENT_FIELD]: intent } : {},
  argsText: "{}",
  artifact: { caller: "prog_1" },
  ...(result === undefined ? {} : { result }),
});

const calls = (n: number) =>
  Array.from({ length: n }, (_, i) => call(`c${i}`, `Reading ${i}...`, "ok"));

describe("ProgramCard", () => {
  it("names the last call's intent while the program runs", () => {
    render(<ProgramCard code="x" calls={calls(2)} />);
    expect(screen.getByTestId("program-call-label").textContent).toContain(
      "Program · Reading 1"
    );
    expect(screen.getByTestId("loading-dots")).toBeTruthy();
    // no toggle until it is over
    fireEvent.click(screen.getByTestId("program-call-header"));
    expect(screen.queryByTestId("program-call-body")).toBeNull();
  });

  it("counts the calls once the program is done", () => {
    render(<ProgramCard code="x" result="42" calls={calls(2)} />);
    const label = screen.getByTestId("program-call-label").textContent;
    expect(label).toBe("Program · ProgramCalls");
    expect(screen.queryByTestId("loading-dots")).toBeNull();
  });

  it("says so when the program did not finish", () => {
    render(<ProgramCard code="x" result="boom" isError calls={[]} />);
    expect(screen.getByTestId("program-call-label").textContent).toBe(
      "ProgramNotFinished"
    );
    expect(screen.getByTestId("icon-status.error")).toBeTruthy();
  });

  it("opens to the calls, the folded code and the output", () => {
    render(<ProgramCard code="print(1)" result="1" calls={calls(5)} />);
    fireEvent.click(screen.getByTestId("program-call-header"));

    expect(screen.getAllByTestId("tool-fallback")).toHaveLength(3);
    fireEvent.click(screen.getByTestId("program-call-show-more"));
    expect(screen.getAllByTestId("tool-fallback")).toHaveLength(5);
    expect(screen.queryByTestId("program-call-show-more")).toBeNull();

    expect(screen.getByTestId("program-call-output").textContent).toBe("1");
    expect(screen.queryByTestId("program-call-code")).toBeNull();
    fireEvent.click(screen.getByTestId("program-call-code-header"));
    expect(screen.getByTestId("program-call-code").textContent).toBe(
      "print(1)"
    );

    // copying the code leaves it open
    fireEvent.click(screen.getByTestId("program-call-copy-code-button"));
    expect(copySpy).toHaveBeenCalledWith("print(1)");
    expect(screen.getByTestId("program-call-code")).toBeTruthy();
  });
});

describe("ToolCall", () => {
  const program = {
    type: "tool-call",
    toolCallId: "prog_1",
    toolName: RUN_PROGRAM_TOOL,
    args: { code: "print(1)" },
    argsText: '{"code":"print(1)"}',
    result: "1",
    artifact: { program: { provider: "openai" } },
  };
  const asProps = (part: unknown) => part as unknown as Props;
  const setContent = (parts: unknown[]) => {
    content = parts as Exclude<ThreadMessageLike["content"], string>[number][];
  };

  it("draws a program as its card with its calls inside", () => {
    setContent([program, call("c1", "Reading", "ok"), call("c2")]);
    render(<ToolCall {...asProps(program)} />);
    expect(screen.getByTestId("program-call")).toBeTruthy();
    fireEvent.click(screen.getByTestId("program-call-header"));
    expect(screen.getAllByTestId("tool-fallback")).toHaveLength(2);
  });

  it("draws nothing for a call its program shows", () => {
    setContent([program, call("c1")]);
    const { container } = render(<ToolCall {...asProps(call("c1"))} />);
    expect(container.innerHTML).toBe("");
  });

  it("draws a call whose program is gone, and any other call, as before", () => {
    setContent([call("c1")]);
    render(<ToolCall {...asProps(call("c1"))} />);
    expect(screen.getByTestId("tool-fallback")).toBeTruthy();

    // a source's own tool that happens to be named run_program
    const own = { ...program, artifact: undefined };
    setContent([own]);
    render(<ToolCall {...asProps(own)} />);
    expect(screen.getAllByTestId("tool-fallback")).toHaveLength(2);
    expect(screen.queryByTestId("program-call")).toBeNull();
  });
});
