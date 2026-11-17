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
 * The normalised `http(s)` URL for `value`, or `null` when it is not a
 * string, not an absolute URL, or uses any other scheme.
 */
export function toExternalUrl(value: unknown): string | null {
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
 * Open `value` in a new tab when {@link toExternalUrl} accepts it. Returns
 * whether a tab was requested.
 */
export function openExternalUrl(value: unknown): boolean {
  const url = toExternalUrl(value);
  if (url === null) return false;
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
