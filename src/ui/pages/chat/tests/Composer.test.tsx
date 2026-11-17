// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createPortal } from "react-dom";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

const mockUseStores = vi.fn();
const mockSend = vi.fn();
let mockDraft = "";
const mockComposerRuntime = {
  setText: vi.fn((text: string) => {
    mockDraft = text;
  }),
  send: mockSend,
  getState: () => ({ text: mockDraft }),
};

vi.mock("../../../store/context", () => ({
  useStores: () => mockUseStores(),
}));

const mockUseWidgetConfig = vi.fn();

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => mockUseWidgetConfig(),
}));

vi.mock("@assistant-ui/react", () => ({
  ComposerPrimitive: {
    Root: ({
      children,
      ...props
    }: {
      children: React.ReactNode;
      className?: string;
    }) => (
      <form data-testid="composer-root" {...props}>
        {children}
      </form>
    ),
    Input: (props: Record<string, unknown>) => (
      <textarea
        data-testid={props["data-testid"] as string}
        placeholder={props.placeholder as string}
        disabled={props.disabled as boolean}
        aria-label={props["aria-label"] as string}
        onKeyDown={
          props.onKeyDown as React.KeyboardEventHandler<HTMLTextAreaElement>
        }
      />
    ),
  },
  useComposerRuntime: () => mockComposerRuntime,
}));

vi.mock("../sub-components/ComposerActionRoom", () => ({
  ComposerActionRoom: () => <div data-testid="composer-room-chip" />,
}));
vi.mock("../sub-components/ComposerActionKnowledge", () => ({
  ComposerActionKnowledge: () => null,
}));
vi.mock("../sub-components/ComposerActionFolderContext", () => ({
  ComposerActionFolderContext: () => null,
}));
vi.mock("../sub-components/ComposerActionSettings", () => ({
  ComposerActionSettings: () => null,
}));
vi.mock("../sub-components/ComposerActionKnowledgeSettings", () => ({
  ComposerActionKnowledgeSettings: () => null,
}));
vi.mock("../sub-components/ComposerSkillsMenu", () => ({
  ComposerSkillsMenu: () => null,
}));

// The real actions open menus and dialogs through portals; React still
// bubbles their events through the composer.
vi.mock("../sub-components/ComposerAction", () => ({
  ComposerAction: () => (
    <div data-testid="composer-action">
      {createPortal(
        <div>
          <div role="menuitem" data-testid="portaled-menu-item">
            Delete
          </div>
          <form data-testid="portaled-form" />
        </div>,
        document.body
      )}
    </div>
  ),
}));

vi.mock("../../../components/file-item", () => ({
  FileItem: ({ file }: { file: { path?: string; name?: string } }) => (
    <div data-testid="file-item" data-path={file.path ?? file.name} />
  ),
}));

function setupStores(overrides?: {
  attachmentFiles?: { path: string; content: string; type: number }[];
  attachmentImages?: { name: string; base64: string }[];
  pendingAttachments?: unknown[];
  currentProfile?: { id: string; name: string } | null;
  hideProfilePicker?: boolean;
  entityId?: string;
  isStreamRunning?: boolean;
  hideComposerContext?: boolean;
  composerNotice?: { title: string; blocksSending?: boolean };
}) {
  const attachmentsState = {
    attachmentFiles: overrides?.attachmentFiles ?? [],
    attachmentImages: overrides?.attachmentImages ?? [],
    pendingAttachments: overrides?.pendingAttachments ?? [],
    cancelPendingAttachment: vi.fn(),
  };
  const messageState = {
    isStreamRunning: overrides?.isStreamRunning ?? false,
  };
  mockUseStores.mockReturnValue({
    useAttachmentsStore: (
      selector?: (s: typeof attachmentsState) => unknown
    ) =>
      typeof selector === "function"
        ? selector(attachmentsState)
        : attachmentsState,
    useProfilesStore: (selector?: unknown) => {
      if (typeof selector === "function") {
        return overrides?.currentProfile ?? null;
      }
      return {};
    },
    useMessageStore: (selector?: (s: typeof messageState) => unknown) =>
      typeof selector === "function" ? selector(messageState) : messageState,
    useThreadsStore: { subscribe: () => () => undefined },
    selectCurrentChatProfile: () => overrides?.currentProfile ?? null,
  });
  mockUseWidgetConfig.mockReturnValue({
    hideProfilePicker: overrides?.hideProfilePicker ?? false,
    entityId: overrides?.entityId,
    hideComposerContext: overrides?.hideComposerContext,
    composerNotice: overrides?.composerNotice,
  });
}

import { Composer } from "../sub-components/Composer";
import {
  ComposerBridgeProvider,
  type ComposerBridge,
} from "../../../providers/ImperativeProvider";

function renderWithBridge(draft: string) {
  mockDraft = draft;
  const bridgeRef: { current: ComposerBridge } = {
    current: { setText: null },
  };
  const view = render(
    <ComposerBridgeProvider bridgeRef={bridgeRef}>
      <Composer />
    </ComposerBridgeProvider>
  );
  return { bridgeRef, ...view };
}

