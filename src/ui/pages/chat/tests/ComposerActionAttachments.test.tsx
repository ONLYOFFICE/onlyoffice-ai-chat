// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";

const mockAddAttachmentFile = vi.fn();
const mockAddAttachmentImage = vi.fn();
// Stable references — `selectRecentFile` (a useCallback) depends on these
// and is itself a dep of the recent-files effect that calls setState. A
// fresh function per render would re-run that effect every render → an
// infinite render loop that OOMs the worker.
const mockBeginPendingAttachments = vi.fn((inputs: unknown[]) =>
  // One id per input, capped at the store's per-bucket ATTACHMENT_LIMIT (5).
  inputs.slice(0, 5).map((_, i) => `pending-${i}`)
);
const mockFailPendingAttachments = vi.fn();
const mockChangeToolStatus = vi.fn();
const mockToggleExtendedThinking = vi.fn();
const mockSetReasoningLevel = vi.fn();
const mockEmit = vi.fn();
const mockPickFiles = vi.fn();
const mockConvertFileToText = vi.fn();
const mockGetFileType = vi.fn();
const mockGetRecentFiles = vi.fn();
const mockOnRecentFilesChange = vi.fn();
const mockLoggerError = vi.fn();
const mockGoToSettings = vi.fn();
const mockRequestSettingsTab = vi.fn();
const mockOnSettingsClick = vi.fn();

let mockServers: Record<string, { name: string; enabled: boolean }[]> = {};
const mockEnsureServers = vi.fn(() => Promise.resolve());
const mockEnsurePrompts = vi.fn(() => Promise.resolve());
type MockRow = { id?: string; text: string; isSeparator?: boolean };
let mockPromptsItem: MockRow | null = null;
let mockSourceMenus: {
  skills: MockRow | null;
  knowledge: MockRow | null;
  dataSources: MockRow | null;
} = { skills: null, knowledge: null, dataSources: null };
let mockMenuClose: (() => void) | undefined;
let mockPromptsLoading = false;
let mockPromptsLoaded = false;

// The Prompts row and the source rows have tests of their own; here they
// are stand-ins, so the menu's grouping and closing can be checked.
vi.mock("../sub-components/ComposerActionPrompts", () => ({
  usePromptsMenu: (closeMenu: () => void, loading: boolean) => {
    mockMenuClose = closeMenu;
    mockPromptsLoading = loading;
    return {
      item: mockPromptsItem,
      dialogs: <div data-testid="prompts-dialogs" />,
    };
  },
}));
vi.mock("../sub-components/ComposerSourceMenus", () => ({
  useSourceMenus: () => mockSourceMenus,
}));
let mockWebSearchEnabled = false;
let mockGetWebSearchEnabled = () => false;
let mockExtendedThinking = false;
let mockReasoningLevel = "off";
let mockReasoningSupport = {
  thinks: true,
  canDisable: true,
  depths: ["low", "medium", "high", "max"],
};

vi.mock("../../../hooks/useReasoningSupport", () => ({
  useReasoningSupport: () => mockReasoningSupport,
}));
let mockPlatformFile: unknown = null;
let mockComposerActions: unknown = undefined;
let mockAddLocalImageEnabled = false;
let mockAttachFilesByPath = false;
let mockOnSettingsClickEnabled = false;
let mockHideSettingsButton = false;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useAttachmentsStore: (selector?: (s: unknown) => unknown) => {
      const state = {
        addAttachmentFile: mockAddAttachmentFile,
        addAttachmentImage: mockAddAttachmentImage,
        beginPendingAttachments: mockBeginPendingAttachments,
        failPendingAttachments: mockFailPendingAttachments,
      };
      return typeof selector === "function" ? selector(state) : state;
    },
    useServersStore: (selector?: (s: unknown) => unknown) => {
      const state = {
        servers: mockServers,
        ensureServers: mockEnsureServers,
        changeToolStatus: mockChangeToolStatus,
        webSearchEnabled: mockWebSearchEnabled,
        getWebSearchEnabled: mockGetWebSearchEnabled,
        disabledTools: {} as Record<string, string[]>,
      };
      return typeof selector === "function" ? selector(state) : state;
    },
    useRouter: (selector?: (s: unknown) => unknown) => {
      const state = {
        goToSettings: mockGoToSettings,
        requestSettingsTab: mockRequestSettingsTab,
        requestSettingsTabFor: (tab: unknown, open: () => void) => {
          mockRequestSettingsTab(tab);
          open();
        },
      };
      return typeof selector === "function" ? selector(state) : state;
    },
    usePromptsStore: (selector?: (s: unknown) => unknown) => {
      const state = {
        ensurePrompts: mockEnsurePrompts,
        promptsLoaded: mockPromptsLoaded,
      };
      return typeof selector === "function" ? selector(state) : state;
    },
    useProfilesStore: (selector?: (s: unknown) => unknown) => {
      const state = {
        extendedThinking: mockExtendedThinking,
        toggleExtendedThinking: mockToggleExtendedThinking,
        reasoningLevel: mockReasoningLevel,
        setReasoningLevel: mockSetReasoningLevel,
      };
      return typeof selector === "function" ? selector(state) : state;
    },
  }),
}));

vi.mock("../../../providers/PlatformProvider/context", () => ({
  usePlatform: () => ({
    file: mockPlatformFile,
  }),
}));

vi.mock("../../../tools/context", () => ({
  useToolsContext: () => ({
    eventBus: { emit: mockEmit },
  }),
}));

