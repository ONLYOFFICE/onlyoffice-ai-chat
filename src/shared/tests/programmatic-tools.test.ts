import { describe, expect, it } from "vitest";
import {
  allowsProgrammaticCalls,
  isProgramPart,
  readProgramCaller,
  readProgramData,
  RUN_PROGRAM_TOOL,
  withProgramCaller,
  withProgramData,
} from "../programmatic-tools";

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
