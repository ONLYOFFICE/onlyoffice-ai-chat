import { describe, expect, it } from "vitest";

import { normalizeLinkDestinations } from "../normalize-links";

describe("normalizeLinkDestinations", () => {
  it("brackets a POSIX path that holds a space", () => {
    expect(
      normalizeLinkDestinations("[book](/Users/me/My Docs/book.epub)")
    ).toBe("[book](</Users/me/My Docs/book.epub>)");
  });

  it("brackets a Windows drive path that holds a space", () => {
    expect(
      normalizeLinkDestinations("[a](C:\\Users\\me\\My Docs\\a.png)")
    ).toBe("[a](<C:\\Users\\me\\My Docs\\a.png>)");
  });

  it("brackets file:, sandbox:, home and relative targets", () => {
    expect(normalizeLinkDestinations("[a](file:///My Docs/a.png)")).toBe(
      "[a](<file:///My Docs/a.png>)"
    );
    expect(normalizeLinkDestinations("[a](sandbox:/C:/My Docs/a.png)")).toBe(
      "[a](<sandbox:/C:/My Docs/a.png>)"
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
});
