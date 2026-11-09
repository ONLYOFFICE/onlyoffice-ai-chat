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
});
