import { describe, expect, it } from "vitest";
import {
  allowsProgrammaticCalls,
  isProgramPart,
  readProgramCaller,
  readProgramData,
  RUN_PROGRAM_TOOL,
  withoutProviderRunParts,
  withProgramCaller,
  withProgramData,
} from "../programmatic-tools";
import { SEARCH_TOOLS_TOOL, withToolSearchData } from "../tool-search";

const call = (extra: Record<string, unknown>) => ({
  type: "tool-call",
  toolCallId: "call_1",
  toolName: RUN_PROGRAM_TOOL,
  args: {},
  ...extra,
});

describe("shared/programmatic-tools", () => {
  it("reads the provider data of a program part", () => {
    const artifact = withProgramData(undefined, { provider: "openai" });
    expect(readProgramData(call({ artifact }))).toEqual({ provider: "openai" });
    expect(isProgramPart(call({ artifact }))).toBe(true);
  });

  it("takes a source's own run_program call for an ordinary call", () => {
    expect(isProgramPart(call({}))).toBe(false);
    expect(isProgramPart(call({ artifact: { progress: [] } }))).toBe(false);
  });

  it("ignores program data on a part of another name", () => {
    const artifact = withProgramData(undefined, { provider: "openai" });
    expect(isProgramPart(call({ toolName: "insert_text", artifact }))).toBe(
      false
    );
    expect(isProgramPart({ type: "text", text: "hi" })).toBe(false);
  });

  it("adds fields without dropping the stored ones", () => {
    const first = withProgramData(
      { progress: [1] },
      { provider: "openai", id: "prog_1", fingerprint: "fp" }
    );
    const second = withProgramData(first, {
      provider: "openai",
      outputId: "out_1",
    });
    expect(second).toEqual({
      progress: [1],
      program: {
        provider: "openai",
        id: "prog_1",
        fingerprint: "fp",
        outputId: "out_1",
      },
    });
  });

  it("ties a call to the program that issued it", () => {
    const artifact = withProgramCaller({ progress: [] }, "call_prog");
    expect(artifact).toEqual({ progress: [], caller: "call_prog" });
    expect(readProgramCaller({ artifact })).toBe("call_prog");
    expect(readProgramCaller({ artifact: {} })).toBeUndefined();
    expect(readProgramCaller({})).toBeUndefined();
  });

  it("opens a tool to programs only when it names them", () => {
    const tool = { name: "t", description: "", inputSchema: {} };
    expect(allowsProgrammaticCalls(tool)).toBe(false);
    expect(
      allowsProgrammaticCalls({ ...tool, allowedCallers: ["direct"] })
    ).toBe(false);
    expect(
      allowsProgrammaticCalls({
        ...tool,
        allowedCallers: ["direct", "programmatic"],
      })
    ).toBe(true);
  });
});

describe("shared/programmatic-tools — withoutProviderRunParts", () => {
  type Messages = Parameters<typeof withoutProviderRunParts>[0];
  const program = call({
    result: "",
    artifact: withProgramData(undefined, { provider: "openai" }),
  });
  const search = {
    type: "tool-call",
    toolCallId: "srv_1",
    toolName: SEARCH_TOOLS_TOOL,
    args: {},
    artifact: withToolSearchData(undefined, { provider: "anthropic" }),
  };
  const nested = {
    type: "tool-call",
    toolCallId: "call_2",
    toolName: "get_demand",
    args: {},
    result: "42",
    artifact: withProgramCaller(undefined, "call_1"),
  };
  const text = { type: "text", text: "done" };

  it("drops programs and searches and keeps the calls a program made", () => {
    const messages = [
      { role: "user", content: "go" },
      { role: "assistant", content: [search, program, nested, text] },
    ] as unknown as Messages;
    expect(withoutProviderRunParts(messages)).toEqual([
      { role: "user", content: "go" },
      { role: "assistant", content: [nested, text] },
    ]);
  });

  it("drops an assistant message that was a program and nothing else", () => {
    const messages = [
      { role: "user", content: "go" },
      { role: "assistant", content: [program] },
    ] as unknown as Messages;
    expect(withoutProviderRunParts(messages)).toEqual([
      { role: "user", content: "go" },
    ]);
  });

  it("returns the same history when there is nothing to drop", () => {
    const messages = [
      { role: "assistant", content: [call({ result: "ok" }), text] },
    ] as unknown as Messages;
    expect(withoutProviderRunParts(messages)).toBe(messages);
  });
});
