import { describe, expect, it } from "vitest";
import {
  allowAlwaysToken,
  isAllowAlwaysListed,
  withoutAllowAlways,
} from "../allow-always";

describe("allowAlwaysToken", () => {
  it("composes `${serverType}_${toolName}` for a bare MCP tool name", () => {
    expect(allowAlwaysToken("calculator", "get_time")).toBe(
      "calculator_get_time"
    );
  });

  it("keeps a name that already carries its group prefix", () => {
    expect(allowAlwaysToken("host", "host_get_weather")).toBe(
      "host_get_weather"
    );
  });

  it("treats a tool without a group as a host tool (bugs 84292, 84293)", () => {
    // The settings routes address caller tools as serverType "host"; the
    // dialog and the live round see them without a serverType. Both must
    // land on the same token.
    expect(allowAlwaysToken(undefined, "get_time")).toBe("host_get_time");
    expect(allowAlwaysToken("", "get_time")).toBe("host_get_time");
    expect(allowAlwaysToken("host", "get_time")).toBe("host_get_time");
  });

  it("keeps a host tool name that already carries the host prefix", () => {
    expect(allowAlwaysToken(undefined, "host_get_time")).toBe("host_get_time");
  });

  it("does not treat a shared word as the prefix", () => {
    // `get` is not the server here — only an exact `${serverType}_` prefix
    // counts as already qualified.
    expect(allowAlwaysToken("calculator", "calculators_x")).toBe(
      "calculator_calculators_x"
    );
  });
});

describe("isAllowAlwaysListed", () => {
  it("matches the canonical token", () => {
    expect(isAllowAlwaysListed(["host_get_time"], "host", "get_time")).toBe(
      true
    );
    expect(isAllowAlwaysListed(["host_get_time"], undefined, "get_time")).toBe(
      true
    );
    expect(
      isAllowAlwaysListed(["calculator_get_time"], "calculator", "get_time")
    ).toBe(true);
  });

  it("accepts the legacy bare name for a host tool only", () => {
    // Lists written before host tools got their prefix hold the bare name.
    expect(isAllowAlwaysListed(["get_time"], "host", "get_time")).toBe(true);
    expect(isAllowAlwaysListed(["get_time"], undefined, "get_time")).toBe(true);
    // An MCP tool never matched its bare name (bug 83161) — still doesn't.
    expect(isAllowAlwaysListed(["get_time"], "calculator", "get_time")).toBe(
      false
    );
  });

  it("does not match a different server's token", () => {
    expect(
      isAllowAlwaysListed(["calculator_get_time"], "host", "get_time")
    ).toBe(false);
  });
});

describe("withoutAllowAlways", () => {
  it("drops the token and, for a host tool, the legacy bare name", () => {
    expect(
      withoutAllowAlways(
        ["host_get_time", "get_time", "calculator_get_time"],
        "host",
        "get_time"
      )
    ).toEqual(["calculator_get_time"]);
  });

  it("leaves the bare name alone for an MCP tool", () => {
    expect(
      withoutAllowAlways(
        ["calculator_get_time", "get_time"],
        "calculator",
        "get_time"
      )
    ).toEqual(["get_time"]);
  });
});
