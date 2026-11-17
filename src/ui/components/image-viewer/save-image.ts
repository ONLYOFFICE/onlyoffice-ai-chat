/** File extensions for the image types a chat picture arrives in. */
const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

// Long enough for the browser to start reading the blob after the click; an
// immediate revoke cancels the download in some browsers.
const REVOKE_DELAY_MS = 60_000;

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Default file name for a downloaded chat picture, e.g.
 * `image-2026-11-17-144832.png`. The extension follows the `data:` URL's
 * MIME type; a remote URL, or a type with no known extension, gets `png`,
 * the format every image provider returns by default.
 *
 * @param src - The picture's `img` source: a `data:` URL or a remote URL.
 * @param date - Moment stamped into the name, `now` by default.
 * @returns The file name, with extension.
 */
export const imageFileName = (src: string, date = new Date()): string => {
  const mime = /^data:([^;,]+)/.exec(src)?.[1]?.toLowerCase();
  const extension = (mime && MIME_EXTENSIONS[mime]) || "png";
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `image-${stamp}.${extension}`;
};

/**
 * Decode a `data:` URL into a `Blob`, base64 or percent-encoded.
 *
 * @param dataUrl - A `data:` URL.
 * @returns The decoded bytes, typed with the URL's MIME type.
 */
export const dataUrlToBlob = (dataUrl: string): Blob => {
  const comma = dataUrl.indexOf(",");
  const header = dataUrl.slice(5, comma);
  const payload = dataUrl.slice(comma + 1);
  const [mime = "application/octet-stream"] = header.split(";");
  if (!header.endsWith(";base64")) {
    return new Blob([decodeURIComponent(payload)], { type: mime });
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

/**
 * Hand a picture to the browser's own download through an `<a download>`
 * click — the fallback used when the host provides no
 * `PlatformFileOperations.saveImage`.
 *
 * A `data:` URL is downloaded through a blob URL: a generated picture's
 * data URL runs to megabytes, past what some browsers accept as a link
 * target. A remote URL opens in a new tab when its origin differs, since
 * browsers ignore `download` across origins.
 *
 * @param src - The picture's `img` source.
 * @param fileName - Name suggested for the saved file.
 */
export const downloadImage = (src: string, fileName: string): void => {
  const link = document.createElement("a");
  link.download = fileName;
  link.rel = "noopener";
  if (src.startsWith("data:")) {
    const objectUrl = URL.createObjectURL(dataUrlToBlob(src));
    link.href = objectUrl;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_DELAY_MS);
    return;
  }
  link.href = src;
  link.target = "_blank";
  link.click();
};
