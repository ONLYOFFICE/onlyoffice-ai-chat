// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataUrlToBlob, downloadImage, imageFileName } from "../save-image";

const DATE = new Date(2026, 10, 17, 14, 8, 3);

describe("imageFileName", () => {
  it("stamps the date and takes the extension from the data URL type", () => {
    expect(imageFileName("data:image/jpeg;base64,AAAA", DATE)).toBe(
      "image-2026-11-17-140803.jpg"
    );
    expect(imageFileName("data:image/webp;base64,AAAA", DATE)).toBe(
      "image-2026-11-17-140803.webp"
    );
  });

  it("falls back to png for a remote URL or an unknown type", () => {
    expect(imageFileName("https://cdn.example.com/a", DATE)).toBe(
      "image-2026-11-17-140803.png"
    );
    expect(imageFileName("data:image/x-foo;base64,AAAA", DATE)).toBe(
      "image-2026-11-17-140803.png"
    );
  });
});

describe("dataUrlToBlob", () => {
  it("decodes base64 with the URL's MIME type", async () => {
    const blob = dataUrlToBlob("data:image/png;base64,aGk=");
    expect(blob.type).toBe("image/png");
    expect(await blob.text()).toBe("hi");
  });

  it("decodes a percent-encoded payload", async () => {
    const blob = dataUrlToBlob("data:image/svg+xml,%3Csvg%2F%3E");
    expect(blob.type).toBe("image/svg+xml");
    expect(await blob.text()).toBe("<svg/>");
  });
});

describe("downloadImage", () => {
  let clicked: HTMLAnchorElement[];

  beforeEach(() => {
    vi.useFakeTimers();
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this);
    });
    URL.createObjectURL = vi.fn(() => "blob:mock");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("downloads a data URL through a blob URL and revokes it later", () => {
    downloadImage("data:image/png;base64,aGk=", "a.png");
    expect(clicked).toHaveLength(1);
    expect(clicked[0].href).toBe("blob:mock");
    expect(clicked[0].download).toBe("a.png");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });

  it("links a remote URL directly, in a new tab", () => {
    downloadImage("https://cdn.example.com/a.png", "a.png");
    expect(clicked[0].href).toBe("https://cdn.example.com/a.png");
    expect(clicked[0].target).toBe("_blank");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
