// @vitest-environment jsdom
// Integration tests for the plain react-markdown path (MarkdownContent):
// real react-markdown, real plainMarkdownComponents, real shiki — only the
// UI chrome around CodeHeader is stubbed.
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@assistant-ui/react-markdown/styles/dot.css", () => ({}));
vi.mock("katex/dist/katex.min.css", () => ({}));

vi.mock("../hooks/useCopyToClipboard", () => ({
  default: () => ({ isCopied: false, copyToClipboard: vi.fn() }),
}));

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    IconButton: ({ iconName }: { iconName: string }) => (
      <span data-testid={`icon-${iconName}`}>{iconName}</span>
    ),
    TooltipIconButton: ({
      children,
      onClick,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
    }) => (
      <button data-testid="copy-button" onClick={onClick}>
        {children}
      </button>
    ),
  }),
}));

import { MarkdownContent } from "../index";

describe("MarkdownContent code blocks", () => {
  it("renders a fenced block with a language header, copy button, and shiki output", async () => {
    const md = "```python\nprint('hi')\n```";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);

    // CodeHeader: language label + copy button.
    expect(await screen.findByText("python")).toBeInTheDocument();
    expect(screen.getByTestId("copy-button")).toBeInTheDocument();

    // Shiki output resolves asynchronously — token spans appear once the
    // grammar/theme load finishes.
    await waitFor(
      () => {
        expect(container.querySelectorAll(".line span").length).toBeGreaterThan(
          0
        );
      },
      { timeout: 10_000 }
    );

    // A fenced block must NOT carry the inline-code styling.
    for (const code of Array.from(container.querySelectorAll("code"))) {
      expect(code.className).not.toContain("font-bold");
      expect(code.className).not.toContain("italic");
    }
  }, 15_000);

  it("renders a language-less fence as a block, not inline code", async () => {
    const md = "```\nfoo\nbar\n```";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);

    // Still gets the block chrome (copy button; the header just shows no
    // language), and the content is present.
    expect(await screen.findByTestId("copy-button")).toBeInTheDocument();
    await waitFor(() => {
      expect(container.textContent).toContain("foo");
    });

    for (const code of Array.from(container.querySelectorAll("code"))) {
      expect(code.className).not.toContain("font-bold");
      expect(code.className).not.toContain("italic");
    }
  }, 15_000);

  it("keeps the inline-code styling for `inline code`", async () => {
    const { container } = render(
      <MarkdownContent>{"Use `foo` here"}</MarkdownContent>
    );

    const code = await waitFor(() => {
      const el = container.querySelector("code");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(code.className).toContain("italic");
    expect(code.className).not.toContain("font-bold");
    expect(screen.queryByTestId("copy-button")).not.toBeInTheDocument();
  });
});

