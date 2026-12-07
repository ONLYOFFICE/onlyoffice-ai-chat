// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks — keep paths aligned with the real src layout under src/{ui,core,shared}
// ---------------------------------------------------------------------------

const mockInitI18n = vi.fn().mockResolvedValue(undefined);
vi.mock("../ui/providers/LocalesProvider", () => ({
  I18nProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  useI18n: () => ({
    t: (k: string) => k,
    locale: "en",
    changeLocale: vi.fn(),
    isRTL: false,
    direction: "ltr" as const,
  }),
  initAIChatI18n: (...args: unknown[]) => mockInitI18n(...args),
  bundledLocaleKeys: ["en"],
}));

vi.mock("../shared/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

// Servers class - needs hostToolSource.setGroups, setSampler (called while
// the widget is built) and dispose (called on unmount)
vi.mock("../ui/tools/servers", () => ({
  default: class MockServers {
    hostToolSource = { setGroups: vi.fn() };
    setSampler = vi.fn();
    dispose = vi.fn();
  },
}));

vi.mock("../ui/providers/EventsProvider", () => ({
  ChatEventBus: class MockEventBus {
    on = vi.fn();
    off = vi.fn();
    emit = vi.fn();
  },
  CallbacksManager: class MockCallbacksManager {
    emit = vi.fn();
    setCallbacks = vi.fn();
    getCallbacks = vi.fn().mockReturnValue({});
  },
  EventsProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("../core/middleware", () => ({
  MiddlewareRunner: class MockMiddleware {},
}));

vi.mock("../core/services", () => ({
  AIEngine: class {},
  AssignmentsEngine: class {},
  AttachmentsEngine: class {},
  ContextEngine: class {},
  PreferencesEngine: class {},
  ProfilesEngine: class {},
  PromptsEngine: class {},
  ThreadsEngine: class {},
  ToolsEngine: class {},
  WebSearchEngine: class {},
}));

let mockCurrentPage = "chat";
let mockProfiles: unknown[] = [];
let mockMessages: unknown[] = [];
// Resolves like the real store action — the widget attaches a `catch` to it.
const mockFetchClouds = vi.fn().mockResolvedValue(undefined);
const mockSetManageToolData = vi.fn();
let mockManageToolData: unknown = undefined;

vi.mock("../ui/store/context", () => ({
  StoresProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  useStores: () => ({
    useMessageStore: () => ({ messages: mockMessages, stopMessage: vi.fn() }),
    useProfilesStore: Object.assign(
      (selector?: (s: unknown) => unknown) => {
        const state = {
          profiles: mockProfiles,
          initialized: true,
          init: vi.fn(),
        };
        return selector ? selector(state) : state;
      },
      {
        getState: () => ({
          profiles: mockProfiles,
          initialized: true,
        }),
      }
    ),
    useServersStore: () => ({
      manageToolData: mockManageToolData,
      setManageToolData: mockSetManageToolData,
      tools: {},
    }),
    useRouter: () => ({ currentPage: mockCurrentPage }),
    useThemeStore: () => ({
      themeId: "theme-light",
      themeType: "light",
      scale: 1,
      initialized: true,
      setThemeId: vi.fn(),
      setScale: vi.fn(),
      initFromPlatform: vi.fn(),
    }),
    useCloudsStore: () => ({
      fetchClouds: mockFetchClouds,
      cloudProviders: [],
    }),
    selectCurrentChatProfile: vi.fn(),
    callbacksManager: { emit: vi.fn() },
  }),
}));

vi.mock("../ui/store/create-stores", () => ({
  createStores: vi.fn().mockReturnValue({}),
}));

vi.mock("../ui/tools/context", () => ({
  ToolsProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  useToolsContext: () => ({
    servers: { hostToolSource: { setGroups: vi.fn() } },
    eventBus: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
    hostToolGroups: [],
  }),
}));

vi.mock("../ui/providers/PlatformProvider/context", () => ({
  PlatformProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  usePlatform: () => ({
    process: { isAvailable: () => true },
    hostTools: null,
    clouds: null,
    env: {
      theme: "theme-light",
      systemTheme: "light",
      locale: "en",
      devicePixelRatio: 1,
      onEnvironmentChange: vi.fn(() => vi.fn()),
    },
  }),
}));

vi.mock("../ui/providers/ApiProvider", () => ({
  ApiProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  createServerAPI: vi.fn().mockReturnValue({}),
  DEFAULT_SERVER_API_ROUTES: {},
}));

vi.mock("../ui/providers/ComponentsProvider", () => ({
  ComponentsProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("../ui/providers/ImagesProvider", () => ({
  ImagesProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("../ui/providers/ThemeProvider", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  // `ToastProvider` reads the portal container from here; a null one keeps
  // the toast viewport rendering in-tree, which is all this suite asserts on.
  useOptionalTheme: () => null,
}));

// The config the widget built, for the tests that check what reaches it.
const mockWidgetConfig: { current: Record<string, unknown> | null } = {
  current: null,
};

vi.mock("../widget-config", () => ({
  WidgetConfigProvider: ({
    children,
    config,
  }: {
    children: React.ReactNode;
    config: Record<string, unknown>;
  }) => {
    mockWidgetConfig.current = config;
    return <div>{children}</div>;
  },
  useWidgetConfig: () => ({ entityId: undefined, systemPrompt: undefined }),
}));

// Hooks
vi.mock("../ui/hooks/useMessages", () => ({
  default: () => ({
    onNew: vi.fn(),
    approveToolCall: vi.fn(),
    denyToolCall: vi.fn(),
  }),
}));
vi.mock("../ui/hooks/useThreads", () => ({ default: vi.fn() }));
vi.mock("../ui/hooks/useServers", () => ({ default: vi.fn() }));
vi.mock("../ui/hooks/useProfiles", () => ({ default: vi.fn() }));

vi.mock("../ui/providers/ImperativeProvider", () => ({
  createWidgetRef: vi.fn().mockReturnValue({}),
  ComposerBridgeProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useComposerBridge: () => null,
}));

// Page / layout components
vi.mock("../ui/components/layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="layout">{children}</div>
  ),
}));

vi.mock("../ui/components/manage-tool-dialog", () => ({
  ManageToolDialog: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="manage-tool-dialog">
      <button data-testid="manage-tool-close" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

vi.mock("../ui/pages/chat", () => ({
  default: () => <div data-testid="thread" />,
}));

vi.mock("../ui/pages/settings", () => ({
  default: () => <div data-testid="settings" />,
}));

import { AIChatWidget } from "../AIChatWidget";
import { createStores } from "../ui/store/create-stores";

const mockStorage = {} as Parameters<typeof AIChatWidget>[0]["storage"];
const mockSettings = {} as Parameters<typeof AIChatWidget>[0]["settings"];
const mockPlatform = {
  process: { isAvailable: () => true },
  hostTools: null,
  clouds: null,
  env: {
    theme: "theme-light",
    systemTheme: "light",
    locale: "en",
    devicePixelRatio: 1,
  },
} as Parameters<typeof AIChatWidget>[0]["platform"];

const defaultProps = {
  storage: mockStorage,
  settings: mockSettings,
  platform: mockPlatform,
  storeKeys: {
    threads: "threads",
    profiles: "profiles",
    prompts: "prompts",
    servers: "servers",
    clouds: "clouds",
  } as unknown as Parameters<typeof AIChatWidget>[0]["storeKeys"],
};

describe("AIChatWidget", () => {
  beforeEach(() => {
    mockInitI18n.mockResolvedValue(undefined);
    mockCurrentPage = "chat";
    mockProfiles = [];
    mockMessages = [];
    mockManageToolData = undefined;
    mockFetchClouds.mockClear();
    mockSetManageToolData.mockClear();
  });

  it("renders without crashing", async () => {
    const { container } = render(<AIChatWidget {...defaultProps} />);
    await vi.waitFor(() => {
      expect(container.innerHTML).not.toBe("");
    });
  });

  it("passes onOpenImage into the widget config", async () => {
    const onOpenImage = vi.fn();
    render(<AIChatWidget {...defaultProps} onOpenImage={onOpenImage} />);
    await vi.waitFor(() => {
      expect(mockWidgetConfig.current).toMatchObject({ onOpenImage });
    });
  });

  it("renders layout", async () => {
    render(<AIChatWidget {...defaultProps} />);
    await vi.waitFor(() => {
      expect(screen.getByTestId("layout")).toBeInTheDocument();
    });
  });

  it("renders chat page (Thread) by default", async () => {
    mockCurrentPage = "chat";
    render(<AIChatWidget {...defaultProps} />);
    await vi.waitFor(() => {
      expect(screen.getByTestId("thread")).toBeInTheDocument();
    });
  });

  it("renders settings page when currentPage is settings", async () => {
    mockCurrentPage = "settings";
    render(<AIChatWidget {...defaultProps} />);
    await vi.waitFor(() => {
      expect(screen.getByTestId("settings")).toBeInTheDocument();
    });
  });

  it("calls fetchClouds on mount", async () => {
    render(<AIChatWidget {...defaultProps} />);
    await vi.waitFor(() => {
      expect(mockFetchClouds).toHaveBeenCalled();
    });
  });

  it("calls onMigrate callback", async () => {
    const onMigrate = vi.fn().mockResolvedValue(undefined);
    render(<AIChatWidget {...defaultProps} onMigrate={onMigrate} />);
    await vi.waitFor(() => {
      expect(onMigrate).toHaveBeenCalled();
    });
  });

  it("renders with hostToolGroups prop", async () => {
    const hostToolGroups = [
      { id: "test", name: "test", tools: [] },
    ] as unknown as Parameters<typeof AIChatWidget>[0]["hostToolGroups"];
    render(<AIChatWidget {...defaultProps} hostToolGroups={hostToolGroups} />);
    await vi.waitFor(() => {
      expect(screen.getByTestId("layout")).toBeInTheDocument();
    });
  });

  // The tool-approval dialog now lives in ChatPage (`<Thread />`), not the
  // widget shell — see Thread.test.tsx for its coverage.

  it("handles migration failure gracefully", async () => {
    const onMigrate = vi.fn().mockRejectedValue(new Error("migration error"));
    render(<AIChatWidget {...defaultProps} onMigrate={onMigrate} />);
    await vi.waitFor(() => {
      expect(onMigrate).toHaveBeenCalled();
    });
    await vi.waitFor(() => {
      expect(screen.getByTestId("layout")).toBeInTheDocument();
    });
  });

  describe("persistThreadSources", () => {
    const lastStoresConfig = () =>
      vi.mocked(createStores).mock.calls.at(-1)?.[0];

    it("keeps no memory of the sources unless asked", async () => {
      render(<AIChatWidget {...defaultProps} />);
      await vi.waitFor(() => expect(createStores).toHaveBeenCalled());
      expect(lastStoresConfig()?.threadSources).toBeUndefined();
    });

    it("keeps the sources in the host's settings, under the user it names", async () => {
      const data = new Map<string, string>();
      const settings = {
        get: (key: string) => data.get(key) ?? null,
        set: (key: string, value: string) => void data.set(key, value),
        remove: (key: string) => void data.delete(key),
      };
      render(
        <AIChatWidget
          {...defaultProps}
          settings={settings}
          persistThreadSources={{ scope: "u1" }}
        />
      );
      await vi.waitFor(() =>
        expect(lastStoresConfig()?.threadSources?.scope).toBe("u1")
      );
      const storage = lastStoresConfig()!.threadSources!.storage;
      storage.set("k", "v");
      expect(storage.get("k")).toBe("v");
      storage.remove("k");
      expect(data.size).toBe(0);
    });
  });

  describe("modelsSortScope", () => {
    const lastStoresConfig = () =>
      vi.mocked(createStores).mock.calls.at(-1)?.[0];

    it("keeps the AI Models order in settings, one for everyone by default", async () => {
      render(<AIChatWidget {...defaultProps} />);
      await vi.waitFor(() => expect(createStores).toHaveBeenCalled());
      expect(lastStoresConfig()?.modelsSort).toBeDefined();
      expect(lastStoresConfig()?.modelsSort?.scope).toBeUndefined();
    });

    it("keeps the order under the user it names", async () => {
      render(<AIChatWidget {...defaultProps} modelsSortScope="u1" />);
      await vi.waitFor(() =>
        expect(lastStoresConfig()?.modelsSort?.scope).toBe("u1")
      );
    });
  });

  describe("compaction", () => {
    it("does not rebuild the stores for a literal object with the same fields", async () => {
      const { rerender } = render(
        <AIChatWidget {...defaultProps} compaction={{ threshold: 0.7 }} />
      );
      await vi.waitFor(() => expect(createStores).toHaveBeenCalled());
      const built = vi.mocked(createStores).mock.calls.length;

      rerender(
        <AIChatWidget {...defaultProps} compaction={{ threshold: 0.7 }} />
      );
      expect(vi.mocked(createStores).mock.calls.length).toBe(built);

      rerender(
        <AIChatWidget {...defaultProps} compaction={{ threshold: 0.5 }} />
      );
      expect(vi.mocked(createStores).mock.calls.length).toBe(built + 1);
    });
  });
});
