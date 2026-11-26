/**
 * Opening URLs a tool call carries.
 *
 * The `web_crawling` header opens a URL from the call arguments (chosen by
 * the model) and the `web_search` rows open URLs from the tool result
 * (chosen by the search backend or whatever MCP server answers to that
 * name) — both reachable through prompt injection. Only absolute `http(s)`
 * targets are opened, so a `javascript:` URL can't run in the host origin
 * and `file:` / custom schemes can't reach the desktop shell; the new tab
 * gets no `window.opener`, so the page can't navigate the host tab back.
 */

/**
 * Normalises a tool-supplied value to an openable `http(s)` URL.
 *
 * @param value - Candidate URL, typically read from tool arguments or a
 *   tool result, so of any type.
 * @returns The normalised absolute URL, or `null` when `value` is not a
 *   string, not an absolute URL, or uses any other scheme.
 */
function toExternalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:"
    ? url.href
    : null;
}

/**
 * Opens a tool-supplied URL in a new tab, without `window.opener`.
 *
 * @param value - Candidate URL; checked with {@link toExternalUrl}.
 * @returns Whether a tab was requested — `false` when the URL was rejected.
 */
function openExternalUrl(value: unknown): boolean {
  const url = toExternalUrl(value);
  if (url === null) return false;
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

export { openExternalUrl, toExternalUrl };
