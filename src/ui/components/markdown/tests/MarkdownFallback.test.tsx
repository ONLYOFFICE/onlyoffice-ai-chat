// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

// A renderer chunk that cannot be fetched (host offline) must not take the
// message down with it: the raw text shows instead, and the renderer comes
// back once the browser reports the connection is up again.

const state = vi.hoisted(() => ({ primitiveThrows: false }));

vi.mock("@assistant-ui/react-markdown/styles/dot.css", () => ({}));
vi.mock("katex/dist/katex.min.css", () => ({}));

vi.mock("@assistant-ui/react-markdown", () => ({
  MarkdownTextPrimitive: () => {
    if (state.primitiveThrows) throw new Error("render failed");
    return <div data-testid="markdown-text-primitive" />;
  },
}));

// Stands in for a chunk the browser could not download.
vi.mock("react-markdown", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

vi.mock("remark-gfm", () => ({ default: {} }));
vi.mock("remark-math", () => ({ default: {} }));
vi.mock("rehype-katex", () => ({ default: {} }));
vi.mock("../Markdown.utils", () => ({
  default: {},
  plainMarkdownComponents: {},
}));
vi.mock("../../../../shared/logger", () => ({
  default: { warn: vi.fn(), error: vi.fn() },
}));

import { MarkdownContent, MarkdownText } from "../index";

describe("markdown renderer fallback", () => {
  it("shows the raw text when the renderer chunk fails to load", async () => {
    render(<MarkdownContent>{"Hello\n**world**"}</MarkdownContent>);
    const fallback = await screen.findByText(/Hello/);
    expect(fallback.textContent).toBe("Hello\n**world**");
    expect(screen.queryByTestId("react-markdown")).toBeNull();
  });

  it("falls back to the part text and recovers on `online`", async () => {
    state.primitiveThrows = true;
    render(<MarkdownText text="no connection yet" />);
    expect(await screen.findByText("no connection yet")).toBeInTheDocument();

    state.primitiveThrows = false;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(
      await screen.findByTestId("markdown-text-primitive")
    ).toBeInTheDocument();
    expect(screen.queryByText("no connection yet")).toBeNull();
  });
});
