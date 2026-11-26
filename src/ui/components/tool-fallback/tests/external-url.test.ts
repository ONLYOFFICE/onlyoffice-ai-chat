// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { openExternalUrl, toExternalUrl } from "../external-url";

describe("toExternalUrl", () => {
  it("accepts absolute http(s) URLs", () => {
    expect(toExternalUrl("https://example.com/a?b=c")).toBe(
      "https://example.com/a?b=c"
    );
    expect(toExternalUrl("HTTP://example.com")).toBe("http://example.com/");
    expect(toExternalUrl("  https://example.com  ")).toBe(
      "https://example.com/"
    );
  });

  it("rejects every other scheme", () => {
    expect(toExternalUrl("javascript:alert(1)")).toBeNull();
    expect(toExternalUrl(" JaVaScRiPt:alert(1)")).toBeNull();
    expect(toExternalUrl("java\tscript:alert(1)")).toBeNull();
    expect(
      toExternalUrl("data:text/html,<script>alert(1)</script>")
    ).toBeNull();
    expect(toExternalUrl("vbscript:msgbox(1)")).toBeNull();
    expect(toExternalUrl("file:///etc/passwd")).toBeNull();
    expect(toExternalUrl("ms-settings:")).toBeNull();
  });

  it("rejects relative targets and non-strings", () => {
    expect(toExternalUrl("/relative/path")).toBeNull();
    expect(toExternalUrl("example.com")).toBeNull();
    expect(toExternalUrl("")).toBeNull();
    expect(toExternalUrl(undefined)).toBeNull();
    expect(toExternalUrl({ href: "https://example.com" })).toBeNull();
  });
});

describe("openExternalUrl", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens http(s) URLs without an opener", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    expect(openExternalUrl("https://example.com")).toBe(true);
    expect(windowOpen).toHaveBeenCalledWith(
      "https://example.com/",
      "_blank",
      "noopener,noreferrer"
    );
  });

  it("does not open rejected URLs", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    expect(openExternalUrl("javascript:alert(1)")).toBe(false);
    expect(windowOpen).not.toHaveBeenCalled();
  });
});
