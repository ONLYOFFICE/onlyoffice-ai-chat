import { describe, expect, it } from "vitest";
import {
  HOST_CALL_INTERRUPTED_RESULT,
  HOST_CALL_TOOL_NAME,
  closeInterruptedHostCalls,
  isHostCallPart,
  isBareReply,
  readHostCall,
} from "../host-call";

const call = (result?: unknown) => ({
  type: "tool-call",
  toolCallId: "c1",
  toolName: HOST_CALL_TOOL_NAME,
  args: {},
  ...(result === undefined ? {} : { result }),
});

describe("host-call", () => {
  it("reads the record of a message and tolerates a malformed one", () => {
    expect(
      readHostCall({ metadata: { custom: { hostCall: { title: "T" } } } })
    ).toEqual({ title: "T" });
    expect(readHostCall({ metadata: { custom: { hostCall: "T" } } })).toBe(
      undefined
    );
    expect(readHostCall({})).toBe(undefined);
    expect(readHostCall(null)).toBe(undefined);
  });

  it("tells the reply of a bare round by its call or its mark", () => {
    expect(
      isBareReply({ metadata: { custom: { hostCall: { title: "T" } } } })
    ).toBe(true);
    expect(isBareReply({ metadata: { custom: { bareRound: true } } })).toBe(
      true
    );
    expect(isBareReply({ metadata: { custom: {} } })).toBe(false);
    expect(isBareReply(undefined)).toBe(false);
  });

  it("tells a host call part from any other", () => {
    expect(isHostCallPart(call())).toBe(true);
    expect(isHostCallPart({ ...call(), toolName: "read_file" })).toBe(false);
    expect(isHostCallPart({ type: "text", text: HOST_CALL_TOOL_NAME })).toBe(
      false
    );
  });

  it("closes only the host calls left without a result", () => {
    const metadata = { custom: { hostCall: { title: "T" } } };
    const open = { role: "assistant", content: [call()], metadata };
    expect(closeInterruptedHostCalls(open).content).toEqual([
      call(HOST_CALL_INTERRUPTED_RESULT),
    ]);

    // A tool that merely shares the name is not the host's call.
    const namesake = { role: "assistant", content: [call()] };
    expect(closeInterruptedHostCalls(namesake)).toBe(namesake);

    const done = { role: "assistant", content: [call("ok")], metadata };
    expect(closeInterruptedHostCalls(done)).toBe(done);

    // Another tool's pending call is not the host's to close.
    const other = {
      role: "assistant",
      content: [{ ...call(), toolName: "read_file" }],
      metadata,
    };
    expect(closeInterruptedHostCalls(other)).toBe(other);

    const text = { role: "user", content: "hi" };
    expect(closeInterruptedHostCalls(text)).toBe(text);
  });
});
