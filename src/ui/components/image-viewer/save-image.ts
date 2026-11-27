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

/** The extensions {@link MIME_EXTENSIONS} maps to, plus their aliases. */
const KNOWN_EXTENSIONS = new Set([...Object.values(MIME_EXTENSIONS), "jpeg"]);

/**
 * The file extension a chat picture's source calls for: the `data:` URL's
 * MIME type, or a URL's own image extension (`…/chart.jpg?v=2`). `png` —
 * the format every image provider returns by default — when the source
 * names neither, such as a `blob:` URL.
 *
 * @param src - The picture's `img` source: a `data:`, `blob:` or remote URL.
 * @returns The extension, without the dot.
 */
const imageExtension = (src: string): string => {
  const mime = /^data:([^;,]+)/i.exec(src)?.[1]?.toLowerCase();
  if (mime) return MIME_EXTENSIONS[mime] ?? "png";
  const path = src.split(/[?#]/, 1)[0] ?? "";
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return extension && KNOWN_EXTENSIONS.has(extension) ? extension : "png";
};

/**
 * Whether `src` is a picture source a save may follow: a `data:image/…`
 * URL, a `blob:` URL, or an `http(s)` URL (a relative one resolves against
 * the page). A picture's source can come from a model or an
 * OpenAI-compatible endpoint, and the download clicks a link to it, so a
 * `javascript:` URL would run in the host's origin and a `file:` or custom
 * scheme would reach the desktop shell.
 *
 * @param src - The picture's `img` source.
 */
const isSaveableImageSrc = (src: string): boolean => {
  if (/^data:image\//i.test(src)) return true;
  try {
    const { protocol } = new URL(src, window.location.href);
    return protocol === "https:" || protocol === "http:" || protocol === "blob:";
  } catch {
    return false;
  }
};

/**
 * Whether a link to `src` leaves the page's origin, where browsers ignore
 * the `download` attribute. A `blob:` URL carries its creator's origin;
 * a URL that cannot be parsed counts as foreign.
 */
const isCrossOrigin = (src: string): boolean => {
  try {
    return new URL(src, window.location.href).origin !== window.location.origin;
  } catch {
    return true;
  }
};

/**
 * Default file name for a downloaded chat picture, e.g.
 * `image-2026-11-17-144832.png`, with the {@link imageExtension} of `src`.
 *
 * @param src - The picture's `img` source: a `data:` URL or a remote URL.
 * @param date - Moment stamped into the name, `now` by default.
 * @returns The file name, with extension.
 */
const imageFileName = (src: string, date = new Date()): string => {
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `image-${stamp}.${imageExtension(src)}`;
};

/**
 * Decode a `data:` URL into a `Blob`, base64 or percent-encoded.
 *
 * @param dataUrl - A `data:` URL.
 * @returns The decoded bytes, typed with the URL's MIME type.
 */
const dataUrlToBlob = (dataUrl: string): Blob => {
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
 * @param src - The picture's `img` source; see {@link isSaveableImageSrc}.
 * @param fileName - Name suggested for the saved file.
 * @throws {Error} For a source of any other kind, without following it.
 */
const downloadImage = (src: string, fileName: string): void => {
  if (!isSaveableImageSrc(src)) {
    throw new Error("Not an image source the download may follow");
  }
  const link = document.createElement("a");
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  let objectUrl: string | null = null;
  if (src.startsWith("data:")) {
    objectUrl = URL.createObjectURL(dataUrlToBlob(src));
    link.href = objectUrl;
  } else {
    link.href = src;
    if (isCrossOrigin(src)) link.target = "_blank";
  }
  // Attached for the click: not every browser follows a detached link.
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (objectUrl) {
    const url = objectUrl;
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
};

export {
  dataUrlToBlob,
  downloadImage,
  imageExtension,
  imageFileName,
  isSaveableImageSrc,
};