describe("Composer bridge insertText", () => {
  it("fills an empty draft", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    const { bridgeRef } = renderWithBridge("  ");
    bridgeRef.current.insertText?.("quote");
    expect(mockDraft).toBe("quote");
  });

  it("appends on its own line, keeping what the user typed", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    const { bridgeRef } = renderWithBridge("Translate:");
    bridgeRef.current.insertText?.("quote");
    expect(mockDraft).toBe("Translate:\nquote");
  });

  it("does not add a second line break", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    const { bridgeRef } = renderWithBridge("Translate:\n");
    bridgeRef.current.insertText?.("quote");
    expect(mockDraft).toBe("Translate:\nquote");
  });

  it("focuses the input", async () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    const { bridgeRef } = renderWithBridge("");
    bridgeRef.current.insertText?.("quote");
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(screen.getByTestId("composer-input"));
  });

  it("is cleared when the composer unmounts", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    const { bridgeRef, unmount } = renderWithBridge("");
    expect(bridgeRef.current.insertText).toBeTypeOf("function");
    unmount();
    expect(bridgeRef.current.insertText).toBeNull();
    expect(bridgeRef.current.setText).toBeNull();
  });
});

describe("Composer", () => {
  it("renders without crash", () => {
    setupStores();
    render(<Composer />);
    expect(screen.getByTestId("composer-root")).toBeInTheDocument();
  });

  it("shows the connected sources above the input by default", () => {
    setupStores();
    render(<Composer />);
    expect(screen.getByTestId("composer-room-chip")).toBeInTheDocument();
  });

  it("leaves the connected sources out when the host shows them elsewhere", () => {
    setupStores({ hideComposerContext: true });
    render(<Composer />);
    expect(screen.queryByTestId("composer-room-chip")).toBeNull();
  });

  it("renders disclaimer text", () => {
    setupStores();
    render(<Composer />);
    expect(screen.getByText("CheckInfo")).toBeInTheDocument();
  });

  it("renders composer input with placeholder", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    render(<Composer />);
    const input = screen.getByTestId("composer-input");
    expect(input).toBeInTheDocument();
    expect(input.getAttribute("placeholder")).toBe("AskAnything");
  });

  it("disables input when no profile selected", () => {
    setupStores({ currentProfile: null });
    render(<Composer />);
    const input = screen.getByTestId("composer-input");
    expect(input).toBeDisabled();
  });

  it("renders file items when attachments exist", () => {
    setupStores({
      attachmentFiles: [{ path: "/doc.pdf", content: "content", type: 1 }],
      attachmentImages: [
        { name: "img.png", base64: "data:image/png;base64,abc" },
      ],
      currentProfile: { id: "1", name: "GPT" },
    });
    render(<Composer />);
    const fileItems = screen.getAllByTestId("file-item");
    expect(fileItems).toHaveLength(2);
  });

  it("does not render file items when no attachments", () => {
    setupStores({ attachmentFiles: [], attachmentImages: [] });
    render(<Composer />);
    expect(screen.queryByTestId("file-item")).not.toBeInTheDocument();
  });

  it("renders composer action buttons", () => {
    setupStores();
    render(<Composer />);
    expect(screen.getByTestId("composer-action")).toBeInTheDocument();
  });

  it("sends via the runtime on submit when only attachments are present", () => {
    setupStores({
      attachmentFiles: [{ path: "/doc.pdf", content: "content", type: 1 }],
      currentProfile: { id: "1", name: "GPT" },
    });
    render(<Composer />);
    mockSend.mockClear();
    screen
      .getByTestId("composer-root")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it("does not send via the runtime on submit when there are no attachments", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    render(<Composer />);
    mockSend.mockClear();
    screen
      .getByTestId("composer-root")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("holds back a send while a composer notice blocks sending", () => {
    setupStores({
      attachmentFiles: [{ path: "/doc.pdf", content: "content", type: 1 }],
      currentProfile: { id: "1", name: "GPT" },
      composerNotice: { title: "AI paused", blocksSending: true },
    });
    render(<Composer />);
    mockSend.mockClear();
    const submit = new Event("submit", { bubbles: true, cancelable: true });
    screen.getByTestId("composer-root").dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    expect(mockSend).not.toHaveBeenCalled();
    // Typing stays open; Enter is what is held back.
    const input = screen.getByTestId("composer-input");
    expect(input).not.toBeDisabled();
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });

  it("focuses the input on a click in the composer's own gaps", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    render(<Composer />);
    fireEvent.click(screen.getByTestId("composer-root"));
    expect(document.activeElement).toBe(screen.getByTestId("composer-input"));
  });

  it("leaves focus alone on a click inside a portaled menu or dialog", () => {
    setupStores({ currentProfile: { id: "1", name: "GPT" } });
    render(<Composer />);
    fireEvent.click(screen.getByTestId("portaled-menu-item"));
    expect(document.activeElement).not.toBe(
      screen.getByTestId("composer-input")
    );
  });

  it("does not send when a form in a portaled dialog is submitted", () => {
    setupStores({
      attachmentFiles: [{ path: "/doc.pdf", content: "content", type: 1 }],
      currentProfile: { id: "1", name: "GPT" },
    });
    render(<Composer />);
    mockSend.mockClear();
    fireEvent.submit(screen.getByTestId("portaled-form"));
    expect(mockSend).not.toHaveBeenCalled();
  });
});
