import { create, type StoreApi, type UseBoundStore } from "zustand";

/**
 * Union of navigable page identifiers within the AI chat widget.
 */
export type Page = "chat" | "settings" | "initial-setup" | "history";

/**
 * Tabs of the settings page that can be requested on navigation.
 */
export type SettingsTab =
  | "ai-settings"
  | "model-assignment"
  | "mcp-servers"
  | "web-search";

/**
 * Zustand state for in-widget page navigation.
 *
 * Provides the current page and convenience methods for navigating
 * between the chat view, settings panel, initial setup wizard, and
 * conversation history.
 */
export interface RouterStoreState {
  currentPage: Page;
  /**
   * Tab the settings page should switch to next. Set by
   * `goToSettings(tab)` or `requestSettingsTab(tab)` and cleared by the
   * settings page once applied. Every other navigation resets it, so a
   * request nobody consumed (e.g. the host opened its own settings panel)
   * can't redirect a later, unrelated settings open.
   */
  requestedSettingsTab: SettingsTab | null;
  setCurrentPage: (page: Page) => void;
  /**
   * Shows the history once its list is there: the page does not change
   * until the threads have been read, so nothing is drawn half-empty. A
   * failed read still opens it (the store keeps its last list).
   */
  openHistory: () => Promise<void>;
  goToChat: () => void;
  /**
   * Opens the settings page.
   *
   * @param tab - Tab to open it on; omitted, the page opens on its default.
   * @see RouterStoreState.requestedSettingsTab
   */
  goToSettings: (tab?: SettingsTab) => void;
  /**
   * Sets {@link RouterStoreState.requestedSettingsTab} without navigating.
   * Used when a host's `onSettingsClick` owns the navigation: a
   * `<Settings />` the host renders on the same stores still opens on the
   * requested tab. The settings page calls it with `null` once applied.
   *
   * @param tab - Tab to request, or `null` to drop a pending request.
   */
  requestSettingsTab: (tab: SettingsTab | null) => void;
  goToInitialSetup: () => void;
}

export function createRouterStore(deps?: {
  /** Reads what the history shows; `openHistory` waits for it. */
  beforeHistory?: () => Promise<void>;
}): UseBoundStore<StoreApi<RouterStoreState>> {
  return create<RouterStoreState>((set) => ({
    currentPage: "chat",
    requestedSettingsTab: null,
    setCurrentPage: (page) =>
      set({ currentPage: page, requestedSettingsTab: null }),
    openHistory: async () => {
      try {
        await deps?.beforeHistory?.();
      } finally {
        set({ currentPage: "history", requestedSettingsTab: null });
      }
    },
    goToChat: () => set({ currentPage: "chat", requestedSettingsTab: null }),
    goToSettings: (tab) =>
      set({ currentPage: "settings", requestedSettingsTab: tab ?? null }),
    requestSettingsTab: (tab) => set({ requestedSettingsTab: tab }),
    goToInitialSetup: () =>
      set({ currentPage: "initial-setup", requestedSettingsTab: null }),
  }));
}
