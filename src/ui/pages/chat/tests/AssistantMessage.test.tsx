// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";

const mockSaveAsFile = vi.fn().mockResolvedValue(undefined);
let mockPlatformFile: unknown = null;
let mockIsStreamRunning = false;
let mockMessages: unknown[] = [];
let mockMessageStatus: unknown = { type: "complete" };
let mockMessageParentId = "0";
let mockMessageContent: unknown[] = [{ type: "text", text: "Hello" }];
let mockAssistantActions: unknown[] | undefined = undefined;
let mockFormatChatError: unknown = undefined;
const mockReload = vi.fn();
let mockThreadId = "thread-1";
let mockProviderType: string | undefined = "openai";
let mockIsLast: boolean | undefined = true;
let mockComposerNotice: unknown = undefined;
let mockIsCopied = false;
let mockCopyToClipboard: unknown = undefined;
let mockMessageMetadata: unknown = undefined;
const mockSelectReplyVersion = vi.fn();
let mockAssistantLogo: unknown = undefined;
// The `status` assistant-ui hands a reasoning part: `complete` for any part
// but the message's last.
let mockReasoningStatus: unknown = undefined;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({
    // A real template for the one key whose placeholder the UI fills in.
    t: (k: string) => (k === "ThoughtFor" ? "Thought for {{duration}}" : k),
    locale: "en",
    changeLocale: vi.fn(),
    isRTL: false,
    direction: "ltr" as const,
  }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useMessageStore: Object.assign(
      ((
        selector?: (s: {
          isStreamRunning: boolean;
          messages: unknown[];
        }) => unknown
      ) => {
        const state = {
          isStreamRunning: mockIsStreamRunning,
          messages: mockMessages,
          selectReplyVersion: mockSelectReplyVersion,
        };
        return typeof selector === "function" ? selector(state) : state;
      }) as never,
      {
        getState: () => ({
          isStreamRunning: mockIsStreamRunning,
          messages: mockMessages,
        }),
      }
    ),
    useThreadsStore: Object.assign(
      ((selector?: (s: { threadId: string }) => unknown) => {
        const state = { threadId: mockThreadId };
        return typeof selector === "function" ? selector(state) : state;
      }) as never,
      { getState: () => ({ threadId: mockThreadId }) }
    ),
    useProfilesStore: (selector: (s: unknown) => unknown) =>
      selector({ providerType: mockProviderType }),
    selectCurrentChatProfile: (s: { providerType?: string }) => s,
  }),
}));

vi.mock("../../../providers/PlatformProvider/context", () => ({
  usePlatform: () => ({
    file: mockPlatformFile,
    copyToClipboard: mockCopyToClipboard,
  }),
}));

vi.mock("@assistant-ui/react", () => ({
  MessagePrimitive: {
    Root: ({
      children,
      asChild,
    }: {
      children: React.ReactNode;
      asChild?: boolean;
    }) => (
      <div data-testid="message-root" data-as-child={asChild}>
        {children}
      </div>
    ),
    Content: ({
      components,
    }: {
      components?: {
        tools?: unknown;
        Reasoning?: React.ComponentType<unknown>;
        Text?: React.ComponentType<{
          text: string;
          type: string;
          parentId?: string;
        }>;
      };
    }) => {
      const TextComp = components?.Text;
      const ReasoningComp = components?.Reasoning;
      return (
        <div data-testid="message-content">
          {mockMessageContent.map((item: unknown, i: number) => {
            const c = item as { type: string; text: string };
            if (c.type === "reasoning" && ReasoningComp) {
              return (
                <ReasoningComp
                  key={i}
                  {...({
                    text: c.text,
                    type: c.type,
                    parentId: mockMessageParentId,
                    status: mockReasoningStatus,
                  } as Record<string, unknown>)}
                />
              );
            }
            if (c.type === "text" && TextComp) {
              return (
                <TextComp
                  key={i}
                  text={c.text}
                  type={c.type}
                  parentId={mockMessageParentId}
                />
              );
            }
            return null;
          })}
        </div>
      );
    },
    Error: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="message-error-wrapper">{children}</div>
    ),
    If: ({
      children,
      copied,
    }: {
      children: React.ReactNode;
      copied?: boolean;
    }) => (
      <div
        data-testid={
          copied === true
            ? "if-copied"
            : copied === false
              ? "if-not-copied"
              : "if-unknown"
        }
      >
        {children}
      </div>
    ),
  },
  ActionBarPrimitive: {
    Root: ({
      children,
      hidden,
      className: _className,
    }: {
      children: React.ReactNode;
      hidden?: boolean;
      className?: string;
    }) => (
      <div data-testid="action-bar" data-hidden={hidden}>
        {children}
      </div>
    ),
    Copy: ({
      children,
      asChild: _asChild,
    }: {
      children: React.ReactNode;
      asChild?: boolean;
    }) => <div data-testid="action-copy">{children}</div>,
    Reload: ({
      children,
      asChild: _asChild,
    }: {
      children: React.ReactNode;
      asChild?: boolean;
    }) => (
      <div data-testid="action-reload" onClick={mockReload}>
        {children}
      </div>
    ),
  },
  ErrorPrimitive: {
    Root: ({
      children,
      className: _className,
    }: {
      children: React.ReactNode;
      className?: string;
    }) => <div data-testid="error-root">{children}</div>,
    Message: ({ className: _className }: { className?: string }) => (
      <span data-testid="error-message" />
    ),
  },
  useAuiState: (selector: (s: unknown) => unknown) =>
    selector({
      message: {
        id: "msg-1",
        metadata: mockMessageMetadata,
        isLast: mockIsLast,
        status: mockMessageStatus,
        parentId: mockMessageParentId,
        content: mockMessageContent,
        isCopied: mockIsCopied,
      },
    }),
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      children,
      initial: _initial,
      animate: _animate,
      ...props
    }: {
      children?: React.ReactNode;
      initial?: unknown;
      animate?: unknown;
      [key: string]: unknown;
    }) => (
      <div data-testid="motion-div" {...props}>
        {children}
      </div>
    ),
    span: ({
      children,
      initial: _initial,
      animate: _animate,
      transition: _transition,
      ...props
    }: {
      children?: React.ReactNode;
      initial?: unknown;
      animate?: unknown;
      transition?: unknown;
      [key: string]: unknown;
    }) => <span {...props}>{children}</span>,
  },
}));