describe("MarkdownContent images", () => {
  it("does not load a remote image, linking to it instead", () => {
    const md = "![chart](https://attacker.example/?d=secret)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    expect(container.querySelector("img")).toBeNull();
    const link = screen.getByTestId("markdown-image");
    expect(link.tagName).toBe("A");
    expect(link.textContent).toBe("chart");
    expect(link.getAttribute("href")).toBe(
      "https://attacker.example/?d=secret"
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("labels an image without alt text with its URL", () => {
    const md = "![](https://example.com/pic.png)";
    render(<MarkdownContent>{md}</MarkdownContent>);
    expect(screen.getByTestId("markdown-image").textContent).toBe(
      "https://example.com/pic.png"
    );
  });

  it("does not load protocol-relative or file: images", () => {
    const md =
      "![a](//attacker.example/a.png) ![b](file://attacker.example/share/b.png)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByTestId("markdown-image")).toHaveLength(2);
  });

  it("shows only the alt text for a scheme the sanitizer blanked", () => {
    const md = "![evil](javascript:alert(1))";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    expect(container.querySelector("img")).toBeNull();
    const label = screen.getByTestId("markdown-image");
    expect(label.tagName).toBe("SPAN");
    expect(label.textContent).toBe("evil");
  });

  it("renders an image inside a link as text, not a nested anchor", () => {
    const md = "[![build](https://img.example/badge.svg)](https://ci.example)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect(container.querySelector("a")!.getAttribute("href")).toBe(
      "https://ci.example"
    );
    expect(screen.getByTestId("markdown-image").tagName).toBe("SPAN");
  });
});

describe("MarkdownContent links", () => {
  it("keeps a file:// target so a host can open the file", () => {
    const md = "[report](file:///C:/Users/me/ai-tools-out/report.docx)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    const anchor = container.querySelector("a");
    expect(anchor).toBeTruthy();
    expect(anchor!.getAttribute("href")).toBe(
      "file:///C:/Users/me/ai-tools-out/report.docx"
    );
    expect(anchor!.getAttribute("target")).toBe("_blank");
  });

  it("links a file path that holds a space", () => {
    const md = "[book](/Users/me/My Docs/Report (1).epub)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    const anchor = container.querySelector("a");
    expect(anchor).toBeTruthy();
    expect(anchor!.textContent).toBe("book");
    expect(anchor!.getAttribute("href")).toBe(
      "/Users/me/My%20Docs/Report%20(1).epub"
    );
  });

  it("links a file:// target that holds a space", () => {
    const md = "[pic](file:///Users/me/My Docs/pic.png)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    expect(container.querySelector("a")!.getAttribute("href")).toBe(
      "file:///Users/me/My%20Docs/pic.png"
    );
  });

  it("links a Windows or sandbox: path that holds a space as a file URL", () => {
    const cases: [string, string][] = [
      [
        "[a](C:\\Users\\me\\My Docs\\a.png)",
        "file:///C:/Users/me/My%20Docs/a.png",
      ],
      [
        "[a](sandbox:/mnt/data/My Docs/a.epub)",
        "file:///mnt/data/My%20Docs/a.epub",
      ],
      ["[a](\\\\srv\\My Docs\\a.png)", "%5C%5Csrv%5CMy%20Docs%5Ca.png"],
    ];
    for (const [md, href] of cases) {
      const { container, unmount } = render(
        <MarkdownContent>{md}</MarkdownContent>
      );
      expect(container.querySelector("a")!.getAttribute("href")).toBe(href);
      unmount();
    }
  });

  it("shows a link with a space inside a ~~~ block exactly as written", () => {
    const md = "~~~\n[a](/My Docs/a.epub)\n~~~";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("[a](/My Docs/a.epub)");
  });

  it("renders a link with a blanked scheme as an inert anchor", () => {
    const md =
      "[C:\\\\Users\\\\me\\\\report.docx](sandbox:/C:/Users/me/report.docx)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    const anchor = container.querySelector("a");
    expect(anchor).toBeTruthy();
    expect(anchor!.textContent).toBe("C:\\Users\\me\\report.docx");
    expect(anchor!.hasAttribute("href")).toBe(false);
    expect(anchor!.hasAttribute("target")).toBe(false);
  });

  it("still opens an https link in a new tab", () => {
    const md = "[site](https://example.com)";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    const anchor = container.querySelector("a");
    expect(anchor!.getAttribute("href")).toBe("https://example.com");
    expect(anchor!.getAttribute("target")).toBe("_blank");
  });
});

describe("MarkdownContent math", () => {
  it("keeps dollar amounts in prose as plain text", async () => {
    const md =
      "revenue rising 12.2% to $4.60 million and 9% on-time; $210,000 saved";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    await waitFor(() => expect(container.querySelector("p")).toBeTruthy());
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.querySelector("p")!.textContent).toBe(md);
  });

  it("still renders \\(...\\) as an inline formula", async () => {
    const md = "Euler \\(e^{i\\pi}+1=0\\) done";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    await waitFor(() => expect(container.querySelector(".katex")).toBeTruthy());
    expect(container.querySelector(".katex-display")).toBeNull();
    expect(container.querySelector("p")!.textContent).toContain("Euler");
  });

  it("still renders \\[...\\] as a display formula", async () => {
    const md = "\\[\\int_0^1 x^2 dx\\]";
    const { container } = render(<MarkdownContent>{md}</MarkdownContent>);
    await waitFor(() =>
      expect(container.querySelector(".katex-display")).toBeTruthy()
    );
  });
});
