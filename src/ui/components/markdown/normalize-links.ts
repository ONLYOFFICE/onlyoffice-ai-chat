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
//
// Every pass here is linear in the text. It runs on each streaming re-render
// and again whenever the thread is opened, over model output a prompt
// injection can shape, so a backtracking regex or a rescan per `](` lets a
// crafted reply freeze the tab — every time the chat is reopened.

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const INDENTED_CODE = /^(?: {4}|\t)/;
const LOCAL_PATH =
  /^(?:\/|~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]|\\\\|file:|sandbox:)/i;
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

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
  for (const [start, end] of protectedRanges(prose)) {
    out += rewriteLinks(prose.slice(from, start)) + prose.slice(start, end);
    from = end;
  }
  return out + rewriteLinks(prose.slice(from));
}

type BacktickRun = {
  start: number;
  length: number;
  /** Its first backtick follows an odd run of backslashes. */
  escaped: boolean;
};

/**
 * The `[start, end)` ranges of the inline code spans and `$$` math in `prose`,
 * in order — `$$` math including what `normalizeMathDelimiters` produced.
 *
 * A code span opens on a backtick run and closes on the next run of exactly
 * the same length; a run with no such partner is literal text, as in
 * CommonMark. This was the regex `` (`+)[\s\S]*?(?<!`)\1(?!`) ``, which
 * retried every shorter opener at every backtick and rescanned to the end
 * each time: a few thousand stray backticks took seconds. Here each run is
 * visited once and finds its partner through a per-length cursor.
 */
function protectedRanges(prose: string): Array<[number, number]> {
  const runs: BacktickRun[] = [];
  for (let i = 0; i < prose.length; ) {
    if (prose[i] !== "`") {
      i += 1;
      continue;
    }
    const start = i;
    while (prose[i] === "`") i += 1;
    let slashes = 0;
    while (prose[start - 1 - slashes] === "\\") slashes += 1;
    runs.push({ start, length: i - start, escaped: slashes % 2 === 1 });
  }

  const runsByLength = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const sameLength = runsByLength.get(run.length);
    if (sameLength) sameLength.push(index);
    else runsByLength.set(run.length, [index]);
  });
  // Openers are tried in text order, so each length's cursor only moves
  // forward and the whole search stays linear.
  const cursors = new Map<number, number>();
  const closerOf = (
    index: number,
    length: number
  ): BacktickRun | undefined => {
    const sameLength = runsByLength.get(length) ?? [];
    let cursor = cursors.get(length) ?? 0;
    while (cursor < sameLength.length && sameLength[cursor] <= index) {
      cursor += 1;
    }
    cursors.set(length, cursor);
    return runs[sameLength[cursor]];
  };

  const ranges: Array<[number, number]> = [];
  let pos = 0;
  let run = 0;
  let math = prose.indexOf("$$");
  for (;;) {
    while (run < runs.length && runs[run].start < pos) run += 1;
    if (math !== -1 && math < pos) math = prose.indexOf("$$", pos);
    const opener = runs[run];
    if (math !== -1 && (!opener || math < opener.start)) {
      const close = prose.indexOf("$$", math + 2);
      // Any later `$$` would have closed this one, so none is left to open.
      if (close === -1) {
        math = -1;
        continue;
      }
      ranges.push([math, close + 2]);
      pos = close + 2;
      continue;
    }
    if (!opener) break;
    // Outside a code span a backslash escapes the backtick after it, so an
    // escaped run opens with the rest of its backticks, if any. Inside one a
    // backslash is literal, so closers are matched on their full length.
    const openStart = opener.escaped ? opener.start + 1 : opener.start;
    const openLength = opener.escaped ? opener.length - 1 : opener.length;
    const closer = openLength > 0 ? closerOf(run, openLength) : undefined;
    if (!closer) {
      pos = opener.start + opener.length;
      continue;
    }
    pos = closer.start + closer.length;
    ranges.push([openStart, pos]);
  }
  return ranges;
}

