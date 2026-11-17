import { describe, expect, it } from "vitest";
import {
  MCP_PROTOCOL_VERSION,
  negotiatedProtocolVersion,
} from "../mcp-protocol";

describe("negotiatedProtocolVersion", () => {
  it("takes the revision the server answered with when the client supports it", () => {
    expect(negotiatedProtocolVersion({ protocolVersion: "2025-03-26" })).toBe(
      "2025-03-26"
    );
    expect(negotiatedProtocolVersion({ protocolVersion: "2024-11-05" })).toBe(
      "2024-11-05"
    );
  });

  it("falls back to the requested revision when the server named none", () => {
    expect(negotiatedProtocolVersion({})).toBe(MCP_PROTOCOL_VERSION);
    expect(negotiatedProtocolVersion(undefined)).toBe(MCP_PROTOCOL_VERSION);
  });

  it("throws for a revision the client does not support", () => {
    expect(() =>
      negotiatedProtocolVersion({ protocolVersion: "2099-01-01" })
    ).toThrow("Unsupported MCP protocol version: 2099-01-01");
  });
});
