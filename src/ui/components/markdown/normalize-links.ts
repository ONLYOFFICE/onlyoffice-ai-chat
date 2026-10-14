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
// A drive path or a `sandbox:` target is rewritten to a `file:///` URL on the
// way: `markdownUrlTransform` reads `C:` and `sandbox:` as unsafe schemes and
// would blank the `href`, leaving an anchor with nothing to open.
//
// Like `normalizeMathDelimiters`, this runs on the raw string before the
// parser, so everything the parser would not read as prose is left alone:
// fenced code (``` and ~~~, including one still open mid-stream), indented
// code, inline code spans and `$$` math. Erring towards "code" is the safe
// side — a link it skips just stays as the model wrote it.

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const INDENTED_CODE = /^(?: {4}|\t)/;
// Inline code (a backtick run closed by a run of the same length) and `$$`
// math, the latter including what `normalizeMathDelimiters` produced.
const INLINE_PROTECTED = /(`+)[\s\S]*?(?<!`)\1(?!`)|\$\$[\s\S]*?\$\$/g;
const LOCAL_PATH =
  /^(?:\/|~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]|\\\\|file:|sandbox:)/i;
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
// A link title after the destination: `(dest "title")` or `(dest 'title')`.
// A trailing `(…)` is kept as part of the path: `Report (1).epub` is far more
// common in a file link than a parenthesised title.
const TITLE = /^([\s\S]*?)(\s+(?:"[^"\n]*"|'[^'\n]*'))$/;

export function normalizeLinkDestinations(text: string): string {
  // Fast path: no inline link at all. Keeps this cheap on every streaming
  // re-render.
  if (!text || !text.includes("](")) return text;

  return splitBlocks(text)
    .map((block) => (block.code ? block.text : rewriteProse(block.text)))
    .join("");
}

type Block = { text: string; code: boolean };

/**
 * The text cut into runs of whole lines that are code (a fenced block or
 * indented code) and runs that are not. A fence still open at the end — a
 * reply streaming in — counts as code to the end of the text.
 */
function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split(/(?<=\n)/);
  let fence: { char: string; length: number } | null = null;
  let previousBlank = true;
  let previousIndented = false;

  const push = (line: string, code: boolean) => {
    const last = blocks[blocks.length - 1];
    if (last && last.code === code) last.text += line;
    else blocks.push({ text: line, code });
  };

  for (const line of lines) {
    const content = line.replace(/\r?\n$/, "");
    if (fence) {
      push(line, true);
      const close = new RegExp(`^ {0,3}\\${fence.char}{${fence.length},}\\s*$`);
      if (close.test(content)) fence = null;
      previousBlank = false;
      previousIndented = false;
      continue;
    }

    const open = FENCE_OPEN.exec(content);
    if (open) {
      fence = { char: open[1][0], length: open[1].length };
      push(line, true);
      previousBlank = false;
      previousIndented = false;
      continue;
    }

    const blank = content.trim() === "";
    // Indented code cannot interrupt a paragraph: it starts after a blank
    // line and runs on through further indented (or blank) lines.
    const indented: boolean =
      !blank &&
      INDENTED_CODE.test(content) &&
      (previousBlank || previousIndented);
    push(line, indented || (blank && previousIndented));
    previousIndented = indented || (blank && previousIndented);
    previousBlank = blank;
  }
  return blocks;
}

/** Rewrites the links of prose, leaving its inline code and math alone. */
function rewriteProse(prose: string): string {
  let out = "";
  let from = 0;
  for (const match of prose.matchAll(INLINE_PROTECTED)) {
    out += rewriteLinks(prose.slice(from, match.index)) + match[0];
    from = match.index + match[0].length;
  }
  return out + rewriteLinks(prose.slice(from));
}

function rewriteLinks(segment: string): string {
  let out = "";
  let from = 0;
  let open = segment.indexOf("](");
  while (open !== -1) {
    const start = open + 2;
    const end = closingParen(segment, start);
    // A `](` that closes no link text, or whose destination does not close
    // on its line (it is still streaming in, or is not a link at all), is
    // left as it is — and so are only the characters up to it: links after
    // it are still rewritten.
    if (end !== -1 && opensLinkText(segment, open)) {
      out +=
        segment.slice(from, start) + wrapDestination(segment.slice(start, end));
      from = end;
    }
    open = segment.indexOf("](", start);
  }
  return out + segment.slice(from);
}

/**
 * Whether the `]` at `close` ends link text: a matching unescaped `[` earlier
 * on the same line, counting nested brackets.
 */
function opensLinkText(segment: string, close: number): boolean {
  let depth = 0;
  for (let i = close - 1; i >= 0; i -= 1) {
    const ch = segment[i];
    if (ch === "\n") return false;
    if (isEscaped(segment, i)) continue;
    if (ch === "]") depth += 1;
    else if (ch === "[") {
      if (depth === 0) return true;
      depth -= 1;
    }
  }
  return false;
}

function isEscaped(segment: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && segment[i] === "\\"; i -= 1) slashes += 1;
  return slashes % 2 === 1;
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
  return `<${toTarget(dest)}>${title}`;
}

/**
 * The destination as it goes between the brackets. A drive path and a
 * `sandbox:` target become `file:///` URLs (see the header). Any other
 * backslash is doubled: CommonMark still reads `\` as an escape inside
 * `<…>`, so a UNC path or a trailing `\` would otherwise lose a backslash or
 * swallow the closing bracket.
 */
function toTarget(dest: string): string {
  if (DRIVE_PATH.test(dest)) return `file:///${dest.replace(/\\/g, "/")}`;
  const sandbox = /^sandbox:\/*(.*)$/i.exec(dest);
  if (sandbox) return `file:///${sandbox[1].replace(/\\/g, "/")}`;
  return dest.replace(/\\/g, "\\\\");
}