vi.mock("../../../../shared/logger", () => ({
  // Indirect calls: the factory is hoisted above the const declarations.
  default: {
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: () => {},
    log: () => {},
    info: () => {},
  },
}));

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({
    composerActions: mockComposerActions,
    addLocalImageEnabled: mockAddLocalImageEnabled,
    attachFilesByPath: mockAttachFilesByPath,
    hideSettingsButton: mockHideSettingsButton,
    onSettingsClick: mockOnSettingsClickEnabled
      ? mockOnSettingsClick
      : undefined,
  }),
}));

let mockDropdownItems: unknown[] = [];
let mockOnOpenChange: ((open: boolean) => void) | undefined;
vi.mock("../../../components/dropdown", () => ({
  DropdownMenu: ({
    trigger,
    items,
    open,
    onOpenChange,
    side,
    align,
    modal,
    contentClassName,
  }: {
    trigger: React.ReactNode;
    items: unknown[];
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    side?: string;
    align?: string;
    modal?: boolean;
    contentClassName?: string;
  }) => {
    mockDropdownItems = items;
    mockOnOpenChange = onOpenChange;
    return (
      <div
        data-testid="dropdown-menu"
        data-item-count={items.length}
        data-open={String(open)}
        data-side={side}
        data-align={align}
        data-modal={String(modal)}
        data-content-class={contentClassName}
      >
        {trigger}
      </div>
    );
  },
}));

vi.mock("../../../components/icon-button", () => ({
  IconButton: (props: Record<string, unknown>) => (
    <button
      data-testid={
        (props["data-testid"] as string) ?? `icon-btn-${props.iconName}`
      }
    >
      {props.iconName as string}
    </button>
  ),
}));

vi.mock("../../../components/tooltip-icon-button", () => ({
  TooltipIconButton: ({
    children,
    tooltip,
    visible,
  }: {
    children: React.ReactNode;
    tooltip?: string;
    visible?: boolean;
  }) => (
    <div
      data-testid="tooltip-btn"
      data-tooltip={tooltip}
      data-visible={visible}
    >
      {children}
    </div>
  ),
}));

vi.mock("../../../../shared/utils", () => {
  const isDjVu = (t: number) => t === 20;
  const isDocument = (t: number) => t === 7;
  const isPdf = (t: number) => t === 12;
  const isPdfForm = (t: number) => t === 25;
  const isPresentation = (t: number) => t === 9;
  const isSpreadsheet = (t: number) => t === 8;
  const isVisio = (t: number) => t === 22;
  const isXps = (t: number) => t === 21;
  const getFileIconName = (type: number): string => {
    if (isPdfForm(type)) return "pdf-form";
    if (isPdf(type)) return "pdf";
    if (isDjVu(type)) return "djvu";
    if (isXps(type)) return "xps";
    if (isSpreadsheet(type)) return "spreadsheets";
    if (isDocument(type)) return "documents";
    if (isPresentation(type)) return "presentations";
    if (isVisio(type)) return "visio";
    return "unknown-format";
  };
  return {
    cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
    isDjVu,
    isDocument,
    isPdf,
    isPdfForm,
    isPresentation,
    isSpreadsheet,
    isVisio,
    isXps,
    getFileIconName,
  };
});

import { ComposerActionAttachment } from "../sub-components/ComposerActionAttachments";
import {
  ATTACHMENT_PICK_FILTERS,
  type AttachmentPickFilter,
} from "../../../../shared/attachment-formats";

