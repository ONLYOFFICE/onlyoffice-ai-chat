// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../../hooks/useDirection", () => ({
  useDirection: () => ({ isRTL: false, direction: "ltr" }),
}));

const attachmentGetSpy = vi.fn(
  (_ref: string): Promise<unknown> => Promise.resolve(null)
);
vi.mock("../../../providers/ApiProvider", () => ({
  useApi: () => ({
    attachments: { get: (ref: string) => attachmentGetSpy(ref) },
  }),
}));

const serverTypeSpy = vi.fn((_name: string): string => "custom");
vi.mock("../../../tools/context", () => ({
  useToolsContext: () => ({
    servers: {
      getServerType: (name: string) => serverTypeSpy(name),
      getHostToolGroupIds: () => ["docspace"],
      getHostToolGroupDisplayName: (id: string) =>
        id === "docspace" ? "ONLYOFFICE Document Server (MCP)" : id,
    },
  }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useMessageStore: (selector: (s: { isToolPending: boolean }) => unknown) =>
      selector({ isToolPending: false }),
    useServersStore: (
      selector: (s: { servers: Record<string, { name: string }[]> }) => unknown
    ) => selector({ servers: { "system-mcp": [{ name: "list_rooms" }] } }),
  }),
}));

vi.mock("../../icon", () => ({
  Icon: ({
    name,
  }: {
    name: string;
    size: number;
    color?: string;
    isStroke?: boolean;
    noColor?: boolean;
    width?: number;
    height?: number;
  }) => <span data-testid={`icon-${name}`}>{name}</span>,
}));

vi.mock("../../icon-button", () => ({
  IconButton: ({
    iconName,
    onClick,
  }: {
    iconName: string;
    onClick?: () => void;
    size?: number;
    disableHover?: boolean;
  }) => (
    <button data-testid={`icon-btn-${iconName}`} onClick={onClick}>
      {iconName}
    </button>
  ),
}));

// The picture's own behaviour (viewer, download) is covered by its tests;
// here only which pictures render, and with which height cap, matters.
vi.mock("../../generated-image", () => ({
  // A click stands in for the viewer's download button.
  GeneratedImage: ({
    src,
    alt,
    title,
    maxHeightVar,
    onDownload,
  }: {
    src: string;
    alt?: string;
    title?: string;
    maxHeightVar?: string;
    onDownload?: () => void;
  }) => (
    <img
      data-testid="tool-call-generated-image"
      src={src}
      alt={alt}
      data-title={title}
      data-max-height-var={maxHeightVar}
      onClick={onDownload}
    />
  ),
}));

vi.mock("../../loader", () => ({
  Loader: ({ size }: { size: number }) => (
    <div data-testid="loader" data-size={size}>
      Loading
    </div>
  ),
}));

const copySpy = vi.fn();
vi.mock("../../markdown/hooks/useCopyToClipboard", () => ({
  default: () => ({ isCopied: false, copyToClipboard: copySpy }),
}));

import { ToolFallback } from "../index";
import { WidgetConfigProvider } from "../../../../widget-config";
import type { ToolResultRenderProps } from "../../../pages/chat/tool-result-renderers";

const defaultProps = {
  toolName: "custom_my_tool",
  argsText: '{"query":"hello"}',
  result: undefined as unknown,
  type: "tool-call" as const,
  toolCallId: "tc-1",
  status: { type: "running" as const },
  args: { query: "hello" },
  addResult: vi.fn(),
  resume: vi.fn(),
};

