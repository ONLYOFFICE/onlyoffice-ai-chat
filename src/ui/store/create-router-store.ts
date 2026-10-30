import { create, type StoreApi, type UseBoundStore } from "zustand";

/**
 * Union of navigable page identifiers within the AI chat widget.
 */
export type Page = "chat" | "settings" | "initial-setup" | "history";

/**
 * Zustand state for in-widget page navigation.
 *
 * Provides the current page and convenience methods for navigating
 * between the chat view, settings panel, initial setup wizard, and
 * conversation history.
 */
export interface RouterStoreState {
  currentPage: Page;
  setCurrentPage: (page: Page) => void;
  /**
   * Shows the history once its list is there: the page does not change
   * until the threads have been read, so nothing is drawn half-empty. A
   * failed read still opens it (the store keeps its last list).
   */
  openHistory: () => Promise<void>;
  goToChat: () => void;
  goToSettings: () => void;
  goToInitialSetup: () => void;
}

export function createRouterStore(deps?: {
  /** Reads what the history shows; `openHistory` waits for it. */
  beforeHistory?: () => Promise<void>;
}): UseBoundStore<StoreApi<RouterStoreState>> {
  return create<RouterStoreState>((set) => ({
    currentPage: "chat",
    setCurrentPage: (page) => set({ currentPage: page }),
    openHistory: async () => {
      try {
        await deps?.beforeHistory?.();
      } finally {
        set({ currentPage: "history" });
      }
    },
    goToChat: () => set({ currentPage: "chat" }),
    goToSettings: () => set({ currentPage: "settings" }),
    goToInitialSetup: () => set({ currentPage: "initial-setup" }),
  }));
}
