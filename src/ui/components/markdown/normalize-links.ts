// Models link the files they write with the bare path as the destination —
// `[report](/Users/me/My Docs/report.epub)` — and CommonMark does not accept
// a space in an unbracketed link destination, so the whole `[…](…)` renders
// as plain text and the host has no anchor to open (Bugs 84347, 84348). This
// wraps such a destination in angle brackets, the CommonMark form that does
// allow spaces; the parser then percent-encodes them in the `href`, which a
// host reading the path off the anchor decodes.
//
// Only destinations that look like a local path are touched — an absolute or
// relative POSIX path, a home path, a drive or UNC path, or a `file:` /
// `sandbox:` target. Web links are left as they are: a space there is the
// model's typo, not a path, and wrapping it would turn prose into a link.
//
// Like `normalizeMathDelimiters`, this runs on the raw string before the
// parser, and code spans are left untouched. A fence still open mid-stream
// counts as code up to the end of the text, so a half-streamed code block is
// not rewritten before its closing fence arrives.

const CODE_SPAN = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g;
const LOCAL_PATH =
  /^(?:\/|~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]|\\\\|file:|sandbox:)/i;
// A link title after the destination: `(dest "title")`.
const TITLE = /^([\s\S]*?)(\s+"[^"\n]*")$/;

export function normalizeLinkDestinations(text: string): string {
  // Fast path: no inline link at all. Keeps this cheap on every streaming
  // re-render.
  if (!text || !text.includes("](")) return text;

  // split() with a capturing group keeps the code spans in the result at odd
  // indices; only the even (non-code) segments are rewritten.
  return text
    .split(CODE_SPAN)
    .map((segment, index) =>
      index % 2 === 1 ? segment : rewriteSegment(segment)
    )
    .join("");
}

function rewriteSegment(segment: string): string {
  let out = "";
  let from = 0;
  let open = segment.indexOf("](", from);
  while (open !== -1) {
    const start = open + 2;
    const end = closingParen(segment, start);
    // No `)` on this line yet: the link is still streaming in, or is not a
    // link. Leave the rest as it is.
    if (end === -1) break;
    out +=
      segment.slice(from, start) + wrapDestination(segment.slice(start, end));
    from = end;
    open = segment.indexOf("](", from);
  }
  return out + segment.slice(from);
}

/**
 * Index of the `)` that closes a destination starting at `start`, matching
 * nested pairs so a file named `Report (1).epub` keeps its parentheses; -1
 * when the line ends first.
 */
function closingParen(segment: string, start: number): number {
  let depth = 0;
  for (let i = start; i < segment.length; i += 1) {
    const ch = segment[i];
    if (ch === "\n") return -1;
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return -1;
}

function wrapDestination(inner: string): string {
  const trimmed = inner.trim();
  if (trimmed.startsWith("<")) return inner;
  const titled = TITLE.exec(trimmed);
  const dest = titled ? titled[1].trim() : trimmed;
  const title = titled ? titled[2] : "";
  if (
    !/\s/.test(dest) ||
    !LOCAL_PATH.test(dest) ||
    // `<` and `>` cannot appear inside a bracketed destination.
    /[<>]/.test(dest)
  ) {
    return inner;
  }
  return `<${dest}>${title}`;
}
