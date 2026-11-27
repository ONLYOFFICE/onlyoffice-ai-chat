import { describe, expect, it } from "vitest";

import { normalizeLinkDestinations } from "../normalize-links";

describe("normalizeLinkDestinations", () => {
  it("brackets a POSIX path that holds a space", () => {
    expect(
      normalizeLinkDestinations("[book](/Users/me/My Docs/book.epub)")
    ).toBe("[book](</Users/me/My Docs/book.epub>)");
  });

  it("turns a Windows drive path that holds a space into a file URL", () => {
    expect(
      normalizeLinkDestinations("[a](C:\\Users\\me\\My Docs\\a.png)")
    ).toBe("[a](<file:///C:/Users/me/My Docs/a.png>)");
    expect(normalizeLinkDestinations("[a](C:/My Docs/a.png)")).toBe(
      "[a](<file:///C:/My Docs/a.png>)"
    );
  });

  it("turns a sandbox: target that holds a space into a file URL", () => {
    expect(normalizeLinkDestinations("[a](sandbox:/C:/My Docs/a.png)")).toBe(
      "[a](<file:///C:/My Docs/a.png>)"
    );
    expect(
      normalizeLinkDestinations("[a](sandbox:/mnt/data/My Docs/a.epub)")
    ).toBe("[a](<file:///mnt/data/My Docs/a.epub>)");
  });

  it("brackets file:, home and relative targets", () => {
    expect(normalizeLinkDestinations("[a](file:///My Docs/a.png)")).toBe(
      "[a](<file:///My Docs/a.png>)"
    );
    expect(normalizeLinkDestinations("[a](~/My Docs/a.png)")).toBe(
      "[a](<~/My Docs/a.png>)"
    );
    expect(normalizeLinkDestinations("[a](./My Docs/a.png)")).toBe(
      "[a](<./My Docs/a.png>)"
    );
  });

  it("brackets an image target too", () => {
    expect(normalizeLinkDestinations("![p](/tmp/My Pics/p.png)")).toBe(
      "![p](</tmp/My Pics/p.png>)"
    );
  });

  it("keeps parentheses in the file name", () => {
    expect(
      normalizeLinkDestinations("[r](/Users/me/My Docs/Report (1).epub) done")
    ).toBe("[r](</Users/me/My Docs/Report (1).epub>) done");
  });

  it("keeps a title outside the brackets", () => {
    expect(normalizeLinkDestinations('[r](/My Docs/r.epub "The book")')).toBe(
      '[r](</My Docs/r.epub> "The book")'
    );
  });

  it("rewrites every link in the text", () => {
    expect(
      normalizeLinkDestinations("[a](/x y/a.png) and [b](/x y/b.png)")
    ).toBe("[a](</x y/a.png>) and [b](</x y/b.png>)");
  });

  it("leaves a path without spaces alone", () => {
    const md = "[a](/Users/me/a.png)";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("leaves an already bracketed target alone", () => {
    const md = "[a](</My Docs/a.png>)";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("leaves a web link alone", () => {
    const md = "[a](https://example.com/a b)";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("leaves inline code and fenced code alone", () => {
    const inline = "run `[a](/My Docs/a.png)` here";
    expect(normalizeLinkDestinations(inline)).toBe(inline);
    const fenced = "```md\n[a](/My Docs/a.png)\n```";
    expect(normalizeLinkDestinations(fenced)).toBe(fenced);
  });

  it("leaves a fence that is still streaming in alone", () => {
    const md = "```md\n[a](/My Docs/a.png)\n";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("leaves a link whose ) has not arrived yet alone", () => {
    const md = "[a](/My Docs/a.p";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("does not run a destination across lines", () => {
    const md = "[a](/My Docs\n/a.png)";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("keeps a single-quoted title outside the brackets", () => {
    expect(normalizeLinkDestinations("[r](/My Docs/r.epub 'The book')")).toBe(
      "[r](</My Docs/r.epub> 'The book')"
    );
  });

  it("keeps every backslash of a UNC path", () => {
    expect(normalizeLinkDestinations("[a](\\\\srv\\My Docs\\a.png)")).toBe(
      "[a](<\\\\\\\\srv\\\\My Docs\\\\a.png>)"
    );
  });

  it("leaves ~~~ fences, indented code and $$ math alone", () => {
    const tilde = "~~~\n[a](/My Docs/a.epub)\n~~~";
    expect(normalizeLinkDestinations(tilde)).toBe(tilde);
    const indented = "text\n\n    [a](/My Docs/a.epub)";
    expect(normalizeLinkDestinations(indented)).toBe(indented);
    const display = "$$\n[a](/x y)\n$$";
    expect(normalizeLinkDestinations(display)).toBe(display);
    const inline = "see $$a](/x y)$$ here";
    expect(normalizeLinkDestinations(inline)).toBe(inline);
  });

  it("leaves a fence nested in a longer fence alone", () => {
    const md = "````md\n```\n[a](/My Docs/a.png)\n```\n````";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("leaves a double-backtick code span alone", () => {
    const md = "run ``[a](/My Docs/a.png)`` here";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  it("does not open a code span on an escaped backtick", () => {
    // The escaped backtick is literal, so the span is the two after it.
    const md = "a \\` then `[a](/My Docs/a.png)` here";
    expect(normalizeLinkDestinations(md)).toBe(md);
    // ...and a link between two escaped backticks is prose, rewritten.
    expect(normalizeLinkDestinations("\\`[a](/My Docs/a.png)\\`")).toBe(
      "\\`[a](</My Docs/a.png>)\\`"
    );
    // An escaped backslash escapes nothing: the backtick opens a span.
    const literal = "\\\\`[a](/My Docs/a.png)`";
    expect(normalizeLinkDestinations(literal)).toBe(literal);
  });

  it("closes a code span on a backtick after a backslash", () => {
    // Inside code a backslash is literal; the span ends at that backtick.
    expect(normalizeLinkDestinations("`a\\` [b](/My Docs/b.png)")).toBe(
      "`a\\` [b](</My Docs/b.png>)"
    );
  });

  it("rewrites links after a fence closes and after indented code", () => {
    expect(
      normalizeLinkDestinations("~~~\ncode\n~~~\n[a](/My Docs/a.png)")
    ).toBe("~~~\ncode\n~~~\n[a](</My Docs/a.png>)");
    expect(normalizeLinkDestinations("    code\n\n[a](/My Docs/a.png)")).toBe(
      "    code\n\n[a](</My Docs/a.png>)"
    );
  });

  it("still rewrites a link that follows an unclosed ](", () => {
    expect(
      normalizeLinkDestinations("Regex like a](b is odd\n[b](/My Docs/b.epub)")
    ).toBe("Regex like a](b is odd\n[b](</My Docs/b.epub>)");
    expect(normalizeLinkDestinations("[x](/tmp a\n[b](/My Docs/b.epub)")).toBe(
      "[x](/tmp a\n[b](</My Docs/b.epub>)"
    );
  });

  it("leaves a ]( that closes no link text alone", () => {
    const md = "Call f](/x y) now";
    expect(normalizeLinkDestinations(md)).toBe(md);
    const escaped = "\\[a](/x y)";
    expect(normalizeLinkDestinations(escaped)).toBe(escaped);
  });

  it("reads a backtick run with no partner of its length as text", () => {
    // The ``` never closes, so the single backticks pair up around the link.
    const md = "x ``` `[a](/My Docs/a.png)`";
    expect(normalizeLinkDestinations(md)).toBe(md);
    expect(normalizeLinkDestinations("x ``` [a](/My Docs/a.png)")).toBe(
      "x ``` [a](</My Docs/a.png>)"
    );
  });

  it("does not write a destination that holds a ]( twice", () => {
    const md = "[a](https://h [b](/x y))";
    expect(normalizeLinkDestinations(md)).toBe(md);
  });

  // Prompt-injected replies a backtracking or rescanning pass took seconds
  // over, on every re-render. Sized so the old quadratic and cubic passes
  // took 6–12 s each: a regression fails on the 5 s test timeout instead of
  // hanging the run — a synchronous loop can't be interrupted.
  describe("stays linear on hostile input", () => {
    it("a long backtick run", () => {
      const md = `x ${"`".repeat(3_000)} [a](/My Docs/a.png)`;
      expect(normalizeLinkDestinations(md)).toBe(
        `x ${"`".repeat(3_000)} [a](</My Docs/a.png>)`
      );
    });

    it("backtick runs of many lengths", () => {
      const runs = Array.from({ length: 150 }, (_, i) => "`".repeat(i + 1));
      const md = `${runs.join(" ")} [a](/x y)`;
      expect(normalizeLinkDestinations(md)).toBe(
        `${runs.join(" ")} [a](</x y>)`
      );
    });

    it("a long line of ](", () => {
      const md = "](".repeat(50_000);
      expect(normalizeLinkDestinations(md)).toBe(md);
    });

    // Rewriting each inner destination again grew the output quadratically,
    // until it overran the engine's maximum string length and threw.
    it("deeply nested links", () => {
      const md = "[a](/x ".repeat(30_000) + ")".repeat(30_000);
      expect(normalizeLinkDestinations(md)).toBe(`[a](<${md.slice(4, -1)}>)`);
    });

    it("a long run of spaces before the closing )", () => {
      const spaces = " ".repeat(120_000);
      expect(normalizeLinkDestinations(`[a](/a${spaces}x)`)).toBe(
        `[a](</a${spaces}x>)`
      );
    });
  });
});