vi.mock("../../../components/markdown", () => ({
  MarkdownContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
  // Streaming assistant text renders through the block-memoized primitive.
  MarkdownText: (props: { text?: string; children?: React.ReactNode }) => (
    <div data-testid="markdown-text">{props.text ?? props.children}</div>
  ),
}));

vi.mock("../../../components/icon", () => ({
  Icon: (props: Record<string, unknown>) => (
    <span
      data-testid="icon"
      data-name={props.name as string}
      className={props.className as string}
    />
  ),
}));

vi.mock("../../../components/icon-button", () => ({
  IconButton: (props: Record<string, unknown>) => (
    <button
      data-testid={`icon-btn-${props.iconName}`}
      onClick={props.onClick as (() => void) | undefined}
      disabled={props.disabled as boolean | undefined}
    />
  ),
}));

vi.mock("../../../components/loader", () => ({
  Loader: ({ size }: { size?: number }) => (
    <div data-testid="loader" data-size={size} />
  ),
}));

vi.mock("../../../components/tooltip-icon-button", () => ({
  TooltipIconButton: ({
    children,
    tooltip,
    onClick,
  }: {
    children: React.ReactNode;
    tooltip?: string;
    onClick?: () => void;
  }) => (
    // The real component spreads the rest props onto its wrapper, so `onClick`
    // lands on the wrapper rather than the icon button inside.
    <div data-testid="tooltip-btn" data-tooltip={tooltip} onClick={onClick}>
      {children}
    </div>
  ),
}));

vi.mock("../../../components/tool-fallback", () => ({
  ToolFallback: () => <div data-testid="tool-fallback" />,
}));

vi.mock("../../../../shared/utils", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
  convertMessagesToMd: vi.fn(() => "# Title\nContent"),
  getMessageTitleFromMd: vi.fn(() => "Title"),
}));

