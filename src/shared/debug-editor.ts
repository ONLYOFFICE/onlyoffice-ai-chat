/**
 * Whether the desktop editor is running in debug mode.
 *
 * The editor appends a `DebugMode` token to its User-Agent right after the
 * `AscDesktopEditor/<version>` product token:
 *
 * ```
 * … Chrome/109.0.0.0 AscDesktopEditor/2.5.565.0 DebugMode Safari/537.36
 * ```
 *
 * Matched as a whole token so a future product string that merely contains
 * the word (`AscDesktopEditorDebugModeless/…`) doesn't trip it. The check is
 * deliberately not anchored to `AscDesktopEditor` itself — a debug build of
 * the web editor would carry the token without the desktop product string.
 *
 * Kept a function rather than a module constant so it is evaluated per call:
 * the widget can be imported before the host has finished setting up its
 * environment, and a constant would freeze whatever was true at import time.
 *
 * `navigator` is guarded because the callers are framework-free and run in
 * Node during tests and SSR.
 *
 * @returns `true` when the User-Agent carries the `DebugMode` token.
 */
const isDebugEditor = (): boolean => {
  const ua = globalThis.navigator?.userAgent;
  return typeof ua === "string" && /(?:^|\s)DebugMode(?:\s|$)/.test(ua);
};

export { isDebugEditor };
