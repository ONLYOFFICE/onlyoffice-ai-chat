import { describe, expect, it, vi } from "vitest";
import { createRouterStore } from "../create-router-store";

describe("createRouterStore", () => {
  it("starts on chat page", () => {
    const store = createRouterStore();
    expect(store.getState().currentPage).toBe("chat");
  });

  describe("setCurrentPage", () => {
    it("navigates to settings", () => {
      const store = createRouterStore();
      store.getState().setCurrentPage("settings");
      expect(store.getState().currentPage).toBe("settings");
    });

    it("navigates to initial-setup", () => {
      const store = createRouterStore();
      store.getState().setCurrentPage("initial-setup");
      expect(store.getState().currentPage).toBe("initial-setup");
    });

    it("navigates to history", () => {
      const store = createRouterStore();
      store.getState().setCurrentPage("history");
      expect(store.getState().currentPage).toBe("history");
    });
  });

  describe("goToChat", () => {
    it("returns to chat page", () => {
      const store = createRouterStore();
      store.getState().setCurrentPage("settings");
      store.getState().goToChat();
      expect(store.getState().currentPage).toBe("chat");
    });
  });

  describe("goToSettings", () => {
    it("navigates to settings", () => {
      const store = createRouterStore();
      store.getState().goToSettings();
      expect(store.getState().currentPage).toBe("settings");
    });
  });

  describe("goToInitialSetup", () => {
    it("navigates to initial-setup", () => {
      const store = createRouterStore();
      store.getState().goToInitialSetup();
      expect(store.getState().currentPage).toBe("initial-setup");
    });
  });

  describe("openHistory", () => {
    it("waits for beforeHistory before showing the page", async () => {
      let release!: () => void;
      const beforeHistory = vi.fn(
        () =>
          new Promise<void>((r) => {
            release = r;
          })
      );
      const store = createRouterStore({ beforeHistory });

      const opening = store.getState().openHistory();
      expect(beforeHistory).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      // Nothing is drawn half-empty: the page holds until the read is done.
      expect(store.getState().currentPage).toBe("chat");

      release();
      await opening;
      expect(store.getState().currentPage).toBe("history");
    });

    it("still opens when the read fails", async () => {
      const beforeHistory = vi.fn().mockRejectedValue(new Error("offline"));
      const store = createRouterStore({ beforeHistory });
      await expect(store.getState().openHistory()).rejects.toThrow("offline");
      expect(store.getState().currentPage).toBe("history");
    });

    it("opens at once without a beforeHistory hook", async () => {
      const store = createRouterStore();
      await store.getState().openHistory();
      expect(store.getState().currentPage).toBe("history");
    });
  });
});