vi.mock("../../../../utils", () => ({
  getMessageText: vi.fn((m: { content: unknown }) => {
    if (typeof m.content === "string") return m.content;
    if (!Array.isArray(m.content)) return "";
    return (m.content as { type: string; text?: string }[])
      .filter((p) => p.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n\n");
  }),
  removeSpecialCharacter: vi.fn((s: string) => s.replace(/[\\/:*"<>|?]/g, "")),
}));

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({
    assistantActions: mockAssistantActions,
    formatChatError: mockFormatChatError,
    composerNotice: mockComposerNotice,
    assistantLogo: mockAssistantLogo,
  }),
}));

import { getMessageTitleFromMd } from "../../../../shared/utils";
import { AssistantMessage } from "../sub-components/AssistantMessage";

describe("AssistantMessage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // `clearAllMocks` drops the module-level implementation too.
    vi.mocked(getMessageTitleFromMd).mockReturnValue("Title");
    mockPlatformFile = null;
    mockIsStreamRunning = false;
    mockMessages = [];
    mockMessageStatus = { type: "complete" };
    mockMessageParentId = "0";
    mockMessageContent = [{ type: "text", text: "Hello" }];
    mockAssistantActions = undefined;
    mockFormatChatError = undefined;
    mockThreadId = "thread-1";
    mockProviderType = "openai";
    mockIsLast = true;
    mockComposerNotice = undefined;
    mockIsCopied = false;
    mockCopyToClipboard = undefined;
    mockMessageMetadata = undefined;
    mockAssistantLogo = undefined;
    mockReasoningStatus = undefined;
  });

  it("renders without crash", () => {
    render(<AssistantMessage />);
    expect(screen.getByTestId("message-root")).toBeInTheDocument();
  });

  it("renders with data-role assistant", () => {
    render(<AssistantMessage />);
    const motionDiv = screen.getByTestId("assistant-message");
    expect(motionDiv.getAttribute("data-role")).toBe("assistant");
  });

  it("renders message content area", () => {
    render(<AssistantMessage />);
    expect(screen.getByTestId("message-content")).toBeInTheDocument();
  });

  it("does not render error banner for complete messages", () => {
    render(<AssistantMessage />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders nothing for a cancelled (stop) turn with no content", () => {
    mockMessageStatus = { type: "incomplete", reason: "stop" };
    mockMessageContent = [];
    render(<AssistantMessage />);
    expect(screen.queryByTestId("message-root")).not.toBeInTheDocument();
    expect(screen.queryByTestId("action-bar")).not.toBeInTheDocument();
  });

  it("still renders a cancelled turn that has partial content", () => {
    mockMessageStatus = { type: "incomplete", reason: "stop" };
    mockMessageContent = [{ type: "text", text: "partial" }];
    render(<AssistantMessage />);
    expect(screen.getByTestId("message-root")).toBeInTheDocument();
  });

  it("still renders an error turn even with no content (for its banner)", () => {
    mockMessageStatus = {
      type: "incomplete",
      reason: "error",
      error: { code: "auth", message: "401" },
    };
    mockMessageContent = [];
    render(<AssistantMessage />);
    expect(screen.getByTestId("message-root")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("notes the interruption in the past tense, without the code", () => {
    mockMessageStatus = {
      type: "incomplete",
      reason: "error",
      error: { code: "network", message: "fetch failed" },
    };
    render(<AssistantMessage />);
    const alert = screen.getByRole("alert");
    expect(screen.getByTestId("chat-error-title")).toHaveTextContent(
      "ChatInterrupted.network"
    );
    // The code no longer shows as a second line.
    expect(alert.textContent).not.toContain("fetch failed");
    expect(alert.textContent).not.toContain("[object Object]");
  });

  it("shares one note between the connection-like codes", () => {
    for (const code of ["timeout", "server"]) {
      mockMessageStatus = {
        type: "incomplete",
        reason: "error",
        error: { code, message: "x" },
      };
      const { unmount } = render(<AssistantMessage />);
      expect(screen.getByTestId("chat-error-title")).toHaveTextContent(
        "ChatInterrupted.network"
      );
      unmount();
    }
  });

  it("gives an unknown code the generic note and the provider's words as a tooltip", () => {
    mockMessageStatus = {
      type: "incomplete",
      reason: "error",
      error: { code: "weirdo", message: "Something went sideways" },
    };
    render(<AssistantMessage />);
    const title = screen.getByTestId("chat-error-title");
    expect(title).toHaveTextContent("ChatInterrupted.unknown");
    expect(title).toHaveAttribute("title", "Something went sideways");
  });

  it("survives legacy plain-object errors without rendering [object Object]", () => {
    mockMessageStatus = {
      type: "incomplete",
      reason: "error",
      error: { message: "legacy message, no code" },
    };
    render(<AssistantMessage />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("ChatInterrupted.unknown");
    expect(alert.textContent).not.toContain("[object Object]");
  });

  it("keeps the raw provider text out of the insufficient_funds note", () => {
    mockMessageStatus = {
      type: "incomplete",
      reason: "error",
      error: {
        code: "insufficient_funds",
        message: "402 — insufficient funds to complete this request",
      },
    };
    render(<AssistantMessage />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("ChatInterrupted.insufficient_funds");
    expect(alert.textContent).not.toContain("402 — insufficient funds");
  });

  describe("Retry link", () => {
    const errStatus = {
      type: "incomplete",
      reason: "error",
      error: { code: "network", message: "fetch failed" },
    };

    it("sits in the note of the last answer", () => {
      mockMessageStatus = errStatus;
      render(<AssistantMessage />);
      const retry = screen.getByRole("button", { name: "Retry" });
      expect(screen.getByRole("alert")).toContainElement(retry);
    });

    it("wires Retry through the Reload primitive, not a local handler", () => {
      // The primitive owns the regenerate wiring (it injects onClick and
      // disables itself while the thread runs), so the contract worth
      // asserting is that our button is its child.
      mockMessageStatus = errStatus;
      render(<AssistantMessage />);
      const retry = screen.getByRole("button", { name: "Retry" });
      expect(screen.getByTestId("action-reload")).toContainElement(retry);
    });

    it("reaches the reload handler when clicked", () => {
      mockMessageStatus = errStatus;
      render(<AssistantMessage />);
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(mockReload).toHaveBeenCalledTimes(1);
    });

    it("is gone from an older answer: a later message moved on", () => {
      mockMessageStatus = errStatus;
      mockIsLast = false;
      render(<AssistantMessage />);
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    });

    it("is held back while the composer notice blocks sending", () => {
      mockMessageStatus = errStatus;
      mockComposerNotice = { title: "AI paused", blocksSending: true };
      const { unmount } = render(<AssistantMessage />);
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      unmount();
      // The state ends (a top-up): the note stays and Retry comes back.
      mockComposerNotice = null;
      render(<AssistantMessage />);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("stays under a notice that does not block sending", () => {
      mockMessageStatus = errStatus;
      mockComposerNotice = { title: "Provider out of credits" };
      render(<AssistantMessage />);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("is not offered for errors a repeat cannot fix", () => {
      for (const code of [
        "auth",
        "model_not_found",
        "bad_request",
        "context_length_exceeded",
      ]) {
        mockMessageStatus = {
          type: "incomplete",
          reason: "error",
          error: { code, message: "x" },
        };
        const { unmount } = render(<AssistantMessage />);
        expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
        unmount();
      }
    });

    it("is not rendered for a healthy message", () => {
      render(<AssistantMessage />);
      expect(
        screen.queryByRole("button", { name: "Retry" })
      ).not.toBeInTheDocument();
    });

    it("is removed when the host returns action: null", () => {
      mockMessageStatus = errStatus;
      mockFormatChatError = () => ({ action: null });
      render(<AssistantMessage />);
      expect(
        screen.queryByRole("button", { name: "Retry" })
      ).not.toBeInTheDocument();
    });

    it("is kept when the host overrides only the text", () => {
      mockMessageStatus = errStatus;
      mockFormatChatError = () => ({ title: "Custom" });
      render(<AssistantMessage />);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("is kept when the host declines to override", () => {
      mockMessageStatus = errStatus;
      mockFormatChatError = () => null;
      render(<AssistantMessage />);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("is kept when the host hook throws", () => {
      mockMessageStatus = errStatus;
      mockFormatChatError = () => {
        throw new Error("host blew up");
      };
      render(<AssistantMessage />);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });
  });

  describe("formatChatError override", () => {
    const fundsStatus = {
      type: "incomplete",
      reason: "error",
      error: { code: "insufficient_funds", message: "402 — no funds" },
    };

    it("replaces the box's text, with the host's description under it", () => {
      mockMessageStatus = fundsStatus;
      mockFormatChatError = () => ({
        title: "Response interrupted: the wallet ran out of funds",
        description: "Top up to keep chatting",
      });
      render(<AssistantMessage />);
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain(
        "Response interrupted: the wallet ran out of funds"
      );
      expect(screen.getByTestId("chat-error-description").textContent).toBe(
        "Top up to keep chatting"
      );
      expect(alert.textContent).not.toContain(
        "ChatInterrupted.insufficient_funds"
      );
    });

    it("draws the red box by default", () => {
      mockMessageStatus = fundsStatus;
      render(<AssistantMessage />);
      expect(screen.getByRole("alert")).not.toHaveAttribute("data-appearance");
    });

    it("draws a muted note with Retry as a link when the host asks for it", () => {
      mockMessageStatus = fundsStatus;
      mockFormatChatError = () => ({
        title: "Response interrupted: the wallet ran out of funds",
        appearance: "note",
      });
      render(<AssistantMessage />);
      const alert = screen.getByRole("alert");
      expect(alert).toHaveAttribute("data-appearance", "note");
      expect(screen.getByTestId("chat-error-title").textContent).toBe(
        "Response interrupted: the wallet ran out of funds"
      );
      expect(screen.getByTestId("chat-error-retry-button").tagName).toBe(
        "BUTTON"
      );
    });

    it("keeps Retry off the note while the composer notice blocks sending", () => {
      mockMessageStatus = fundsStatus;
      mockComposerNotice = { title: "AI paused", blocksSending: true };
      mockFormatChatError = () => ({ appearance: "note" });
      render(<AssistantMessage />);
      expect(screen.getByRole("alert")).toHaveAttribute(
        "data-appearance",
        "note"
      );
      expect(screen.queryByTestId("chat-error-retry-button")).toBeNull();
    });

    it("keeps the default text when only the action is overridden", () => {
      mockMessageStatus = fundsStatus;
      mockFormatChatError = () => ({ action: { text: "Try again" } });
      render(<AssistantMessage />);
      expect(screen.getByRole("alert").textContent).toBe(
        "ChatInterrupted.insufficient_fundsTry again"
      );
    });

    it("relabels Retry while keeping its regenerate wiring", () => {
      mockMessageStatus = fundsStatus;
      mockFormatChatError = () => ({ action: { text: "Try again" } });
      render(<AssistantMessage />);
      const btn = screen.getByRole("button", { name: "Try again" });
      expect(screen.getByTestId("action-reload")).toContainElement(btn);
      fireEvent.click(btn);
      expect(mockReload).toHaveBeenCalledTimes(1);
    });

    it("takes over the click and bypasses regenerate when onClick is given", () => {
      mockMessageStatus = fundsStatus;
      const onClick = vi.fn();
      mockFormatChatError = () => ({ action: { text: "Top up", onClick } });
      render(<AssistantMessage />);
      // A host action must not sit inside the Reload primitive, or the click
      // would trigger a regenerate as well.
      expect(screen.queryByTestId("action-reload")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Top up" }));
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(mockReload).not.toHaveBeenCalled();
    });

    it("uses the localized Retry label when the host gives onClick only", () => {
      mockMessageStatus = fundsStatus;
      mockFormatChatError = () => ({ action: { onClick: vi.fn() } });
      render(<AssistantMessage />);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("survives a throwing host onClick", () => {
      mockMessageStatus = fundsStatus;
      mockFormatChatError = () => ({
        action: {
          text: "Boom",
          onClick: () => {
            throw new Error("host blew up");
          },
        },
      });
      render(<AssistantMessage />);
      expect(() =>
        fireEvent.click(screen.getByRole("button", { name: "Boom" }))
      ).not.toThrow();
    });

    it("passes the normalized payload, the provider type and the defaults", () => {
      mockMessageStatus = fundsStatus;
      mockProviderType = "onlyoffice";
      const spy = vi.fn().mockReturnValue(null);
      mockFormatChatError = spy;
      render(<AssistantMessage />);
      expect(spy).toHaveBeenCalledWith(
        { code: "insufficient_funds", message: "402 — no funds" },
        {
          threadId: "thread-1",
          providerType: "onlyoffice",
          defaultTitle: "ChatInterrupted.insufficient_funds",
          defaultDescription: "insufficient_funds",
        }
      );
    });

    it("normalizes a legacy string payload before handing it over", () => {
      mockMessageStatus = {
        type: "incomplete",
        reason: "error",
        error: "raw provider text",
      };
      const spy = vi.fn().mockReturnValue(null);
      mockFormatChatError = spy;
      render(<AssistantMessage />);
      expect(spy).toHaveBeenCalledWith(
        { code: "unknown", message: "raw provider text" },
        expect.objectContaining({ defaultTitle: "ChatInterrupted.unknown" })
      );
    });

    it("omits threadId when there is no persisted thread yet", () => {
      mockMessageStatus = fundsStatus;
      mockThreadId = "";
      const spy = vi.fn().mockReturnValue(null);
      mockFormatChatError = spy;
      render(<AssistantMessage />);
      expect(spy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ threadId: undefined })
      );
    });

    it("falls back to the defaults on null, undefined, and a throw", () => {
      for (const hook of [
        () => null,
        () => undefined,
        () => {
          throw new Error("host blew up");
        },
      ]) {
        mockMessageStatus = fundsStatus;
        mockFormatChatError = hook;
        const { unmount } = render(<AssistantMessage />);
        expect(screen.getByRole("alert").textContent).toContain(
          "ChatInterrupted.insufficient_funds"
        );
        unmount();
      }
    });
  });

  it("renders action bar when status is complete", () => {
    render(<AssistantMessage />);
    expect(screen.getByTestId("action-bar")).toBeInTheDocument();
  });

  it("hides action bar when stream is running", () => {
    mockIsStreamRunning = true;
    render(<AssistantMessage />);
    const actionBar = screen.getByTestId("action-bar");
    expect(actionBar.getAttribute("data-hidden")).toBe("true");
  });

  it("does not hide action bar when stream is not running", () => {
    mockIsStreamRunning = false;
    render(<AssistantMessage />);
    const actionBar = screen.getByTestId("action-bar");
    expect(actionBar.getAttribute("data-hidden")).toBe("false");
  });

  it("hides action bar while a tool call awaits approval", () => {
    // The stream ends when the round pauses on the approval dialog, but the
    // reply resumes after allow / deny — it isn't finished yet.
    mockIsStreamRunning = false;
    mockMessageContent = [
      { type: "text", text: "Let me check" },
      { type: "tool-call", toolCallId: "c1", toolName: "t", args: {} },
    ];
    render(<AssistantMessage />);
    const actionBar = screen.getByTestId("action-bar");
    expect(actionBar.getAttribute("data-hidden")).toBe("true");
  });

  it("shows action bar once every tool call has a result", () => {
    mockIsStreamRunning = false;
    mockMessageContent = [
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "t",
        args: {},
        result: "User deny tool call",
      },
      { type: "text", text: "Ok" },
    ];
    render(<AssistantMessage />);
    const actionBar = screen.getByTestId("action-bar");
    expect(actionBar.getAttribute("data-hidden")).toBe("false");
  });

  it("does not render action bar when status is incomplete with error", () => {
    mockMessageStatus = { type: "incomplete", error: "some error" };
    render(<AssistantMessage />);
    // The action bar early-returns when incomplete+error
    expect(screen.queryByTestId("action-bar")).not.toBeInTheDocument();
  });

  it("renders copy button with tooltip", () => {
    render(<AssistantMessage />);
    const tooltips = screen.getAllByTestId("tooltip-btn");
    const copyTooltip = tooltips.find(
      (el) => el.getAttribute("data-tooltip") === "CopyToClipboard"
    );
    expect(copyTooltip).toBeInTheDocument();
  });

  it("renders save button with tooltip when saveAsFile is available", () => {
    mockPlatformFile = { saveAsFile: mockSaveAsFile };
    render(<AssistantMessage />);
    const tooltips = screen.getAllByTestId("tooltip-btn");
    const saveTooltip = tooltips.find(
      (el) => el.getAttribute("data-tooltip") === "SaveAsDocx"
    );
    expect(saveTooltip).toBeInTheDocument();
  });

  it("hides save button when saveAsFile is not available", () => {
    mockPlatformFile = null;
    render(<AssistantMessage />);
    expect(
      screen.queryByTestId("icon-btn-btn-download")
    ).not.toBeInTheDocument();
  });

  it("renders the copy icon with its tooltip before copying", () => {
    render(<AssistantMessage />);
    expect(screen.getByTestId("icon-btn-btn-copy")).toBeInTheDocument();
    expect(screen.queryByTestId("icon-btn-checked")).not.toBeInTheDocument();
    const tooltips = screen.getAllByTestId("tooltip-btn");
    expect(
      tooltips.some(
        (el) => el.getAttribute("data-tooltip") === "CopyToClipboard"
      )
    ).toBe(true);
  });

  it("swaps to the checked icon and a Copied tooltip once copied", () => {
    mockIsCopied = true;
    render(<AssistantMessage />);
    expect(screen.getByTestId("icon-btn-checked")).toBeInTheDocument();
    expect(screen.queryByTestId("icon-btn-btn-copy")).not.toBeInTheDocument();
    const tooltips = screen.getAllByTestId("tooltip-btn");
    expect(
      tooltips.some((el) => el.getAttribute("data-tooltip") === "Copied")
    ).toBe(true);
  });

  it("reports the copy through the tooltip, not a disabled button", async () => {
    mockCopyToClipboard = vi.fn().mockResolvedValue(undefined);
    render(<AssistantMessage />);

    const copyButton = screen.getByTestId("icon-btn-btn-copy");
    const tooltipOf = (el: HTMLElement) =>
      el.closest("[data-testid='tooltip-btn']")?.getAttribute("data-tooltip");
    expect(tooltipOf(copyButton)).toBe("CopyToClipboard");

    fireEvent.click(copyButton);
    await screen.findByTestId("icon-btn-checked");

    const checked = screen.getByTestId("icon-btn-checked");
    expect(tooltipOf(checked)).toBe("Copied");
    // The whole point: a successful copy must not leave a not-allowed cursor.
    expect(checked).not.toBeDisabled();
  });

  it("renders save icon button when saveAsFile is available", () => {
    mockPlatformFile = { saveAsFile: mockSaveAsFile };
    render(<AssistantMessage />);
    expect(screen.getByTestId("icon-btn-btn-download")).toBeInTheDocument();
  });

  it("renders the Regenerate (Reload) button", () => {
    render(<AssistantMessage />);
    expect(screen.getByTestId("action-reload")).toBeInTheDocument();
    const tooltips = screen.getAllByTestId("tooltip-btn");
    const regenTooltip = tooltips.find(
      (el) => el.getAttribute("data-tooltip") === "Regenerate"
    );
    expect(regenTooltip).toBeInTheDocument();
    expect(screen.getByTestId("icon-btn-btn-reset")).toBeInTheDocument();
  });

  describe("onDownload", () => {
    it("does not render the save button when platform.file is null", () => {
      mockPlatformFile = null;
      render(<AssistantMessage />);
      expect(
        screen.queryByTestId("icon-btn-btn-download")
      ).not.toBeInTheDocument();
      expect(mockSaveAsFile).not.toHaveBeenCalled();
    });

    it("calls saveAsFile when platform.file exists", async () => {
      mockPlatformFile = { saveAsFile: mockSaveAsFile };
      mockMessages = [{ content: [{ type: "text", text: "User question" }] }];
      mockMessageParentId = "0";
      render(<AssistantMessage />);
      const saveBtn = screen.getByTestId("icon-btn-btn-download");
      fireEvent.click(saveBtn);
      // Wait for async
      await vi.waitFor(() => {
        expect(mockSaveAsFile).toHaveBeenCalledWith(
          "# Title\nContent",
          "Title.docx"
        );
      });
    });

    // An attachment-only send has an empty text part, so the Markdown yields
    // no title and the host would otherwise be handed a bare ".docx".
    describe("when the prompt carried no text", () => {
      const clickSave = () => {
        mockPlatformFile = { saveAsFile: mockSaveAsFile };
        mockMessageParentId = "parent-1";
        vi.mocked(getMessageTitleFromMd).mockReturnValue("");
        render(<AssistantMessage />);
        fireEvent.click(screen.getByTestId("icon-btn-btn-download"));
      };

      it("falls back to the attached document name (ref form)", async () => {
        mockMessages = [
          {
            id: "parent-1",
            content: [
              { type: "text", text: "" },
              {
                type: "file",
                mimeType: JSON.stringify({
                  ref: "r1",
                  title: "Document 1.docx",
                  kind: "file",
                }),
                data: "",
              },
            ],
          },
        ];
        clickSave();
        await vi.waitFor(() => {
          expect(mockSaveAsFile).toHaveBeenCalledWith(
            "# Title\nContent",
            "Document 1.docx"
          );
        });
      });

      it("falls back to the leaf of a legacy inline path", async () => {
        mockMessages = [
          {
            id: "parent-1",
            content: [
              { type: "text", text: "" },
              {
                type: "file",
                mimeType: JSON.stringify({
                  path: "C:\\docs\\Report.docx",
                  type: 65,
                }),
                data: "body",
              },
            ],
          },
        ];
        clickSave();
        await vi.waitFor(() => {
          expect(mockSaveAsFile).toHaveBeenCalledWith(
            "# Title\nContent",
            "Report.docx"
          );
        });
      });

      it("falls back to the generic export name with no attachment", async () => {
        mockMessages = [
          { id: "parent-1", content: [{ type: "text", text: "" }] },
        ];
        clickSave();
        await vi.waitFor(() => {
          expect(mockSaveAsFile).toHaveBeenCalledWith(
            "# Title\nContent",
            "ChatExport.docx"
          );
        });
      });
    });
  });

  describe("ThinkingMarkdownText", () => {
    it("renders text type content via the block-memoized MarkdownText", () => {
      mockMessageContent = [{ type: "text", text: "Regular text" }];
      render(<AssistantMessage />);
      const mdText = screen.getAllByTestId("markdown-text");
      expect(mdText.length).toBeGreaterThanOrEqual(1);
      expect(mdText[0].textContent).toBe("Regular text");
    });

    it("renders reasoning type content with collapsed thinking block", () => {
      mockMessageContent = [
        { type: "reasoning", text: "Thinking about stuff..." },
      ];
      render(<AssistantMessage />);
      expect(screen.getByText("Thinking")).toBeInTheDocument();
      expect(screen.getAllByTestId("icon").length).toBeGreaterThan(0);
      // Collapsed by default, no markdown content for reasoning
      expect(
        screen.queryByText("Thinking about stuff...")
      ).not.toBeInTheDocument();
    });

    it("expands reasoning block on click", () => {
      mockMessageContent = [
        { type: "reasoning", text: "Thinking about stuff..." },
      ];
      render(<AssistantMessage />);
      const thinkingLabel = screen.getByText("Thinking");
      const clickTarget = thinkingLabel.closest("[class*='cursor-pointer']")!;
      fireEvent.click(clickTarget);
      // After expanding, markdown content should show
      const mdContents = screen.getAllByTestId("markdown-content");
      const reasoningMd = mdContents.find(
        (el) => el.textContent === "Thinking about stuff..."
      );
      expect(reasoningMd).toBeInTheDocument();
    });

    it("collapses reasoning block on second click", () => {
      mockMessageContent = [
        { type: "reasoning", text: "Thinking about stuff..." },
      ];
      render(<AssistantMessage />);
      const thinkingLabel = screen.getByText("Thinking");
      const clickTarget = thinkingLabel.closest("[class*='cursor-pointer']")!;
      fireEvent.click(clickTarget);
      fireEvent.click(clickTarget);
      expect(
        screen.queryByText("Thinking about stuff...")
      ).not.toBeInTheDocument();
    });

    it("trails the label with running dots while the block streams", () => {
      mockMessageParentId = undefined as unknown as string;
      mockIsStreamRunning = true;
      mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
      render(<AssistantMessage />);
      expect(screen.getByTestId("loading-dots")).toBeInTheDocument();
      // The header carries no status glyph of its own — no spinner, no tick.
      expect(screen.queryByTestId("loader")).not.toBeInTheDocument();
      const icons = screen.getAllByTestId("icon");
      expect(
        icons.find((el) => el.getAttribute("data-name") === "tool.called")
      ).toBeUndefined();
    });

    it("drops the dots once the block is finalized", () => {
      mockMessageParentId = "0";
      mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
      render(<AssistantMessage />);
      expect(screen.queryByTestId("loading-dots")).not.toBeInTheDocument();
      const icons = screen.getAllByTestId("icon");
      expect(
        icons.find((el) => el.getAttribute("data-name") === "tool.called")
      ).toBeUndefined();
    });

    it("treats an unsigned block as resolved once the reply stops streaming", () => {
      // Stop mid-thought, or a provider that never stamps a signature.
      mockMessageParentId = undefined as unknown as string;
      mockIsStreamRunning = false;
      mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
      render(<AssistantMessage />);
      expect(screen.queryByTestId("loading-dots")).not.toBeInTheDocument();
      expect(screen.getByText("Thinking")).toBeInTheDocument();
    });

    it("types the dots out one by one", () => {
      vi.useFakeTimers();
      try {
        mockMessageParentId = undefined as unknown as string;
        mockIsStreamRunning = true;
        mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
        render(<AssistantMessage />);
        const visibleDots = () =>
          Array.from(screen.getByTestId("loading-dots").children).filter(
            (el) => !el.classList.contains("invisible")
          ).length;
        expect(visibleDots()).toBe(1);
        act(() => void vi.advanceTimersByTime(400));
        expect(visibleDots()).toBe(2);
        act(() => void vi.advanceTimersByTime(400));
        expect(visibleDots()).toBe(3);
        act(() => void vi.advanceTimersByTime(400));
        expect(visibleDots()).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows the elapsed time while thinking and the total once done", () => {
      vi.useFakeTimers();
      try {
        mockMessageParentId = undefined as unknown as string;
        mockIsStreamRunning = true;
        mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
        const { rerender } = render(<AssistantMessage />);
        // Nothing to show in the first second.
        expect(
          screen.queryByTestId("assistant-reasoning-elapsed")
        ).not.toBeInTheDocument();

        act(() => void vi.advanceTimersByTime(12_000));
        expect(
          screen.getByTestId("assistant-reasoning-elapsed").textContent
        ).toMatch(/^12\s?s$/);

        act(() => void vi.advanceTimersByTime(60_000));
        expect(
          screen.getByTestId("assistant-reasoning-elapsed").textContent
        ).toMatch(/^1\s?m(in)?\s12\s?s$/);

        mockMessageParentId = "sig";
        // The store mocks are not reactive and the component is memoized:
        // a changed throwaway prop is what makes it read them again.
        rerender(<AssistantMessage {...({ rev: 1 } as object)} />);
        expect(screen.queryByTestId("loading-dots")).not.toBeInTheDocument();
        expect(
          screen.getByTestId("assistant-reasoning-label").textContent
        ).toMatch(/^Thought for 1\s?m(in)?\s12\s?s$/);
      } finally {
        vi.useRealTimers();
      }
    });

    it("stops the clock once a part follows the unsigned block", () => {
      // Gemini / Mistral never sign a reasoning part: the answer text
      // streaming after it is what ends the thinking.
      vi.useFakeTimers();
      try {
        mockMessageParentId = undefined as unknown as string;
        mockIsStreamRunning = true;
        mockReasoningStatus = { type: "running" };
        mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
        const { rerender } = render(<AssistantMessage />);
        act(() => void vi.advanceTimersByTime(3_000));

        mockReasoningStatus = { type: "complete" };
        rerender(<AssistantMessage {...({ rev: 1 } as object)} />);
        act(() => void vi.advanceTimersByTime(40_000));
        expect(screen.queryByTestId("loading-dots")).not.toBeInTheDocument();
        expect(
          screen.getByTestId("assistant-reasoning-label").textContent
        ).toMatch(/^Thought for 3\s?s$/);
      } finally {
        vi.useRealTimers();
      }
    });

    it("settles the total anew when the block runs again after a pause", () => {
      vi.useFakeTimers();
      // The reasoning part is memoized and the store mock is not reactive:
      // a fresh `status` object is what makes it read the store again.
      const rerenderWith = (
        rerender: (ui: React.ReactElement) => void,
        rev: number
      ) => {
        mockReasoningStatus = { type: "running" };
        rerender(<AssistantMessage {...({ rev } as object)} />);
      };
      try {
        mockMessageParentId = undefined as unknown as string;
        mockIsStreamRunning = true;
        mockReasoningStatus = { type: "running" };
        mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
        const { rerender } = render(<AssistantMessage />);
        act(() => void vi.advanceTimersByTime(5_000));

        // A pause, such as a round waiting on the approval dialog.
        mockIsStreamRunning = false;
        rerenderWith(rerender, 1);
        expect(
          screen.getByTestId("assistant-reasoning-label").textContent
        ).toMatch(/^Thought for 5\s?s$/);

        act(() => void vi.advanceTimersByTime(10_000));
        mockIsStreamRunning = true;
        rerenderWith(rerender, 2);
        act(() => void vi.advanceTimersByTime(2_000));
        mockIsStreamRunning = false;
        rerenderWith(rerender, 3);
        expect(
          screen.getByTestId("assistant-reasoning-label").textContent
        ).toMatch(/^Thought for 17\s?s$/);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the plain label for a block loaded already resolved", () => {
      mockMessageParentId = "sig";
      mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
      render(<AssistantMessage />);
      expect(
        screen.getByTestId("assistant-reasoning-label").textContent
      ).toBe("Thinking");
    });

    it("can be expanded while it is still streaming", () => {
      mockMessageParentId = undefined as unknown as string;
      mockIsStreamRunning = true;
      mockMessageContent = [
        { type: "reasoning", text: "Thinking about stuff..." },
      ];
      render(<AssistantMessage />);
      const clickTarget = screen
        .getByText("Thinking")
        .closest("[class*='cursor-pointer']")!;
      fireEvent.click(clickTarget);
      const mdContents = screen.getAllByTestId("markdown-content");
      expect(
        mdContents.find((el) => el.textContent === "Thinking about stuff...")
      ).toBeInTheDocument();
    });

    it("shows arrow icon for collapsing", () => {
      mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
      render(<AssistantMessage />);
      const icons = screen.getAllByTestId("icon");
      const arrowIcon = icons.find(
        (el) => el.getAttribute("data-name") === "arrow.right"
      );
      expect(arrowIcon).toBeInTheDocument();
    });

    it("swaps the chevron when expanded", () => {
      mockMessageContent = [{ type: "reasoning", text: "Thinking..." }];
      render(<AssistantMessage />);
      const thinkingLabel = screen.getByText("Thinking");
      const clickTarget = thinkingLabel.closest("[class*='cursor-pointer']")!;
      fireEvent.click(clickTarget);
      const icons = screen.getAllByTestId("icon");
      expect(
        icons.find((el) => el.getAttribute("data-name") === "arrow.bottom")
      ).toBeInTheDocument();
      expect(
        icons.find((el) => el.getAttribute("data-name") === "arrow.right")
      ).toBeUndefined();
    });
  });

  describe("custom assistantActions", () => {
    it("renders nothing extra when assistantActions is undefined", () => {
      mockAssistantActions = undefined;
      render(<AssistantMessage />);
      // Only built-in icons: btn-copy, checked, btn-download
      expect(screen.queryByTestId("icon-btn-my-icon")).not.toBeInTheDocument();
    });

    it("renders a custom action button after Save", () => {
      mockAssistantActions = [
        {
          id: "translate",
          tooltip: "Translate it",
          icon: "my-icon",
          onClick: vi.fn(),
        },
      ];
      render(<AssistantMessage />);
      expect(screen.getByTestId("icon-btn-my-icon")).toBeInTheDocument();
      const tooltips = screen.getAllByTestId("tooltip-btn");
      const customTooltip = tooltips.find(
        (el) => el.getAttribute("data-tooltip") === "Translate it"
      );
      expect(customTooltip).toBeInTheDocument();
    });

    it("calls onClick with text + markdown + raw message", () => {
      const onClick = vi.fn();
      mockMessageContent = [
        { type: "text", text: "Line one" },
        { type: "text", text: "Line two" },
      ];
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick },
      ];
      render(<AssistantMessage />);
      fireEvent.click(screen.getByTestId("icon-btn-my-icon"));
      expect(onClick).toHaveBeenCalledTimes(1);
      const arg = onClick.mock.calls[0][0];
      expect(arg.text).toBe("Line one\n\nLine two");
      expect(arg.markdown).toBe("# Title\nContent");
      expect(arg.message.content).toBe(mockMessageContent);
    });

    it("respects isVisible() — hides when it returns false", () => {
      mockAssistantActions = [
        {
          id: "a",
          tooltip: "T",
          icon: "my-icon",
          onClick: vi.fn(),
          isVisible: () => false,
        },
      ];
      render(<AssistantMessage />);
      expect(screen.queryByTestId("icon-btn-my-icon")).not.toBeInTheDocument();
    });

    it("renders multiple actions in given order", () => {
      mockAssistantActions = [
        { id: "a", tooltip: "A", icon: "icon-a", onClick: vi.fn() },
        { id: "b", tooltip: "B", icon: "icon-b", onClick: vi.fn() },
      ];
      render(<AssistantMessage />);
      expect(screen.getByTestId("icon-btn-icon-a")).toBeInTheDocument();
      expect(screen.getByTestId("icon-btn-icon-b")).toBeInTheDocument();
    });

    it("hides custom actions during streaming (via action-bar hidden)", () => {
      mockIsStreamRunning = true;
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick: vi.fn() },
      ];
      render(<AssistantMessage />);
      const actionBar = screen.getByTestId("action-bar");
      expect(actionBar.getAttribute("data-hidden")).toBe("true");
    });

    it("does not render action bar (incl. custom actions) on incomplete+error", () => {
      mockMessageStatus = { type: "incomplete", error: "boom" };
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick: vi.fn() },
      ];
      render(<AssistantMessage />);
      expect(screen.queryByTestId("action-bar")).not.toBeInTheDocument();
      expect(screen.queryByTestId("icon-btn-my-icon")).not.toBeInTheDocument();
    });

    it("swallows synchronous errors thrown by onClick", () => {
      const onClick = vi.fn(() => {
        throw new Error("boom");
      });
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick },
      ];
      render(<AssistantMessage />);
      expect(() =>
        fireEvent.click(screen.getByTestId("icon-btn-my-icon"))
      ).not.toThrow();
      expect(onClick).toHaveBeenCalled();
    });

    it("does not throw when onClick returns a rejected promise", async () => {
      const onClick = vi.fn(() => Promise.reject(new Error("async boom")));
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick },
      ];
      render(<AssistantMessage />);
      expect(() =>
        fireEvent.click(screen.getByTestId("icon-btn-my-icon"))
      ).not.toThrow();
      // Let the rejection propagate through the .catch handler
      await Promise.resolve();
      await Promise.resolve();
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("supports a React node as icon (renders custom button)", () => {
      const onClick = vi.fn();
      mockAssistantActions = [
        {
          id: "a",
          tooltip: "Custom node",
          icon: <span data-testid="custom-icon-node">★</span>,
          onClick,
        },
      ];
      render(<AssistantMessage />);
      const node = screen.getByTestId("custom-icon-node");
      expect(node).toBeInTheDocument();
      // The wrapping <button> uses tooltip as aria-label
      const btn = node.closest("button")!;
      expect(btn.getAttribute("aria-label")).toBe("Custom node");
      fireEvent.click(btn);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("renders nothing when icon is neither string nor a React element", () => {
      mockAssistantActions = [
        { id: "bad", tooltip: "T", icon: 42, onClick: vi.fn() },
      ];
      render(<AssistantMessage />);
      // Tooltip wrapper still renders, but no icon-button / no clickable child
      const tooltips = screen.getAllByTestId("tooltip-btn");
      const badTooltip = tooltips.find(
        (el) => el.getAttribute("data-tooltip") === "T"
      );
      expect(badTooltip).toBeInTheDocument();
      expect(badTooltip!.querySelector("button")).toBeNull();
    });

    it("passes the same content array reference as message.content", () => {
      const onClick = vi.fn();
      mockMessageContent = [{ type: "text", text: "ref-test" }];
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick },
      ];
      render(<AssistantMessage />);
      fireEvent.click(screen.getByTestId("icon-btn-my-icon"));
      const arg = onClick.mock.calls[0][0];
      // identity check — consumer can mutate / inspect parts directly
      expect(arg.message.content).toBe(mockMessageContent);
    });

    it("passes empty text when content is empty array", () => {
      const onClick = vi.fn();
      mockMessageContent = [];
      mockAssistantActions = [
        { id: "a", tooltip: "T", icon: "my-icon", onClick },
      ];
      render(<AssistantMessage />);
      fireEvent.click(screen.getByTestId("icon-btn-my-icon"));
      expect(onClick.mock.calls[0][0].text).toBe("");
    });

    it("re-evaluates isVisible with current message text", () => {
      const isVisible = vi.fn(({ text }: { text: string }) =>
        text.includes("show")
      );
      mockMessageContent = [{ type: "text", text: "please show me" }];
      mockAssistantActions = [
        {
          id: "a",
          tooltip: "T",
          icon: "my-icon",
          onClick: vi.fn(),
          isVisible,
        },
      ];
      render(<AssistantMessage />);
      expect(screen.getByTestId("icon-btn-my-icon")).toBeInTheDocument();
      expect(isVisible).toHaveBeenCalled();
      const callArg = isVisible.mock.calls[0][0];
      expect(callArg.text).toBe("please show me");
    });
  });

  describe("reply versions", () => {
    const withVersions = (index: number, total: number) => ({
      custom: {
        replyVersions: {
          index,
          others: Array.from({ length: total - 1 }, (_, i) => ({
            content: [{ type: "text", text: `v${i}` }],
          })),
        },
      },
    });

    it("shows no picker for a reply with a single version", () => {
      render(<AssistantMessage />);
      expect(
        screen.queryByTestId("assistant-message-versions")
      ).not.toBeInTheDocument();
    });

    it("shows the position and steps to a neighbour version", () => {
      mockMessageMetadata = withVersions(1, 3);
      render(<AssistantMessage />);
      expect(
        screen.getByTestId("assistant-message-version-label").textContent
      ).toBe("2/3");
      const [prev, next] = screen.getAllByTestId("icon-btn-arrow.right");
      fireEvent.click(prev);
      fireEvent.click(next);
      expect(mockSelectReplyVersion).toHaveBeenNthCalledWith(1, "msg-1", 0);
      expect(mockSelectReplyVersion).toHaveBeenNthCalledWith(2, "msg-1", 2);
    });

    it("disables the arrow past either end", () => {
      mockMessageMetadata = withVersions(1, 2);
      render(<AssistantMessage />);
      const [prev, next] = screen.getAllByTestId("icon-btn-arrow.right");
      expect(prev).not.toBeDisabled();
      expect(next).toBeDisabled();
    });

    it("keeps the picker on an errored regeneration", () => {
      mockMessageMetadata = withVersions(1, 2);
      mockMessageStatus = {
        type: "incomplete",
        reason: "error",
        error: { code: "network", message: "x" },
      };
      render(<AssistantMessage />);
      expect(
        screen.getByTestId("assistant-message-versions")
      ).toBeInTheDocument();
      expect(screen.queryByTestId("action-reload")).toBeInTheDocument();
    });

    it("shows no picker on a reply later turns follow", () => {
      mockMessageMetadata = withVersions(1, 2);
      mockIsLast = false;
      render(<AssistantMessage />);
      expect(
        screen.queryByTestId("assistant-message-versions")
      ).not.toBeInTheDocument();
    });
  });

  describe("logo beside the reply", () => {
    it("draws no logo without the option, as for the default agent", () => {
      render(<AssistantMessage />);
      expect(
        screen.queryByTestId("assistant-message-logo")
      ).not.toBeInTheDocument();
    });

    it("starts the reply with the logo of an image URL", () => {
      mockAssistantLogo = "https://portal.example/logo.png";
      const { container } = render(<AssistantMessage />);
      const logo = screen.getByTestId("assistant-message-logo");
      expect(logo.getAttribute("aria-hidden")).toBe("true");
      expect(logo.className).toContain("col-start-1");
      expect(logo.querySelector("img")?.getAttribute("src")).toBe(
        "https://portal.example/logo.png"
      );
      // The logo comes first in the reply, before its content.
      const root = container.querySelector('[data-testid="assistant-message"]');
      expect(root?.firstElementChild).toBe(logo);
    });

    it("draws the host's own element as is", () => {
      mockAssistantLogo = <span data-testid="host-logo">LR</span>;
      render(<AssistantMessage />);
      const logo = screen.getByTestId("assistant-message-logo");
      expect(logo.querySelector('[data-testid="host-logo"]')).not.toBeNull();
      expect(logo.querySelector("img")).toBeNull();
    });

    it("keeps the logo on an errored reply with no content", () => {
      mockAssistantLogo = "logo.png";
      mockMessageContent = [];
      mockMessageStatus = {
        type: "incomplete",
        reason: "error",
        error: { code: "network", message: "down" },
      };
      render(<AssistantMessage />);
      expect(screen.getByTestId("assistant-message-logo")).toBeInTheDocument();
    });

    it("draws nothing at all for an empty running placeholder", () => {
      mockAssistantLogo = "logo.png";
      mockMessageContent = [];
      mockMessageStatus = { type: "running" };
      render(<AssistantMessage />);
      expect(
        screen.queryByTestId("assistant-message-logo")
      ).not.toBeInTheDocument();
    });
  });
});