describe("ToolFallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serverTypeSpy.mockImplementation(() => "custom");
  });

  describe("source line", () => {
    const expand = (label: string) =>
      fireEvent.click(
        screen.getByText(label).closest("[class*='cursor-pointer']")!
      );

    it("is hidden while the call is still running", () => {
      render(<ToolFallback {...defaultProps} />);
      expect(screen.queryByTestId("tool-call-source")).not.toBeInTheDocument();
    });

    it("titles the expanded card with the tool name", () => {
      render(<ToolFallback {...defaultProps} result="ok" />);
      expand("my_tool");
      expect(screen.getByTestId("tool-call-title")).toHaveTextContent(
        "ToolCall · my_tool"
      );
    });

    it("names a custom MCP server by its config key", () => {
      render(<ToolFallback {...defaultProps} result="ok" />);
      expand("my_tool");
      expect(screen.getByTestId("tool-call-source")).toHaveTextContent(
        "ToolCallSource: custom"
      );
    });

    it("names a host tool group by its display name", () => {
      serverTypeSpy.mockImplementation(() => "docspace");
      render(
        <ToolFallback
          {...defaultProps}
          toolName="docspace_insert_page"
          result="ok"
        />
      );
      expand("insert_page");
      expect(screen.getByTestId("tool-call-source")).toHaveTextContent(
        "ToolCallSource: ONLYOFFICE Document Server (MCP)"
      );
    });

    it("resolves a host-executed system server through the servers store", () => {
      serverTypeSpy.mockImplementation(() => "");
      render(
        <ToolFallback {...defaultProps} toolName="list_rooms" result="ok" />
      );
      expand("list_rooms");
      expect(screen.getByTestId("tool-call-source")).toHaveTextContent(
        "ToolCallSource: system-mcp"
      );
    });

    it("falls back to ONLYOFFICE for built-in tools", () => {
      serverTypeSpy.mockImplementation(() => "");
      render(
        <ToolFallback {...defaultProps} toolName="generate_image" result="ok" />
      );
      expand("generate_image");
      expect(screen.getByTestId("tool-call-source")).toHaveTextContent(
        "ToolCallSource: ONLYOFFICE"
      );
    });
  });

  it("renders tool name (stripped of server type prefix)", () => {
    render(<ToolFallback {...defaultProps} />);
    expect(screen.getByText("my_tool")).toBeInTheDocument();
  });

  it("uses a running aiChatIntent as the chip label, keeping the card", () => {
    render(
      <ToolFallback
        {...defaultProps}
        argsText={'{"query":"hello","aiChatIntent":"Reading the file"}'}
      />
    );
    // The model's one-line description labels the chip instead of the raw
    // tool id; the card chrome itself is unchanged.
    expect(screen.getByText("Reading the file")).toBeInTheDocument();
    expect(screen.queryByText("my_tool")).not.toBeInTheDocument();
    expect(screen.getByTestId("icon-code")).toBeInTheDocument();
  });

  it("keeps the intent label once the call completes", () => {
    render(
      <ToolFallback
        {...defaultProps}
        argsText={'{"aiChatIntent":"Searching the web…"}'}
        result="done"
      />
    );
    // Done → the same label stays, the running dots give way to the toggle
    // chevron, and the ellipsis the model wrote is stripped.
    expect(screen.getByText("Searching the web")).toBeInTheDocument();
    expect(screen.getByTestId("icon-arrow.right")).toBeInTheDocument();
    expect(screen.queryByTestId("icon-tool.called")).not.toBeInTheDocument();
  });

  it("renders the card for a call with no intent field", () => {
    const { container } = render(
      <ToolFallback {...defaultProps} argsText={'{"query":"x"}'} />
    );
    expect(screen.getByText("my_tool")).toBeInTheDocument();
    expect(container.querySelector("p")).toBeNull();
  });

  it("renders the card while the args are still streaming", () => {
    // Providers stream tool-call arguments fragment by fragment, so mid-call
    // `argsText` is an unparsable JSON prefix. The row shows regardless — the
    // tool name stands in until the intent string has streamed in.
    const { container } = render(
      <ToolFallback
        {...defaultProps}
        argsText='{"query":"hel'
        result={undefined}
      />
    );
    expect(screen.getByText(/my_tool/)).toBeInTheDocument();
    expect(container.textContent).toContain("...");
  });

  it("labels a still-streaming call with its intent once that string closes", () => {
    render(
      <ToolFallback
        {...defaultProps}
        argsText={
          '{"aiChatIntent":"Saving the \\"draft\\"","content":"lorem ip'
        }
        result={undefined}
      />
    );
    expect(screen.getByText(/Saving the "draft"/)).toBeInTheDocument();
    expect(screen.queryByText(/my_tool/)).not.toBeInTheDocument();
  });

  it("keeps the tool name while the intent string is still open", () => {
    render(
      <ToolFallback
        {...defaultProps}
        argsText={'{"aiChatIntent":"Saving th'}
        result={undefined}
      />
    );
    expect(screen.getByText(/my_tool/)).toBeInTheDocument();
  });

  it("shows the image placeholder while generate_image args are streaming", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_generate_image"
        argsText='{"prompt":"a ca'
        result={undefined}
      />
    );
    // The placeholder is a decorative canvas — its label lives in
    // `aria-label`, not in visible text — and it sits below the card.
    expect(screen.getByLabelText("CreatingImage")).toBeInTheDocument();
    expect(screen.getByText("generate_image")).toBeInTheDocument();
  });

  it("shows running dots and no toggle while the call is in flight", () => {
    const { container } = render(<ToolFallback {...defaultProps} />);
    expect(container.textContent).toContain("...");
    expect(screen.queryByTestId("icon-arrow.right")).not.toBeInTheDocument();
  });

  it("swaps the dots for the toggle once the result arrives", () => {
    const { container } = render(
      <ToolFallback {...defaultProps} result="done" />
    );
    expect(screen.getByTestId("icon-arrow.right")).toBeInTheDocument();
    expect(container.textContent).not.toContain("...");
    // No success tick — the chevron is the only "finished" signal.
    expect(screen.queryByTestId("icon-tool.called")).not.toBeInTheDocument();
  });

  it("toggles collapse on click", () => {
    render(<ToolFallback {...defaultProps} result="some result" />);
    expect(screen.queryByText("ToolCallArguments")).not.toBeInTheDocument();

    const clickable = screen
      .getByText("my_tool")
      .closest("[class*='cursor-pointer']")!;
    fireEvent.click(clickable);
    expect(screen.getByText("ToolCallArguments")).toBeInTheDocument();
    expect(screen.getByText("ToolCallResult")).toBeInTheDocument();

    fireEvent.click(clickable);
    expect(screen.queryByText("ToolCallArguments")).not.toBeInTheDocument();
  });

  it("shows args text when expanded", () => {
    render(<ToolFallback {...defaultProps} result="result text" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText('{"query":"hello"}')).toBeInTheDocument();
  });

  it("shows result when expanded and result is a string", () => {
    render(<ToolFallback {...defaultProps} result="result text" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("result text")).toBeInTheDocument();
  });

  it("renders arrow icon for collapsible state", () => {
    render(<ToolFallback {...defaultProps} result="done" />);
    expect(screen.getByTestId("icon-arrow.right")).toBeInTheDocument();
  });

  it("renders arrow.bottom icon when expanded", () => {
    render(<ToolFallback {...defaultProps} result="done" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByTestId("icon-arrow.bottom")).toBeInTheDocument();
  });

  it("renders code icon for non-web-search tools", () => {
    render(<ToolFallback {...defaultProps} />);
    expect(screen.getByTestId("icon-code")).toBeInTheDocument();
  });

  it("shows error icon when result has error", () => {
    const errorResult = JSON.stringify({
      data: { error: "Something went wrong" },
    });
    render(<ToolFallback {...defaultProps} result={errorResult} />);
    expect(screen.getByTestId("icon-status.error")).toBeInTheDocument();
  });

  it("renders web_search tool with search icon and query", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test query"}'
      />
    );
    expect(screen.getByTestId("icon-btn-web-search")).toBeInTheDocument();
    expect(screen.getByText("test query")).toBeInTheDocument();
  });

  it("does not show arrow for web_search when loading", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test query"}'
        result={undefined}
      />
    );
    expect(screen.queryByTestId("icon-arrow.right")).not.toBeInTheDocument();
    expect(screen.queryByTestId("icon-arrow.bottom")).not.toBeInTheDocument();
  });

  it("renders web_crawling tool with external link icon", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_crawling"
        argsText='{"urls":["https://example.com"]}'
        result="done"
      />
    );
    expect(screen.getByTestId("icon-btn-external")).toBeInTheDocument();
  });

  it("opens URL in new tab when web_crawling is clicked", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_crawling"
        argsText='{"urls":["https://example.com"]}'
        result="done"
      />
    );
    const clickable = screen
      .getByText(/web_crawling/)
      .closest("[class*='cursor-pointer']")!;
    fireEvent.click(clickable);
    expect(windowOpen).toHaveBeenCalledWith(
      "https://example.com/",
      "_blank",
      "noopener,noreferrer"
    );
    windowOpen.mockRestore();
  });

  it("does not open a non-http(s) web_crawling URL", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_crawling"
        argsText='{"urls":["javascript:alert(document.domain)"]}'
        result="done"
      />
    );
    expect(screen.queryByTestId("icon-btn-external")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tool-call-header"));
    expect(windowOpen).not.toHaveBeenCalled();
    // Falls back to an ordinary card, so the suspicious arguments can be read.
    expect(screen.getByTestId("tool-call-body")).toBeInTheDocument();
    windowOpen.mockRestore();
  });

  it("does not open anything while web_crawling args are streaming", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_crawling"
        argsText='{"urls":["https://exa'
        result={undefined}
      />
    );
    fireEvent.click(screen.getByTestId("tool-call-header"));
    expect(windowOpen).not.toHaveBeenCalled();
    windowOpen.mockRestore();
  });

  it("shows empty args as {} when argsText is empty", () => {
    render(<ToolFallback {...defaultProps} argsText="" result="result" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("{}")).toBeInTheDocument();
  });

  it("handles nested args with .args property", () => {
    render(
      <ToolFallback
        {...defaultProps}
        argsText='{"args":{"nested":"value"}}'
        result="result"
      />
    );
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText('{"nested":"value"}')).toBeInTheDocument();
  });

  it("shows web search results as clickable items", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    const searchResult = JSON.stringify({
      data: [
        {
          id: "r1",
          title: "Result One",
          url: "https://result1.com",
        },
        {
          id: "r2",
          title: "Result Two",
          url: "https://result2.com",
        },
      ],
    });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={searchResult}
      />
    );
    // Expand
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("Result One")).toBeInTheDocument();
    expect(screen.getByText("Result Two")).toBeInTheDocument();

    // Click a result to open URL
    fireEvent.click(screen.getByText("Result One"));
    expect(windowOpen).toHaveBeenCalledWith(
      "https://result1.com/",
      "_blank",
      "noopener,noreferrer"
    );
    windowOpen.mockRestore();
  });

  it("does not open a web search result with a non-http(s) URL", () => {
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
    const searchResult = JSON.stringify({
      data: [{ id: "r1", title: "Evil", url: "javascript:alert(1)" }],
    });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={searchResult}
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    fireEvent.click(screen.getByText("Evil"));
    expect(windowOpen).not.toHaveBeenCalled();
    windowOpen.mockRestore();
  });

  it("shows error in web search result when error is present", () => {
    const errorResult = JSON.stringify({
      data: { error: "Search failed" },
    });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={errorResult}
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("Search failed")).toBeInTheDocument();
  });

  it("shows raw result for web search when no data array", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result="raw string result"
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("raw string result")).toBeInTheDocument();
  });

  it("does not show args section for web_search when expanded", () => {
    const searchResult = JSON.stringify({
      data: [{ id: "r1", title: "Result", url: "https://r.com" }],
    });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={searchResult}
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.queryByText("ToolCallArguments")).not.toBeInTheDocument();
  });

  it("shows copy buttons for args and result when expanded", () => {
    render(<ToolFallback {...defaultProps} result="done" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    const copyIcons = screen.getAllByTestId("icon-btn-copy");
    expect(copyIcons).toHaveLength(2);
  });

  it("shows web search with arrow when result is loaded", () => {
    const searchResult = JSON.stringify({ data: [] });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={searchResult}
      />
    );
    expect(screen.getByTestId("icon-arrow.right")).toBeInTheDocument();
  });

  it("shows empty web search results as raw JSON", () => {
    const searchResult = JSON.stringify({ data: [] });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={searchResult}
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    // Empty array results should render as pre with the raw string
    expect(screen.getByText(searchResult)).toBeInTheDocument();
  });

  it("handles non-JSON result string for web search gracefully", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result="not valid json at all"
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("not valid json at all")).toBeInTheDocument();
  });

  it("handles invalid argsText gracefully", () => {
    render(
      <ToolFallback {...defaultProps} argsText="not json" result="result" />
    );
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("not json")).toBeInTheDocument();
  });

  it("stringifies object result in non-web-search tool", () => {
    const objResult = { foo: "bar" };
    render(<ToolFallback {...defaultProps} result={objResult} />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    // The result is JSON.stringify'd with indentation, rendered in a <pre>
    const preElements = document.querySelectorAll("pre");
    const resultPre = Array.from(preElements).find((el) =>
      el.textContent?.includes('"foo"')
    );
    expect(resultPre).toBeTruthy();
    expect(resultPre?.textContent).toContain('"bar"');
  });

  it("renders web_crawling name with pipe separator", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_crawling"
        argsText='{"urls":["https://example.com"]}'
        result="done"
      />
    );
    expect(
      screen.getByText("web_crawling | https://example.com")
    ).toBeInTheDocument();
  });

  it("clicking args copy icon copies the args text to the clipboard", () => {
    copySpy.mockClear();
    render(<ToolFallback {...defaultProps} result="done" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    const copySpans = document.querySelectorAll("span.cursor-pointer");
    fireEvent.click(copySpans[0]);
    expect(copySpy).toHaveBeenCalledWith('{"query":"hello"}');
  });

  it("clicking result copy icon copies the result to the clipboard", () => {
    copySpy.mockClear();
    render(<ToolFallback {...defaultProps} result="done" />);
    fireEvent.click(
      screen.getByText("my_tool").closest("[class*='cursor-pointer']")!
    );
    const copySpans = document.querySelectorAll("span.cursor-pointer");
    fireEvent.click(copySpans[1]);
    expect(copySpy).toHaveBeenCalledWith("done");
  });

  it("does not expand when web_search is still loading", () => {
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={undefined}
      />
    );
    fireEvent.click(screen.getByText("test").parentElement!);
    // Should stay collapsed — a running call shows no toggle at all
    expect(screen.queryByText("ToolCallArguments")).not.toBeInTheDocument();
  });

  it("handles web search result that is a non-JSON string gracefully via catch block", () => {
    // This triggers the catch block in the web search rendering IIFE
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={"not-json-at-all"}
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("not-json-at-all")).toBeInTheDocument();
  });

  it("renders web search error result with string type", () => {
    // When parsedResult?.data?.error exists but parsedResult is a string
    const errorResult = JSON.stringify({ data: { error: "API Error" } });
    render(
      <ToolFallback
        {...defaultProps}
        toolName="custom_web_search"
        argsText='{"query":"test"}'
        result={errorResult}
      />
    );
    fireEvent.click(
      screen.getByText("test").closest("[class*='cursor-pointer']")!
    );
    expect(screen.getByText("API Error")).toBeInTheDocument();
  });

  describe("tool result images", () => {
    it("renders inline MCP image blocks as pictures and hides the base64 in the raw view", () => {
      render(
        <ToolFallback
          {...defaultProps}
          status={{ type: "complete" as const }}
          result={JSON.stringify({
            content: [
              { type: "text", text: "shot" },
              { type: "image", data: "AAAA", mimeType: "image/jpeg" },
              { type: "image", data: "BBBB" },
            ],
          })}
        />
      );
      const imgs = screen.getAllByTestId("tool-call-generated-image");
      expect(imgs.map((img) => img.getAttribute("src"))).toEqual([
        "data:image/jpeg;base64,AAAA",
        "data:image/png;base64,BBBB",
      ]);

      fireEvent.click(screen.getByTestId("tool-call-header"));
      const raw = screen.getByTestId("tool-call-result").textContent ?? "";
      expect(raw).toContain("<base64 omitted>");
      expect(raw).not.toContain("AAAA");
    });

    it("caps a tool picture's height and draws a generated image in its card", () => {
      const { unmount } = render(
        <ToolFallback
          {...defaultProps}
          status={{ type: "complete" as const }}
          result={JSON.stringify({
            content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
          })}
        />
      );
      expect(
        screen
          .getByTestId("tool-call-generated-image")
          .getAttribute("data-max-height-var")
      ).toBe("--chat-message-tool-call-image-max-height");
      expect(screen.queryByTestId("generated-image-card")).toBeNull();
      unmount();

      render(
        <ToolFallback
          {...defaultProps}
          toolName="generate_image"
          status={{ type: "complete" as const }}
          result={JSON.stringify({ data: { base64: "BBBB" } })}
        />
      );
      const card = screen.getByTestId("generated-image-card");
      const img = screen.getByTestId("tool-call-generated-image");
      expect(card.contains(img)).toBe(true);
      expect(img.getAttribute("data-max-height-var")).toBe(
        "--chat-generated-image-max-height"
      );
    });

    it("shows at most 5 pictures and leaves the rest unfetched", async () => {
      attachmentGetSpy.mockImplementation(() =>
        Promise.resolve({ base64: "data:image/png;base64,REF" })
      );
      render(
        <ToolFallback
          {...defaultProps}
          status={{ type: "complete" as const }}
          result={JSON.stringify({
            content: Array.from({ length: 8 }, (_, i) => ({
              type: "image",
              ref: `shot-${i}`,
            })),
          })}
        />
      );

      await waitFor(() => {
        expect(screen.getAllByTestId("tool-call-generated-image")).toHaveLength(
          5
        );
      });
      const fetched = new Set(attachmentGetSpy.mock.calls.map(([ref]) => ref));
      expect([...fetched].sort()).toEqual([
        "shot-0",
        "shot-1",
        "shot-2",
        "shot-3",
        "shot-4",
      ]);
    });

    it("hydrates persisted MCP image refs through api.attachments", async () => {
      attachmentGetSpy.mockImplementation((ref: string) =>
        Promise.resolve(
          ref === "att-1" ? { base64: "data:image/png;base64,REF1" } : null
        )
      );
      render(
        <ToolFallback
          {...defaultProps}
          status={{ type: "complete" as const }}
          result={JSON.stringify({
            content: [
              { type: "image", ref: "att-1", mimeType: "image/png" },
              { type: "image", ref: "att-missing" },
            ],
          })}
        />
      );
      // Placeholder while the refs hydrate.
      expect(screen.getByLabelText("CreatingImage")).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getAllByTestId("tool-call-generated-image")).toHaveLength(
          1
        );
      });
      expect(
        screen.getByTestId("tool-call-generated-image").getAttribute("src")
      ).toBe("data:image/png;base64,REF1");
      expect(attachmentGetSpy).toHaveBeenCalledWith("att-1");
      expect(attachmentGetSpy).toHaveBeenCalledWith("att-missing");
    });

    it("renders the legacy generate_image ref marker for any tool name", async () => {
      attachmentGetSpy.mockImplementation(() =>
        Promise.resolve({ base64: "RAW64" })
      );
      render(
        <ToolFallback
          {...defaultProps}
          toolName="docspace_render_chart"
          status={{ type: "complete" as const }}
          result={JSON.stringify({ data: { ref: "att-9" } })}
        />
      );
      await waitFor(() => {
        expect(
          screen.getByTestId("tool-call-generated-image").getAttribute("src")
        ).toBe("data:image/png;base64,RAW64");
      });
    });

    it("shows no picture for a text-only result", () => {
      render(
        <ToolFallback
          {...defaultProps}
          status={{ type: "complete" as const }}
          result={JSON.stringify({
            content: [{ type: "text", text: "hello" }],
          })}
        />
      );
      expect(screen.queryByTestId("tool-call-generated-image")).toBeNull();
      expect(screen.queryByLabelText("CreatingImage")).toBeNull();
    });
  });

  describe("generated image card", () => {
    const renderGenerated = (
      result: unknown,
      config?: Parameters<typeof WidgetConfigProvider>[0]["config"]
    ) =>
      render(
        <WidgetConfigProvider config={config}>
          <ToolFallback
            {...defaultProps}
            toolName="generate_image"
            toolCallId="call-7"
            status={{ type: "complete" as const }}
            result={JSON.stringify(result)}
          />
        </WidgetConfigProvider>
      );

    it("names an inline picture with the fallback and its extension, as generated", () => {
      renderGenerated({ data: { base64: "data:image/jpeg;base64,BBBB" } });
      expect(screen.getByTestId("generated-image-name").textContent).toBe(
        "GeneratedImage.jpg · GeneratedMark"
      );
      expect(
        screen.getByTestId("tool-call-generated-image").getAttribute("alt")
      ).toBe("GeneratedImage.jpg");
      expect(screen.getByTestId("generated-image-download")).toHaveTextContent(
        "Download"
      );
    });

    it("names a stored picture by its record and hands the host what it needs", async () => {
      attachmentGetSpy.mockImplementation(() =>
        Promise.resolve({
          id: "att-5",
          kind: "image",
          title: "generated_image_2026-11-17_10-00-00.png",
          path: "4211/generated_image_2026-11-17_10-00-00.png",
          base64: "data:image/png;base64,REF",
        })
      );
      const onClick = vi.fn();
      renderGenerated(
        { data: { ref: "att-5" } },
        {
          generatedImageActions: [
            { id: "save-to-room", label: "Save to room…", onClick },
          ],
        }
      );

      await waitFor(() => {
        expect(screen.getByTestId("generated-image-name").textContent).toBe(
          "generated_image_2026-11-17_10-00-00.png · GeneratedMark"
        );
      });
      fireEvent.click(
        screen.getByTestId("generated-image-action-save-to-room")
      );
      expect(onClick).toHaveBeenCalledWith({
        name: "generated_image_2026-11-17_10-00-00.png",
        src: "data:image/png;base64,REF",
        ref: "att-5",
        path: "4211/generated_image_2026-11-17_10-00-00.png",
        toolName: "generate_image",
        toolCallId: "call-7",
      });
    });

    it("does not take a tool id stored as the title for a file name", async () => {
      attachmentGetSpy.mockImplementation(() =>
        Promise.resolve({ title: "generate_image", base64: "RAW64" })
      );
      renderGenerated({ data: { ref: "att-6" } });
      await waitFor(() => {
        expect(screen.getByTestId("generated-image-name").textContent).toBe(
          "GeneratedImage.png · GeneratedMark"
        );
      });
    });

    it("leaves out an action the host hides for the image", () => {
      renderGenerated(
        { data: { base64: "BBBB" } },
        {
          generatedImageActions: [
            {
              id: "hidden",
              label: "Hidden",
              onClick: vi.fn(),
              isVisible: () => false,
            },
            { id: "shown", label: "Shown", onClick: vi.fn() },
          ],
        }
      );
      expect(screen.queryByTestId("generated-image-action-hidden")).toBeNull();
      expect(
        screen.getByTestId("generated-image-action-shown")
      ).toBeInTheDocument();
    });

    it("survives an action that throws", () => {
      renderGenerated(
        { data: { base64: "BBBB" } },
        {
          generatedImageActions: [
            {
              id: "boom",
              label: "Boom",
              onClick: () => {
                throw new Error("boom");
              },
            },
          ],
        }
      );
      expect(() =>
        fireEvent.click(screen.getByTestId("generated-image-action-boom"))
      ).not.toThrow();
      expect(screen.getByTestId("generated-image-card")).toBeInTheDocument();
    });

    it("downloads the picture through the browser under the card's name", () => {
      const clicked: { href: string; download: string }[] = [];
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(function (this: HTMLAnchorElement) {
          clicked.push({ href: this.href, download: this.download });
        });
      // A data URL is downloaded through a blob URL (see `downloadImage`).
      const { createObjectURL, revokeObjectURL } = URL;
      URL.createObjectURL = vi.fn(() => "blob:card");
      URL.revokeObjectURL = vi.fn();
      renderGenerated({ data: { base64: "data:image/png;base64,BBBB" } });

      fireEvent.click(screen.getByTestId("generated-image-download"));

      expect(clicked).toEqual([
        { href: "blob:card", download: "GeneratedImage.png" },
      ]);
      // The link it used is gone again.
      expect(document.querySelector("a[download]")).toBeNull();
      clickSpy.mockRestore();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });

    it("gives the picture's viewer the card's name and Download", () => {
      const onDownload = vi.fn();
      renderGenerated(
        { data: { base64: "BBBB" } },
        { onDownloadGeneratedImage: onDownload }
      );

      const picture = screen.getByTestId("tool-call-generated-image");
      expect(picture.getAttribute("data-title")).toBe("GeneratedImage.png");
      fireEvent.click(picture);

      expect(onDownload).toHaveBeenCalledWith(
        expect.objectContaining({ name: "GeneratedImage.png" })
      );
    });

    it("lets the host take over Download", () => {
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click");
      const onDownload = vi.fn();
      renderGenerated(
        { data: { base64: "BBBB" } },
        { onDownloadGeneratedImage: onDownload }
      );

      fireEvent.click(screen.getByTestId("generated-image-download"));

      expect(onDownload).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "GeneratedImage.png",
          src: "data:image/png;base64,BBBB",
        })
      );
      expect(clickSpy).not.toHaveBeenCalled();
      clickSpy.mockRestore();
    });

    it("shows the placeholder, not a card, while the picture is generated", () => {
      render(
        <ToolFallback
          {...defaultProps}
          toolName="generate_image"
          argsText='{"prompt":"a cat"}'
        />
      );
      expect(screen.getByLabelText("CreatingImage")).toBeInTheDocument();
      expect(screen.queryByTestId("generated-image-card")).toBeNull();
    });
  });

  describe("host renderers of named tools", () => {
    const DocCard = (props: ToolResultRenderProps) =>
      props.isRunning ? null : (
        <div data-testid="doc-card">
          {(props.parsedResult as { title?: string }).title}
        </div>
      );

    it("draws the host's renderer under the row, keyed by the full name", () => {
      serverTypeSpy.mockImplementation(() => "docspace");
      const spy = vi.fn(DocCard);
      render(
        <WidgetConfigProvider
          config={{ toolResultRenderers: { docspace_create_file: spy } }}
        >
          <ToolFallback
            {...defaultProps}
            toolName="docspace_create_file"
            toolCallId="call-1"
            argsText={JSON.stringify({
              aiChatIntent: "Creating the proposal",
              title: "Proposal for Acme Corp.docx",
            })}
            status={{ type: "complete" as const }}
            result={JSON.stringify({
              id: 42,
              title: "Proposal for Acme Corp.docx",
            })}
          />
        </WidgetConfigProvider>
      );

      expect(screen.getByTestId("doc-card")).toHaveTextContent(
        "Proposal for Acme Corp.docx"
      );
      // The call's row stays above the card.
      expect(screen.getByTestId("tool-call-header")).toBeInTheDocument();
      expect(spy.mock.calls.at(-1)?.[0]).toEqual({
        toolName: "docspace_create_file",
        name: "create_file",
        serverType: "docspace",
        toolCallId: "call-1",
        args: { title: "Proposal for Acme Corp.docx" },
        result: JSON.stringify({
          id: 42,
          title: "Proposal for Acme Corp.docx",
        }),
        parsedResult: { id: 42, title: "Proposal for Acme Corp.docx" },
        isRunning: false,
        isError: false,
      });
    });

    it("finds the renderer by the bare name too, and tells it the call still runs", () => {
      serverTypeSpy.mockImplementation(() => "docspace");
      const spy = vi.fn(DocCard);
      render(
        <WidgetConfigProvider
          config={{ toolResultRenderers: { create_file: spy } }}
        >
          <ToolFallback {...defaultProps} toolName="docspace_create_file" />
        </WidgetConfigProvider>
      );
      expect(spy).toHaveBeenCalled();
      expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({
        isRunning: true,
        result: undefined,
      });
      expect(screen.queryByTestId("doc-card")).toBeNull();
    });

    it("reports an error result to the renderer", () => {
      const spy = vi.fn((_props: ToolResultRenderProps) => null);
      render(
        <WidgetConfigProvider
          config={{ toolResultRenderers: { my_tool: spy } }}
        >
          <ToolFallback
            {...defaultProps}
            status={{ type: "complete" as const }}
            result={JSON.stringify({
              isError: true,
              content: [{ type: "text", text: "no rights" }],
            })}
          />
        </WidgetConfigProvider>
      );
      expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({ isError: true });
    });

    it("draws in place of the widget's pictures for that tool", () => {
      render(
        <WidgetConfigProvider
          config={{
            toolResultRenderers: {
              generate_image: () => <div data-testid="host-image" />,
            },
          }}
        >
          <ToolFallback
            {...defaultProps}
            toolName="generate_image"
            status={{ type: "complete" as const }}
            result={JSON.stringify({ data: { base64: "BBBB" } })}
          />
        </WidgetConfigProvider>
      );
      expect(screen.getByTestId("host-image")).toBeInTheDocument();
      expect(screen.queryByTestId("generated-image-card")).toBeNull();
    });

    it("leaves other tools to the widget", () => {
      render(
        <WidgetConfigProvider
          config={{
            toolResultRenderers: {
              other_tool: () => <div data-testid="host-other" />,
            },
          }}
        >
          <ToolFallback
            {...defaultProps}
            toolName="generate_image"
            status={{ type: "complete" as const }}
            result={JSON.stringify({ data: { base64: "BBBB" } })}
          />
        </WidgetConfigProvider>
      );
      expect(screen.queryByTestId("host-other")).toBeNull();
      expect(screen.getByTestId("generated-image-card")).toBeInTheDocument();
    });

    it("falls back to the widget's drawing when the renderer throws", () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const Broken = () => {
        throw new Error("boom");
      };
      render(
        <WidgetConfigProvider
          config={{ toolResultRenderers: { generate_image: Broken } }}
        >
          <ToolFallback
            {...defaultProps}
            toolName="generate_image"
            status={{ type: "complete" as const }}
            result={JSON.stringify({ data: { base64: "BBBB" } })}
          />
        </WidgetConfigProvider>
      );
      expect(screen.getByTestId("generated-image-card")).toBeInTheDocument();
      expect(screen.getByTestId("tool-call-header")).toBeInTheDocument();
      consoleError.mockRestore();
    });
  });

  describe("tool progress", () => {
    const steps = [
      "Open Q3-report.docx",
      "Read the document structure",
      "Find the revenue table",
      "Recalculate the totals",
      "Build the chart",
    ];
    const entries = steps.map((message, i) => ({ progress: i + 1, message }));
    const stepTexts = () =>
      screen
        .getAllByTestId("tool-call-progress-step")
        .map((el) => el.textContent?.replace(/\.+$/, ""));

    it("draws every step under the header while the call runs", () => {
      render(
        <ToolFallback {...defaultProps} artifact={{ progress: entries }} />
      );
      expect(stepTexts()).toEqual(steps);
      const current = screen
        .getAllByTestId("tool-call-progress-step")
        .filter((el) => el.dataset.current);
      expect(current.map((el) => el.textContent)).toEqual([
        "Build the chart...",
      ]);
    });

    it("keeps a long log in its scrolled box, with no toggle", () => {
      const long = Array.from({ length: 60 }, (_, i) => ({
        progress: i + 1,
        message: `Step ${i + 1}`,
      }));
      render(<ToolFallback {...defaultProps} artifact={{ progress: long }} />);
      expect(screen.getAllByTestId("tool-call-progress-step")).toHaveLength(60);
      expect(screen.getByTestId("tool-call-progress").className).toContain(
        "overflow-y-auto"
      );
      expect(screen.queryByTestId("tool-call-progress-earlier")).toBeNull();
    });

    it("goes away once the result lands", () => {
      render(
        <ToolFallback
          {...defaultProps}
          status={{ type: "complete" as const }}
          result="ok"
          artifact={{ progress: entries }}
        />
      );
      expect(screen.queryByTestId("tool-call-progress")).toBeNull();
    });

    it("ignores an artifact without usable lines", () => {
      render(
        <ToolFallback
          {...defaultProps}
          artifact={{ progress: [42, "Open", { message: "No number" }] }}
        />
      );
      expect(screen.queryByTestId("tool-call-progress")).toBeNull();
    });

    it("shows the share done on the current step when there is a total", () => {
      render(
        <ToolFallback
          {...defaultProps}
          artifact={{
            progress: [
              { progress: 1, message: "Copy" },
              { progress: 3, total: 4, message: "Index" },
            ],
          }}
        />
      );
      const percents = screen.getAllByTestId("tool-call-progress-percent");
      expect(percents).toHaveLength(1);
      expect(percents[0]).toHaveTextContent("75%");
    });

    it("labels a numbers-only entry with its share", () => {
      render(
        <ToolFallback
          {...defaultProps}
          artifact={{ progress: [{ progress: 1, total: 4 }] }}
        />
      );
      expect(stepTexts()).toEqual(["25%"]);
    });

    it("labels a finished numbers-only entry, and one without a total by its value", () => {
      render(
        <ToolFallback
          {...defaultProps}
          artifact={{
            progress: [
              { progress: 1, total: 4 },
              { progress: 7, message: "Index" },
            ],
          }}
        />
      );
      expect(stepTexts()).toEqual(["25%", "Index"]);
    });

    it("keeps each step's marker outside any clipped box", () => {
      render(
        <ToolFallback {...defaultProps} artifact={{ progress: entries }} />
      );
      for (const step of screen.getAllByTestId("tool-call-progress-step")) {
        // The marker is positioned outside the step's start edge, so the
        // step itself must not clip (truncate = overflow: hidden).
        expect(step.className).not.toMatch(/\btruncate\b/);
      }
    });
  });
});