function rewriteLinks(segment: string): string {
  if (!segment.includes("](")) return segment;
  const { linkTextEnds, closingParens } = scanBrackets(segment);
  let out = "";
  let from = 0;
  let open = segment.indexOf("](");
  while (open !== -1) {
    const start = open + 2;
    const end = closingParens.get(open + 1) ?? -1;
    // A `](` that closes no link text, or whose destination does not close
    // on its line (it is still streaming in, or is not a link at all), is
    // left as it is — and so are only the characters up to it: links after
    // it are still rewritten.
    if (end !== -1 && linkTextEnds.has(open)) {
      out +=
        segment.slice(from, start) + wrapDestination(segment.slice(start, end));
      from = end;
    }
    // A `](` inside a destination already written out is part of it. Going
    // back for it wrote that stretch a second time, and made nested
    // `[a]([a]([a](…)))` quadratic.
    open = segment.indexOf("](", Math.max(start, from));
  }
  return out + segment.slice(from);
}

/**
 * One forward pass over `segment` answering both questions `rewriteLinks`
 * asks of each `](`. `linkTextEnds` holds every `]` that ends link text — a
 * matching unescaped `[` earlier on the same line, counting nested brackets.
 * `closingParens` maps a `(` to the `)` that closes it on the same line,
 * matching nested pairs so a file named `Report (1).epub` keeps its
 * parentheses.
 *
 * Both used to be walks from each `](` — back to the line start, on to the
 * line end — so a long line of `](` was quadratic.
 */
function scanBrackets(segment: string): {
  linkTextEnds: Set<number>;
  closingParens: Map<number, number>;
} {
  const linkTextEnds = new Set<number>();
  const closingParens = new Map<number, number>();
  const openParens: number[] = [];
  let openBrackets = 0;
  let slashes = 0;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (ch === "\n") {
      openParens.length = 0;
      openBrackets = 0;
      slashes = 0;
      continue;
    }
    const escaped = slashes % 2 === 1;
    slashes = ch === "\\" ? slashes + 1 : 0;
    if (ch === "(") {
      openParens.push(i);
    } else if (ch === ")") {
      const opener = openParens.pop();
      if (opener !== undefined) closingParens.set(opener, i);
    } else if (ch === "[" && !escaped) {
      openBrackets += 1;
    } else if (ch === "]") {
      if (openBrackets > 0) linkTextEnds.add(i);
      // An escaped `]` can still end link text, but it is literal to every
      // `]` after it, so it matches no `[`.
      if (openBrackets > 0 && !escaped) openBrackets -= 1;
    }
  }
  return { linkTextEnds, closingParens };
}

/**
 * Splits a link title off the end of a destination — `dest "title"` or
 * `dest 'title'`, the title on one line — into the destination and the
 * whitespace-led title; `null` when there is none. A trailing `(…)` is kept
 * as part of the path: `Report (1).epub` is far more common in a file link
 * than a parenthesised title.
 *
 * Not the regex `^([\s\S]*?)(\s+"[^"\n]*")$`: that retries the split at
 * every character and was quadratic on a long run of spaces.
 */
function splitTitle(destination: string): [string, string] | null {
  const last = destination.length - 1;
  const quote = destination[last];
  if (last < 1 || (quote !== '"' && quote !== "'")) return null;
  const open = destination.lastIndexOf(quote, last - 1);
  if (open < 1 || destination.slice(open, last).includes("\n")) return null;
  let split = open;
  while (split > 0 && /\s/.test(destination[split - 1])) split -= 1;
  if (split === open) return null;
  return [destination.slice(0, split), destination.slice(split)];
}

function wrapDestination(inner: string): string {
  const trimmed = inner.trim();
  if (trimmed.startsWith("<")) return inner;
  const titled = splitTitle(trimmed);
  const dest = titled ? titled[0].trim() : trimmed;
  const title = titled ? titled[1] : "";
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