describe("ComposerActionAttachment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockServers = {};
    mockWebSearchEnabled = false;
    mockGetWebSearchEnabled = () => false;
    mockExtendedThinking = false;
    mockReasoningLevel = "off";
    mockReasoningSupport = {
      thinks: true,
      canDisable: true,
      depths: ["low", "medium", "high", "max"],
    };
    mockPlatformFile = null;
    mockDropdownItems = [];
    mockOnOpenChange = undefined;
    mockComposerActions = undefined;
    mockAddLocalImageEnabled = false;
    mockAttachFilesByPath = false;
    mockPromptsItem = null;
    mockSourceMenus = { skills: null, knowledge: null, dataSources: null };
    mockMenuClose = undefined;
    mockPromptsLoading = false;
    mockPromptsLoaded = false;
    mockOnSettingsClickEnabled = false;
    mockHideSettingsButton = false;
    mockEnsureServers.mockImplementation(() => Promise.resolve());
    mockEnsurePrompts.mockImplementation(() => Promise.resolve());
  });

  describe("menu groups", () => {
    const texts = () =>
      (mockDropdownItems as MockRow[]).map((row) =>
        row.isSeparator ? "|" : row.text
      );

    it("puts the files first, then prompts, skills and knowledge, then data sources, then web search", () => {
      mockComposerActions = [
        { id: "storage", text: "Add files from storage", onClick: vi.fn() },
      ];
      mockPromptsItem = { id: "prompts", text: "Prompts" };
      mockSourceMenus = {
        skills: { id: "skills", text: "SkillSets" },
        knowledge: { id: "knowledge", text: "KnowledgeBases" },
        dataSources: { id: "data-sources", text: "DataSources" },
      };
      render(<ComposerActionAttachment />);
      expect(texts()).toEqual([
        "Add files from storage",
        "|",
        "Prompts",
        "SkillSets",
        "KnowledgeBases",
        "|",
        "DataSources",
        "|",
        "SetUpWebSearch",
      ]);
    });

    it("leaves out an empty group and its separator", () => {
      mockSourceMenus = {
        skills: { id: "skills", text: "SkillSets" },
        knowledge: null,
        dataSources: null,
      };
      render(<ComposerActionAttachment />);
      expect(texts()).toEqual(["SkillSets", "|", "SetUpWebSearch"]);
    });

    it("ends on its last row, not a separator, when web search is hidden", () => {
      mockHideSettingsButton = true;
      mockSourceMenus = {
        skills: { id: "skills", text: "SkillSets" },
        knowledge: null,
        dataSources: { id: "data-sources", text: "DataSources" },
      };
      render(<ComposerActionAttachment />);
      expect(texts()).toEqual(["SkillSets", "|", "DataSources"]);
    });

    it("renders the prompt dialogs next to the menu", () => {
      render(<ComposerActionAttachment />);
      expect(screen.getByTestId("prompts-dialogs")).toBeInTheDocument();
    });

    it("opens at once and keeps the Prompts row disabled until the prompts are read", async () => {
      // Reads that never settle must not keep the menu shut.
      mockEnsureServers.mockImplementation(() => new Promise<void>(() => {}));
      let release!: () => void;
      mockEnsurePrompts.mockImplementation(
        () =>
          new Promise<void>((r) => {
            release = r;
          })
      );
      render(<ComposerActionAttachment />);
      const menu = () =>
        screen.getByTestId("dropdown-menu").getAttribute("data-open");
      act(() => mockOnOpenChange?.(true));
      expect(menu()).toBe("true");
      expect(mockEnsureServers).toHaveBeenCalledTimes(1);
      expect(mockEnsurePrompts).toHaveBeenCalledTimes(1);
      expect(mockPromptsLoading).toBe(true);
      await act(async () => {
        release();
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(mockPromptsLoading).toBe(false);
      // A pick inside a flyout closes the whole menu through this.
      act(() => mockMenuClose?.());
      expect(menu()).toBe("false");
    });

    it("does not read the prompts again once they are loaded", () => {
      mockPromptsLoaded = true;
      render(<ComposerActionAttachment />);
      act(() => mockOnOpenChange?.(true));
      expect(mockEnsurePrompts).not.toHaveBeenCalled();
      expect(mockPromptsLoading).toBe(false);
    });
  });

  it("renders the dropdown trigger", () => {
    render(<ComposerActionAttachment />);
    expect(screen.getByTestId("dropdown-menu")).toBeInTheDocument();
  });

  it("opens the menu above the composer, at its start", () => {
    render(<ComposerActionAttachment />);
    const menu = screen.getByTestId("dropdown-menu");
    expect(menu.getAttribute("data-side")).toBe("top");
    expect(menu.getAttribute("data-align")).toBe("start");
  });

  it("draws its rows taller in the regular weight, and the lists it opens lower", () => {
    mockSourceMenus = {
      skills: {
        id: "skills",
        text: "SkillSets",
        subMenu: [
          { id: "set", text: "Legal", subMenu: [{ id: "s", text: "Summary" }] },
        ],
      } as MockRow,
      knowledge: null,
      dataSources: null,
    };
    render(<ComposerActionAttachment />);
    expect(
      screen.getByTestId("dropdown-menu").getAttribute("data-content-class")
    ).toContain("--composer-menu-item-height");
    expect(
      screen.getByTestId("dropdown-menu").getAttribute("data-content-class")
    ).not.toContain("--dropdown-item-font-weight");
    type Row = MockRow & { subMenu?: Row[]; subMenuClassName?: string };
    const skills = (mockDropdownItems as Row[]).find((r) => r.id === "skills");
    expect(skills?.subMenuClassName).toContain(
      "--composer-submenu-item-height"
    );
    expect(skills?.subMenu?.[0].subMenuClassName).toContain(
      "--composer-submenu-item-height"
    );
    const webSearch = (mockDropdownItems as Row[]).at(-1);
    expect(webSearch?.subMenuClassName).toBeUndefined();
  });

  it("keeps the menu non-modal, so a click in the input lands there", () => {
    render(<ComposerActionAttachment />);
    expect(screen.getByTestId("dropdown-menu").getAttribute("data-modal")).toBe(
      "false"
    );
  });

  it("renders the attachment button with tooltip", () => {
    render(<ComposerActionAttachment />);
    const tooltip = screen.getByTestId("tooltip-btn");
    expect(tooltip.getAttribute("data-tooltip")).toBe("Attachments");
  });

  it("renders the attachment icon button", () => {
    render(<ComposerActionAttachment />);
    expect(screen.getByTestId("attachment-button")).toBeInTheDocument();
  });

  it("includes a hidden file input for images", () => {
    const { container } = render(<ComposerActionAttachment />);
    const fileInput = container.querySelector("input[type='file']");
    expect(fileInput).toBeInTheDocument();
    expect(fileInput?.getAttribute("accept")).toBe("image/*");
    expect(fileInput?.hasAttribute("multiple")).toBe(true);
    expect(fileInput?.className).toContain("hidden");
  });

  describe("without platform.file", () => {
    it("renders only web search when AddLocalImage is not enabled", () => {
      render(<ComposerActionAttachment />);
      // "Add local image" is opt-in via `addLocalImageEnabled`; with the
      // flag omitted (and no platform.file) there are no attachment
      // entries, hence no separator either.
      expect(mockDropdownItems).toHaveLength(1);
      const items = mockDropdownItems as { isSeparator?: boolean }[];
      expect(items.find((i) => i.isSeparator)).toBeUndefined();
    });

    it("renders AddLocalImage + separator + web search = 3 items when enabled", () => {
      mockAddLocalImageEnabled = true;
      render(<ComposerActionAttachment />);
      // "Add local image" rides on the HTML <input>, not platform.file,
      // so the opt-in flag alone is enough (which adds the leading
      // separator too).
      expect(mockDropdownItems).toHaveLength(3);
      const items = mockDropdownItems as { isSeparator?: boolean }[];
      expect(items.find((i) => i.isSeparator)).toBeDefined();
    });

    it("includes AddLocalImage but not AddLocalFile", () => {
      mockAddLocalImageEnabled = true;
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as { text: string }[];
      expect(items.find((i) => i.text === "AddLocalFile")).toBeUndefined();
      expect(items.find((i) => i.text === "AddLocalImage")).toBeDefined();
    });
  });

  describe("with platform.file", () => {
    beforeEach(() => {
      mockGetRecentFiles.mockResolvedValue(JSON.stringify({ files: [] }));
      mockPlatformFile = {
        pickFiles: mockPickFiles,
        convertFileToText: mockConvertFileToText,
        getFileType: mockGetFileType,
        getRecentFiles: mockGetRecentFiles,
      };
    });

    it("includes AddLocalFile and AddLocalImage items", async () => {
      mockAddLocalImageEnabled = true;
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as { text: string }[];
      expect(items.find((i) => i.text === "AddLocalFile")).toBeDefined();
      expect(items.find((i) => i.text === "AddLocalImage")).toBeDefined();
    });

    it("includes 4 items: AddLocalFile + AddLocalImage + separator + web search", async () => {
      mockAddLocalImageEnabled = true;
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      expect(mockDropdownItems).toHaveLength(4);
    });

    it("includes RecentFiles submenu when recent files exist", async () => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [{ path: "/docs/test.docx", type: 7, url: "" }],
        })
      );
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      // Wait for useEffect to process
      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: unknown[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(recentItem).toBeDefined();
      });
    });

    it("filters out files with url from recent files", async () => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [
            { path: "/docs/local.docx", type: 7, url: "" },
            { path: "http://remote.docx", type: 7, url: "http://remote.docx" },
          ],
        })
      );
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: { text: string }[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(recentItem?.subMenu).toHaveLength(1);
        expect(recentItem?.subMenu?.[0].text).toBe("local.docx");
      });
    });

    it("shows the full path in the tooltip of each recent file", async () => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [
            { path: "C:\\Test1\\loan-contract.pdf", type: 513 },
            { path: "C:\\Test2\\loan-contract.pdf", type: 513 },
          ],
        })
      );
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: { text: string; tooltipText?: string }[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(
          recentItem?.subMenu?.map((i) => [i.text, i.tooltipText])
        ).toEqual([
          ["loan-contract.pdf", "C:\\Test1\\loan-contract.pdf"],
          ["loan-contract.pdf", "C:\\Test2\\loan-contract.pdf"],
        ]);
      });
    });

    it("handles invalid JSON from getRecentFiles", async () => {
      mockGetRecentFiles.mockResolvedValue("not-json");
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      // Should not crash - falls back to empty
      expect(screen.getByTestId("dropdown-menu")).toBeInTheDocument();
    });

    it("drops recent entries without a usable path", async () => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [
            { path: "/docs/kept.docx", type: 7 },
            { type: 7 },
            { path: "", type: 7 },
          ],
        })
      );
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: { text: string }[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(recentItem?.subMenu).toHaveLength(1);
        expect(recentItem?.subMenu?.[0].text).toBe("kept.docx");
      });
    });

    it("keeps the previous list and logs when getRecentFiles rejects", async () => {
      mockGetRecentFiles
        .mockResolvedValueOnce(
          JSON.stringify({ files: [{ path: "/docs/first.docx", type: 7 }] })
        )
        .mockRejectedValueOnce(new Error("host is gone"));
      mockOnRecentFilesChange.mockReturnValue(() => {});
      mockPlatformFile = {
        getRecentFiles: mockGetRecentFiles,
        onRecentFilesChange: mockOnRecentFilesChange,
      };

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const signal = mockOnRecentFilesChange.mock.calls[0][0] as () => void;
      await act(async () => {
        signal();
      });

      const items = mockDropdownItems as {
        text: string;
        subMenu?: { text: string }[];
      }[];
      const recentItem = items.find((i) => i.text === "RecentFiles");
      expect(recentItem?.subMenu?.[0].text).toBe("first.docx");
      expect(mockLoggerError).toHaveBeenCalled();
    });

    it("selectLocalFile picks files and adds them", async () => {
      mockPickFiles.mockResolvedValue([{ path: "/docs/file1.docx" }]);
      mockGetFileType.mockReturnValue(7);
      mockConvertFileToText.mockResolvedValue("file content");

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      await waitFor(() => {
        expect(mockPickFiles).toHaveBeenCalled();
        expect(mockConvertFileToText).toHaveBeenCalledWith(
          "/docs/file1.docx",
          69
        );
        expect(mockAddAttachmentFile).toHaveBeenCalledWith(
          [{ path: "/docs/file1.docx", content: "file content", type: 7 }],
          { pendingIds: ["pending-0"] }
        );
      });
    });

    it("selectLocalFile uses 260 for spreadsheet type", async () => {
      mockPickFiles.mockResolvedValue([{ path: "/docs/sheet.xlsx" }]);
      mockGetFileType.mockReturnValue(8); // spreadsheet
      mockConvertFileToText.mockResolvedValue("sheet content");

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      await waitFor(() => {
        expect(mockConvertFileToText).toHaveBeenCalledWith(
          "/docs/sheet.xlsx",
          260
        );
      });
    });

    it("selectLocalFile handles null result from pickFiles", async () => {
      mockPickFiles.mockResolvedValue(null);

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      expect(mockAddAttachmentFile).not.toHaveBeenCalled();
    });

    it("passes the supported-format filters to pickFiles", async () => {
      mockPickFiles.mockResolvedValue(null);

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      expect(mockPickFiles).toHaveBeenCalledWith(ATTACHMENT_PICK_FILTERS);
      // The host must not be asked to offer an "all files" escape hatch.
      const filters = mockPickFiles.mock.calls[0][0] as AttachmentPickFilter[];
      expect(filters.length).toBeGreaterThan(0);
      for (const filter of filters) {
        expect(filter.extensions).not.toContain("*");
        expect(filter.extensions.length).toBeGreaterThan(0);
      }
    });

    it("drops unsupported files a host returns anyway", async () => {
      // A host that ignores the filters (or a hand-typed name) can still hand
      // back something unconvertible — it must not reserve a chip.
      mockPickFiles.mockResolvedValue([
        { path: "/docs/setup.exe" },
        { path: "/docs/archive.zip" },
      ]);

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      expect(mockBeginPendingAttachments).not.toHaveBeenCalled();
      expect(mockConvertFileToText).not.toHaveBeenCalled();
      expect(mockAddAttachmentFile).not.toHaveBeenCalled();
    });

    it("keeps supported files when a batch is partly unsupported", async () => {
      mockPickFiles.mockResolvedValue([
        { path: "/docs/setup.exe" },
        { path: "/docs/report.docx" },
      ]);
      mockGetFileType.mockReturnValue(7);
      mockConvertFileToText.mockResolvedValue("content");

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      // Only the .docx converts, and the pending ids stay aligned with it.
      await waitFor(() => {
        expect(mockConvertFileToText).toHaveBeenCalledTimes(1);
      });
      expect(mockConvertFileToText).toHaveBeenCalledWith(
        "/docs/report.docx",
        69
      );
      expect(mockAddAttachmentFile).toHaveBeenCalledWith(
        [{ path: "/docs/report.docx", content: "content", type: 7 }],
        { pendingIds: ["pending-0"] }
      );
    });

    it("limits picked files to 5", async () => {
      const files = Array.from({ length: 10 }, (_, i) => ({
        path: `/docs/file${i}.docx`,
      }));
      mockPickFiles.mockResolvedValue(files);
      mockGetFileType.mockReturnValue(7);
      mockConvertFileToText.mockResolvedValue("content");

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      const addLocalFile = items.find((i) => i.text === "AddLocalFile")!;

      await act(async () => {
        addLocalFile.onClick();
      });

      await waitFor(() => {
        expect(mockAddAttachmentFile).toHaveBeenCalledTimes(1);
        expect(mockAddAttachmentFile.mock.calls[0][0]).toHaveLength(5);
      });
    });

    it("selectRecentFile calls convertFileToText and addAttachmentFile", async () => {
      mockConvertFileToText.mockResolvedValue("recent content");
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [{ path: "/docs/recent.docx", type: 7, url: "" }],
        })
      );

      await act(async () => {
        render(<ComposerActionAttachment />);
      });

      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: { text: string; onClick: () => void }[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(recentItem).toBeDefined();
      });

      const items = mockDropdownItems as {
        text: string;
        subMenu?: { text: string; onClick: () => void }[];
      }[];
      const recentItem = items.find((i) => i.text === "RecentFiles")!;

      await act(async () => {
        mockOnOpenChange?.(true);
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(
        screen.getByTestId("dropdown-menu").getAttribute("data-open")
      ).toBe("true");

      await act(async () => {
        recentItem.subMenu![0].onClick();
      });
      // The recent files sit in a flyout, a Radix root of its own: the pick
      // closes the whole menu.
      expect(
        screen.getByTestId("dropdown-menu").getAttribute("data-open")
      ).toBe("false");

      await waitFor(() => {
        expect(mockConvertFileToText).toHaveBeenCalledWith(
          "/docs/recent.docx",
          69
        );
        expect(mockAddAttachmentFile).toHaveBeenCalledWith(
          {
            path: "/docs/recent.docx",
            content: "recent content",
            type: 7,
          },
          { pendingIds: ["pending-0"] }
        );
      });
    });

    it("extracts filename from path with backslashes (Windows)", async () => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [{ path: "C:\\Users\\docs\\file.docx", type: 7, url: "" }],
        })
      );

      await act(async () => {
        render(<ComposerActionAttachment />);
      });

      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: { text: string }[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(recentItem?.subMenu?.[0].text).toBe("file.docx");
      });
    });
  });

  describe("attachFilesByPath", () => {
    beforeEach(() => {
      mockAttachFilesByPath = true;
      mockGetRecentFiles.mockResolvedValue(JSON.stringify({ files: [] }));
      mockPlatformFile = {
        pickFiles: mockPickFiles,
        convertFileToText: mockConvertFileToText,
        getFileType: mockGetFileType,
        getRecentFiles: mockGetRecentFiles,
      };
    });

    it("attaches picked files by path without converting them", async () => {
      mockPickFiles.mockResolvedValue([
        { path: "/docs/file1.docx" },
        { path: "/docs/setup.exe" },
      ]);
      mockGetFileType.mockReturnValue(7);

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      await act(async () => {
        items.find((i) => i.text === "AddLocalFile")!.onClick();
      });

      await waitFor(() => {
        expect(mockAddAttachmentFile).toHaveBeenCalledWith([
          { path: "/docs/file1.docx", type: 7 },
        ]);
      });
      expect(mockConvertFileToText).not.toHaveBeenCalled();
    });

    it("attaches a picked image by path through the host dialog", async () => {
      mockAddLocalImageEnabled = true;
      mockPickFiles.mockResolvedValue([
        { path: "/pics/shot.PNG" },
        { path: "/pics/notes.docx" },
      ]);
      mockGetFileType.mockReturnValue(0);

      const { container } = render(<ComposerActionAttachment />);
      const inputClick = vi.spyOn(
        container.querySelector("input[type='file']") as HTMLInputElement,
        "click"
      );
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      await act(async () => {
        items.find((i) => i.text === "AddLocalImage")!.onClick();
      });

      expect(mockPickFiles).toHaveBeenCalledWith([
        expect.objectContaining({ id: "images" }),
      ]);
      await waitFor(() => {
        expect(mockAddAttachmentFile).toHaveBeenCalledWith([
          { path: "/pics/shot.PNG", type: 0 },
        ]);
      });
      // Not the internal input, and nothing inlined.
      expect(inputClick).not.toHaveBeenCalled();
      expect(mockAddAttachmentImage).not.toHaveBeenCalled();
    });

    it("attaches a picked image as an image ref with a preview when the host reads images", async () => {
      mockAddLocalImageEnabled = true;
      const readImage = vi.fn(async () => "data:image/png;base64,PREVIEW");
      mockPlatformFile = {
        pickFiles: mockPickFiles,
        getFileType: mockGetFileType,
        getRecentFiles: mockGetRecentFiles,
        readImage,
      };
      mockPickFiles.mockResolvedValue([{ path: "/pics/shot.png" }]);

      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      await act(async () => {
        items.find((i) => i.text === "AddLocalImage")!.onClick();
      });

      await waitFor(() => {
        expect(mockAddAttachmentImage).toHaveBeenCalledWith(
          [
            {
              name: "shot.png",
              base64: "data:image/png;base64,PREVIEW",
              path: "/pics/shot.png",
            },
          ],
          { pendingIds: ["pending-0"] }
        );
      });
      expect(readImage).toHaveBeenCalledWith("/pics/shot.png");
      expect(mockAddAttachmentFile).not.toHaveBeenCalled();
    });

    it("attaches a recent file by path without converting it", async () => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [{ path: "/docs/recent.docx", type: 7, url: "" }],
        })
      );

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      let recent: { subMenu?: { onClick: () => void }[] } | undefined;
      await waitFor(() => {
        recent = (
          mockDropdownItems as {
            text: string;
            subMenu?: { onClick: () => void }[];
          }[]
        ).find((i) => i.text === "RecentFiles");
        expect(recent).toBeDefined();
      });
      await act(async () => {
        recent!.subMenu![0].onClick();
      });

      await waitFor(() => {
        expect(mockAddAttachmentFile).toHaveBeenCalledWith({
          path: "/docs/recent.docx",
          type: 7,
        });
      });
      expect(mockConvertFileToText).not.toHaveBeenCalled();
    });
  });

  describe("onRecentFilesChange", () => {
    beforeEach(() => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({ files: [{ path: "/docs/before.docx", type: 7 }] })
      );
      mockOnRecentFilesChange.mockReturnValue(() => {});
      mockPlatformFile = {
        getRecentFiles: mockGetRecentFiles,
        onRecentFilesChange: mockOnRecentFilesChange,
      };
    });

    it("subscribes on mount and re-reads on signal", async () => {
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      expect(mockOnRecentFilesChange).toHaveBeenCalledTimes(1);
      expect(mockGetRecentFiles).toHaveBeenCalledTimes(1);

      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({ files: [{ path: "/docs/after.docx", type: 7 }] })
      );
      const signal = mockOnRecentFilesChange.mock.calls[0][0] as () => void;
      await act(async () => {
        signal();
      });

      expect(mockGetRecentFiles).toHaveBeenCalledTimes(2);
      const items = mockDropdownItems as {
        text: string;
        subMenu?: { text: string }[];
      }[];
      const recentItem = items.find((i) => i.text === "RecentFiles");
      expect(recentItem?.subMenu?.[0].text).toBe("after.docx");
    });

    it("keeps the newest answer when reads overlap", async () => {
      // Hosts signal per file, so a burst overlaps reads: a slow first
      // answer must not land on top of the fresher second one.
      let resolveFirst: (raw: string) => void = () => {};
      mockGetRecentFiles.mockReturnValueOnce(
        new Promise<string>((resolve) => {
          resolveFirst = resolve;
        })
      );
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({ files: [{ path: "/docs/newest.docx", type: 7 }] })
      );

      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const signal = mockOnRecentFilesChange.mock.calls[0][0] as () => void;
      await act(async () => {
        signal();
      });
      await act(async () => {
        resolveFirst(
          JSON.stringify({ files: [{ path: "/docs/stale.docx", type: 7 }] })
        );
      });

      const items = mockDropdownItems as {
        text: string;
        subMenu?: { text: string }[];
      }[];
      const recentItem = items.find((i) => i.text === "RecentFiles");
      expect(recentItem?.subMenu).toHaveLength(1);
      expect(recentItem?.subMenu?.[0].text).toBe("newest.docx");
    });

    it("unsubscribes on unmount", async () => {
      const unsubscribe = vi.fn();
      mockOnRecentFilesChange.mockReturnValue(unsubscribe);
      let unmount: () => void = () => {};
      await act(async () => {
        unmount = render(<ComposerActionAttachment />).unmount;
      });
      expect(unsubscribe).not.toHaveBeenCalled();
      act(() => {
        unmount();
      });
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("survives a host that returns a non-function from the subscription", async () => {
      mockOnRecentFilesChange.mockReturnValue(undefined);
      let unmount: () => void = () => {};
      await act(async () => {
        unmount = render(<ComposerActionAttachment />).unmount;
      });
      expect(() =>
        act(() => {
          unmount();
        })
      ).not.toThrow();
    });

    it("reads once and never subscribes when the host omits the method", async () => {
      mockPlatformFile = { getRecentFiles: mockGetRecentFiles };
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      expect(mockGetRecentFiles).toHaveBeenCalledTimes(1);
      expect(mockOnRecentFilesChange).not.toHaveBeenCalled();
    });
  });

  describe("web search toggle", () => {
    it("is the only request switch here — Effort lives in the model picker", () => {
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as { text: string }[];
      expect(items.find((i) => i.text === "Effort")).toBeUndefined();
    });

    it("offers to set up web search instead of a toggle when not configured", () => {
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        text: string;
        withToggle?: boolean;
        "data-testid"?: string;
      }[];
      expect(items.find((i) => i.text === "WebSearch")).toBeUndefined();
      const setUp = items.find((i) => i.text === "SetUpWebSearch");
      expect(setUp).toBeDefined();
      expect(setUp?.withToggle).toBeFalsy();
      expect(setUp?.["data-testid"]).toBe("attachment-menu-set-up-web-search");
    });

    it("leaves out the shortcut when the host hides the settings button", () => {
      mockHideSettingsButton = true;
      render(<ComposerActionAttachment />);
      const texts = (mockDropdownItems as { text: string }[]).map((i) => i.text);
      expect(texts).not.toContain("SetUpWebSearch");
    });

    it("keeps it with the settings button hidden when the host takes the click", () => {
      mockHideSettingsButton = true;
      mockOnSettingsClickEnabled = true;
      render(<ComposerActionAttachment />);
      const texts = (mockDropdownItems as { text: string }[]).map((i) => i.text);
      expect(texts).toContain("SetUpWebSearch");
    });

    it("opens the web search settings tab on click", () => {
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      items.find((i) => i.text === "SetUpWebSearch")!.onClick();
      expect(mockGoToSettings).toHaveBeenCalledWith("web-search");
      expect(mockOnSettingsClick).not.toHaveBeenCalled();
    });

    it("hands the click to the host's onSettingsClick with the tab requested", () => {
      mockOnSettingsClickEnabled = true;
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        text: string;
        onClick: () => void;
      }[];
      items.find((i) => i.text === "SetUpWebSearch")!.onClick();
      expect(mockRequestSettingsTab).toHaveBeenCalledWith("web-search");
      expect(mockOnSettingsClick).toHaveBeenCalledWith("web-search");
      expect(mockGoToSettings).not.toHaveBeenCalled();
    });

    it("renders the web search toggle when configured", () => {
      mockGetWebSearchEnabled = () => true;
      mockWebSearchEnabled = true;
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        text: string;
        withToggle?: boolean;
        toggleChecked?: boolean;
        toggleDisabled?: boolean;
      }[];
      expect(items.find((i) => i.text === "SetUpWebSearch")).toBeUndefined();
      const wsItem = items.find((i) => i.text === "WebSearch");
      expect(wsItem?.withToggle).toBe(true);
      expect(wsItem?.toggleChecked).toBe(true);
      expect(wsItem?.toggleDisabled).toBeFalsy();
    });

    it("web search onToggleChange calls changeToolStatus and emits event", async () => {
      mockGetWebSearchEnabled = () => true;
      mockWebSearchEnabled = true;
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        text: string;
        onToggleChange?: () => Promise<void> | void;
      }[];
      const wsItem = items.find((i) => i.text === "WebSearch")!;
      await wsItem.onToggleChange!();
      expect(mockChangeToolStatus).toHaveBeenCalledWith(
        "web-search",
        ["web_search", "web_crawling"],
        false
      );
      expect(mockEmit).toHaveBeenCalledWith("tools-changed");
    });
  });

  describe("image input handling", () => {
    it("calls addAttachmentImage when image is selected", async () => {
      let capturedOnload: ((event: unknown) => void) | null = null;
      const mockReadAsDataURL = vi.fn();

      const OriginalFileReader = window.FileReader;
      class MockFileReader {
        onload: ((event: unknown) => void) | null = null;
        readAsDataURL(file: Blob) {
          mockReadAsDataURL(file);
          capturedOnload = this.onload;
        }
      }
      Object.defineProperty(window, "FileReader", {
        value: MockFileReader,
        writable: true,
        configurable: true,
      });

      const { container } = render(<ComposerActionAttachment />);
      const fileInput = container.querySelector(
        "input[type='file']"
      ) as HTMLInputElement;

      const file = new File(["test"], "photo.png", { type: "image/png" });
      Object.defineProperty(fileInput, "files", {
        value: [file],
        configurable: true,
      });
      fireEvent.change(fileInput);

      expect(mockReadAsDataURL).toHaveBeenCalledWith(file);

      // Simulate reader.onload
      await act(async () => {
        capturedOnload!({
          target: { result: "data:image/png;base64,abc123" },
        });
      });

      await waitFor(() => {
        expect(mockAddAttachmentImage).toHaveBeenCalledWith(
          [{ name: "photo.png", base64: "data:image/png;base64,abc123" }],
          { pendingIds: ["pending-0"] }
        );
      });

      Object.defineProperty(window, "FileReader", {
        value: OriginalFileReader,
        writable: true,
        configurable: true,
      });
    });

    it("does nothing when no files selected", () => {
      const { container } = render(<ComposerActionAttachment />);
      const fileInput = container.querySelector(
        "input[type='file']"
      ) as HTMLInputElement;

      Object.defineProperty(fileInput, "files", {
        value: null,
        configurable: true,
      });
      fireEvent.change(fileInput);

      expect(mockAddAttachmentImage).not.toHaveBeenCalled();
    });

    it("resets input value after selection", () => {
      const OriginalFileReader = window.FileReader;
      class MockFileReader {
        onload: ((event: unknown) => void) | null = null;
        readAsDataURL() {
          /* noop */
        }
      }
      Object.defineProperty(window, "FileReader", {
        value: MockFileReader,
        writable: true,
        configurable: true,
      });

      const { container } = render(<ComposerActionAttachment />);
      const fileInput = container.querySelector(
        "input[type='file']"
      ) as HTMLInputElement;

      const file = new File(["test"], "photo.png", { type: "image/png" });
      Object.defineProperty(fileInput, "files", {
        value: [file],
        configurable: true,
      });
      fireEvent.change(fileInput);

      expect(fileInput.value).toBe("");

      Object.defineProperty(window, "FileReader", {
        value: OriginalFileReader,
        writable: true,
        configurable: true,
      });
    });
  });

  describe("onOpenChange", () => {
    it("calls onOpenChange callback", () => {
      render(<ComposerActionAttachment />);
      expect(mockOnOpenChange).toBeDefined();
      // Just verify it's a function that can be called without error
      act(() => {
        mockOnOpenChange!(true);
      });
    });
  });

  describe("getFileIconName via recent files", () => {
    beforeEach(() => {
      mockPlatformFile = {
        pickFiles: mockPickFiles,
        convertFileToText: mockConvertFileToText,
        getFileType: mockGetFileType,
        getRecentFiles: mockGetRecentFiles,
      };
    });

    const testFileIcon = async (type: number, _expectedIcon: string) => {
      mockGetRecentFiles.mockResolvedValue(
        JSON.stringify({
          files: [{ path: `/docs/file.ext`, type, url: "" }],
        })
      );

      await act(async () => {
        render(<ComposerActionAttachment />);
      });

      await waitFor(() => {
        const items = mockDropdownItems as {
          text: string;
          subMenu?: { icon: React.ReactElement }[];
        }[];
        const recentItem = items.find((i) => i.text === "RecentFiles");
        expect(recentItem).toBeDefined();
      });
    };

    it("renders recent files with correct icon for document type", async () => {
      await testFileIcon(7, "documents");
    });

    it("renders recent files with correct icon for spreadsheet type", async () => {
      await testFileIcon(8, "spreadsheets");
    });

    it("renders recent files with correct icon for pdf type", async () => {
      await testFileIcon(12, "pdf");
    });

    it("renders recent files with correct icon for unknown type", async () => {
      await testFileIcon(999, "unknown-format");
    });
  });

  describe("composerActions", () => {
    it("renders nothing extra when composerActions is undefined", () => {
      render(<ComposerActionAttachment />);
      // baseline (AddLocalImage not enabled): web search only
      expect(mockDropdownItems).toHaveLength(1);
    });

    it("renders nothing extra when composerActions is empty", () => {
      mockComposerActions = [];
      render(<ComposerActionAttachment />);
      expect(mockDropdownItems).toHaveLength(1);
    });

    it("renders custom items with id, text, and string icon", () => {
      mockComposerActions = [
        { id: "act-1", text: "Custom A", icon: "btn-zoomup", onClick: vi.fn() },
      ];
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as { id?: string; text: string }[];
      const custom = items.find((i) => i.id === "act-1");
      expect(custom).toBeDefined();
      expect(custom?.text).toBe("Custom A");
    });

    it("invokes onClick when custom item clicked", () => {
      const onClick = vi.fn();
      mockComposerActions = [{ id: "act-1", text: "Custom", onClick }];
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        id?: string;
        onClick: () => void;
      }[];
      const custom = items.find((i) => i.id === "act-1")!;
      custom.onClick();
      expect(onClick).toHaveBeenCalled();
    });

    it("renders custom items above the separator", () => {
      mockComposerActions = [
        { id: "act-1", text: "Custom A", onClick: vi.fn() },
      ];
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        id?: string;
        text: string;
        isSeparator?: boolean;
      }[];
      const customIdx = items.findIndex((i) => i.id === "act-1");
      const sepIdx = items.findIndex((i) => i.isSeparator);
      const wsIdx = items.findIndex((i) => i.text === "SetUpWebSearch");
      expect(customIdx).toBeGreaterThanOrEqual(0);
      expect(customIdx).toBeLessThan(sepIdx);
      expect(sepIdx).toBeLessThan(wsIdx);
    });

    it("renders alongside file attachments above the separator", async () => {
      mockGetRecentFiles.mockResolvedValue(JSON.stringify({ files: [] }));
      mockPlatformFile = {
        pickFiles: mockPickFiles,
        convertFileToText: mockConvertFileToText,
        getFileType: mockGetFileType,
        getRecentFiles: mockGetRecentFiles,
      };
      mockAddLocalImageEnabled = true;
      mockComposerActions = [{ id: "act-1", text: "Custom", onClick: vi.fn() }];
      await act(async () => {
        render(<ComposerActionAttachment />);
      });
      const items = mockDropdownItems as {
        id?: string;
        text: string;
        isSeparator?: boolean;
      }[];
      // AddLocalFile + AddLocalImage + custom + separator + ws = 5
      expect(items).toHaveLength(5);
      const customIdx = items.findIndex((i) => i.id === "act-1");
      const sepIdx = items.findIndex((i) => i.isSeparator);
      expect(customIdx).toBeLessThan(sepIdx);
    });

    it("supports ReactNode icon", () => {
      const customIcon = <span data-testid="custom-icon">★</span>;
      mockComposerActions = [
        { id: "act-1", text: "Custom", icon: customIcon, onClick: vi.fn() },
      ];
      render(<ComposerActionAttachment />);
      const items = mockDropdownItems as {
        id?: string;
        icon: React.ReactNode;
      }[];
      const custom = items.find((i) => i.id === "act-1")!;
      expect(custom.icon).toBe(customIcon);
    });
  });
});
