// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dataUrlToBlob,
  downloadImage,
  imageExtension,
  imageFileName,
  isSaveableImageSrc,
} from "../save-image";

// Sources a model or a hostile endpoint can put in a picture's `src`.
const HOSTILE_SOURCES = [
  "javascript:alert(document.cookie)",
  " JavaScript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  "ms-settings:privacy",
];

describe("isSaveableImageSrc", () => {
  it("takes image data URLs, blob URLs and http(s) URLs", () => {
    expect(isSaveableImageSrc("data:image/png;base64,aGk=")).toBe(true);
    expect(isSaveableImageSrc("blob:http://localhost/123")).toBe(true);
    expect(isSaveableImageSrc("https://cdn.example.com/a.png")).toBe(true);
    expect(isSaveableImageSrc("/api/attachments/a1")).toBe(true);
  });

  it.each(HOSTILE_SOURCES)("refuses %s", (src) => {
    expect(isSaveableImageSrc(src)).toBe(false);
  });
});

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

describe("imageExtension", () => {
  it("reads the data URL's type, in any case", () => {
    expect(imageExtension("data:image/jpeg;base64,AAAA")).toBe("jpg");
    expect(imageExtension("DATA:IMAGE/GIF;base64,AAAA")).toBe("gif");
    expect(imageExtension("data:image/svg+xml,%3Csvg%2F%3E")).toBe("svg");
  });

  it("reads an image extension from a URL's path", () => {
    expect(imageExtension("https://cdn.example.com/a.JPG")).toBe("jpg");
    expect(imageExtension("https://cdn.example.com/a.jpeg?v=2#top")).toBe(
      "jpeg"
    );
    expect(imageExtension("/files/chart.webp")).toBe("webp");
  });

  it("falls back to png", () => {
    expect(imageExtension("blob:https://example.com/0f3c")).toBe("png");
    expect(imageExtension("https://cdn.example.com/a.php?id=1")).toBe("png");
    expect(imageExtension("https://example.com/img?name=a.jpg")).toBe("png");
    expect(imageExtension("data:image/x-foo;base64,AAAA")).toBe("png");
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
  let connectedOnClick: boolean[];

  beforeEach(() => {
    vi.useFakeTimers();
    clicked = [];
    connectedOnClick = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this);
      connectedOnClick.push(this.isConnected);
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
    // Clicked while in the document, then taken out again.
    expect(connectedOnClick).toEqual([true]);
    expect(clicked[0].isConnected).toBe(false);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });

  it.each(HOSTILE_SOURCES)("never clicks a link to %s", (src) => {
    expect(() => downloadImage(src, "a.png")).toThrow();
    expect(clicked).toHaveLength(0);
    expect(document.querySelector("a")).toBeNull();
  });

  it("links a URL from another origin directly, in a new tab", () => {
    downloadImage("https://cdn.example.com/a.png", "a.png");
    expect(clicked[0].href).toBe("https://cdn.example.com/a.png");
    expect(clicked[0].target).toBe("_blank");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("downloads a same-origin or blob URL in place", () => {
    const origin = window.location.origin;
    downloadImage(`${origin}/files/a.png`, "a.png");
    downloadImage(`blob:${origin}/0f3c`, "b.png");
    expect(clicked.map((link) => link.target)).toEqual(["", ""]);
    expect(clicked[1].download).toBe("b.png");
  });
});
