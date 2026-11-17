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
  goToChat: () => void;
  goToSettings: (tab?: SettingsTab) => void;
  requestSettingsTab: (tab: SettingsTab | null) => void;
  goToInitialSetup: () => void;
}

export function createRouterStore(): UseBoundStore<StoreApi<RouterStoreState>> {
  return create<RouterStoreState>((set) => ({
    currentPage: "chat",
    requestedSettingsTab: null,
    setCurrentPage: (page) =>
      set({ currentPage: page, requestedSettingsTab: null }),
    goToChat: () => set({ currentPage: "chat", requestedSettingsTab: null }),
    goToSettings: (tab) =>
      set({ currentPage: "settings", requestedSettingsTab: tab ?? null }),
    requestSettingsTab: (tab) => set({ requestedSettingsTab: tab }),
    goToInitialSetup: () =>
      set({ currentPage: "initial-setup", requestedSettingsTab: null }),
  }));
}
