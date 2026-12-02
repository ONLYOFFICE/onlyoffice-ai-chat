// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRouterStore } from "../../../store/create-router-store";

const mockSetMcpConfigDirty = vi.fn();
// Toggled per-test to simulate unsaved MCP edits.
let mcpConfigDirty = true;
let mockRouter = createRouterStore();
// The profiles store as the page reads it; tests swap it to unload profiles.
let profilesState: { profiles: { id: string }[]; profilesLoaded: boolean } = {
  profiles: [{ id: "p1" }],
  profilesLoaded: true,
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../../hooks/useDirection", () => ({
  useDirection: () => ({ isRTL: false, direction: "ltr" }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useProfilesStore: (selector?: (s: unknown) => unknown) => {
      return selector ? selector(profilesState) : profilesState;
    },
    useServersStore: (selector?: (s: unknown) => unknown) => {
      const state = {
        mcpConfigDirty,
        setMcpConfigDirty: mockSetMcpConfigDirty,
        setToolPrefsScope: () => {},
      };
      return selector ? selector(state) : state;
    },
    useRouter: (...args: Parameters<typeof mockRouter>) => mockRouter(...args),
  }),
}));

vi.mock("../../ai-models/sub-components", () => ({
  Models: () => <div data-testid="models" />,
}));

vi.mock("../../model-assignment/sub-components", () => ({
  ModelAssignment: () => <div data-testid="model-assignment" />,
}));

vi.mock("../../mcp-servers/sub-components", () => ({
  Servers: () => <div data-testid="servers" />,
}));

vi.mock("../../web-search/sub-components", () => ({
  WebSearch: () => <div data-testid="web-search" />,
}));

vi.mock("../../../hooks/useEnsureProfiles", () => ({
  default: () => {},
}));
vi.mock("../../../hooks/useEnsureTools", () => ({
  default: () => {},
}));

import Settings from "../index";
import { WidgetConfigProvider } from "../../../../widget-config";

describe("SettingsPage", () => {
  beforeEach(() => {
    mockRouter = createRouterStore();
    profilesState = { profiles: [{ id: "p1" }], profilesLoaded: true };
  });

  it("renders settings header", () => {
    render(<Settings />);
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("renders all 4 tab labels", () => {
    render(<Settings />);
    // tab triggers use role="tab"; the AI Models page also renders an h1 with
    // the same text ("AIModels"), so disambiguate by role here.
    expect(screen.getByRole("tab", { name: "AIModels" })).toBeInTheDocument();
    expect(screen.getByText("ModelAssignment")).toBeInTheDocument();
    expect(screen.getByText("MCPServers")).toBeInTheDocument();
    expect(screen.getByText("WebSearch")).toBeInTheDocument();
  });

  it("shows AI Models content by default", () => {
    render(<Settings />);
    expect(screen.getByTestId("models")).toBeInTheDocument();
  });

  describe("requested tab", () => {
    it("opens on the tab requested before mount and clears the request", () => {
      mockRouter.getState().goToSettings("web-search");
      render(<Settings />);
      expect(screen.getByTestId("web-search")).toBeInTheDocument();
      expect(mockRouter.getState().requestedSettingsTab).toBeNull();
    });

    it("waits with a tab that is off until the profiles are read", () => {
      profilesState = { profiles: [], profilesLoaded: false };
      mockRouter.getState().goToSettings("web-search");
      const { rerender } = render(<Settings />);
      // The tab is off without a profile: not opened, the request kept.
      expect(screen.getByTestId("models")).toBeInTheDocument();
      expect(mockRouter.getState().requestedSettingsTab).toBe("web-search");

      profilesState = { profiles: [{ id: "p1" }], profilesLoaded: true };
      rerender(<Settings />);
      expect(screen.getByTestId("web-search")).toBeInTheDocument();
      expect(mockRouter.getState().requestedSettingsTab).toBeNull();
    });

    it("drops a request for a tab that stays off", () => {
      profilesState = { profiles: [], profilesLoaded: true };
      mockRouter.getState().goToSettings("web-search");
      render(<Settings />);
      expect(screen.getByTestId("models")).toBeInTheDocument();
      expect(screen.queryByTestId("web-search")).toBeNull();
      expect(mockRouter.getState().requestedSettingsTab).toBeNull();
    });

    it("switches to a tab requested while open", async () => {
      mcpConfigDirty = false;
      render(<Settings />);
      expect(screen.getByTestId("models")).toBeInTheDocument();

      act(() => {
        mockRouter.getState().requestSettingsTab("web-search");
      });

      await waitFor(() =>
        expect(screen.getByTestId("web-search")).toBeInTheDocument()
      );
      expect(mockRouter.getState().requestedSettingsTab).toBeNull();
    });
  });

  describe("leaving the MCP tab with unsaved changes", () => {
    it("stays on the MCP tab when discard is declined", async () => {
      mcpConfigDirty = true;
      const user = userEvent.setup();
      const onDiscardMcpChanges = vi.fn().mockResolvedValue(false);
      render(
        <WidgetConfigProvider config={{ onDiscardMcpChanges }}>
          <Settings />
        </WidgetConfigProvider>
      );

      await user.click(screen.getByRole("tab", { name: "MCPServers" }));
      await waitFor(() =>
        expect(screen.getByTestId("servers")).toBeInTheDocument()
      );

      await user.click(screen.getByRole("tab", { name: "WebSearch" }));

      await waitFor(() => expect(onDiscardMcpChanges).toHaveBeenCalled());
      // Still on MCP — navigation was cancelled.
      expect(screen.getByTestId("servers")).toBeInTheDocument();
      expect(screen.queryByTestId("web-search")).not.toBeInTheDocument();
    });

    it("leaves the MCP tab when discard is confirmed", async () => {
      mcpConfigDirty = true;
      const user = userEvent.setup();
      const onDiscardMcpChanges = vi.fn().mockResolvedValue(true);
      render(
        <WidgetConfigProvider config={{ onDiscardMcpChanges }}>
          <Settings />
        </WidgetConfigProvider>
      );

      await user.click(screen.getByRole("tab", { name: "MCPServers" }));
      await user.click(screen.getByRole("tab", { name: "WebSearch" }));

      await waitFor(() => expect(onDiscardMcpChanges).toHaveBeenCalled());
      await waitFor(() =>
        expect(screen.getByTestId("web-search")).toBeInTheDocument()
      );
    });

    it("does not prompt when the config is not dirty", async () => {
      mcpConfigDirty = false;
      const user = userEvent.setup();
      const onDiscardMcpChanges = vi.fn().mockResolvedValue(false);
      render(
        <WidgetConfigProvider config={{ onDiscardMcpChanges }}>
          <Settings />
        </WidgetConfigProvider>
      );

      await user.click(screen.getByRole("tab", { name: "MCPServers" }));
      await user.click(screen.getByRole("tab", { name: "WebSearch" }));

      await waitFor(() =>
        expect(screen.getByTestId("web-search")).toBeInTheDocument()
      );
      expect(onDiscardMcpChanges).not.toHaveBeenCalled();
    });
  });
});
