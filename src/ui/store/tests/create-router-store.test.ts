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
      expect(store.getState().requestedSettingsTab).toBeNull();
    });

    it("requests the given settings tab", () => {
      const store = createRouterStore();
      store.getState().goToSettings("web-search");
      expect(store.getState().currentPage).toBe("settings");
      expect(store.getState().requestedSettingsTab).toBe("web-search");
    });

    it("drops a stale tab request when called without a tab", () => {
      const store = createRouterStore();
      store.getState().requestSettingsTab("web-search");
      store.getState().goToSettings();
      expect(store.getState().requestedSettingsTab).toBeNull();
    });
  });

  it.each([
    [
      "setCurrentPage",
      (s: ReturnType<typeof createRouterStore>) =>
        s.getState().setCurrentPage("settings"),
    ],
    [
      "goToChat",
      (s: ReturnType<typeof createRouterStore>) => s.getState().goToChat(),
    ],
    [
      "goToInitialSetup",
      (s: ReturnType<typeof createRouterStore>) =>
        s.getState().goToInitialSetup(),
    ],
  ])("%s drops a stale tab request", (_name, navigate) => {
    const store = createRouterStore();
    store.getState().requestSettingsTab("web-search");
    navigate(store);
    expect(store.getState().requestedSettingsTab).toBeNull();
  });

  describe("requestSettingsTabFor", () => {
    it("keeps the tab for the settings navigation made inside the open", () => {
      // A host's onSettingsClick doing what the default click does.
      const store = createRouterStore();
      store
        .getState()
        .requestSettingsTabFor("web-search", () =>
          store.getState().setCurrentPage("settings")
        );
      expect(store.getState().currentPage).toBe("settings");
      expect(store.getState().requestedSettingsTab).toBe("web-search");
    });

    it("leaves the request for a later consumer, but not for a later settings open", () => {
      // The host opened a panel of its own and never navigated.
      const store = createRouterStore();
      store.getState().requestSettingsTabFor("web-search", () => undefined);
      expect(store.getState().requestedSettingsTab).toBe("web-search");
      store.getState().setCurrentPage("settings");
      expect(store.getState().requestedSettingsTab).toBeNull();
    });

    it("drops the request on any other page the open goes to", () => {
      const store = createRouterStore();
      store
        .getState()
        .requestSettingsTabFor("web-search", () =>
          store.getState().setCurrentPage("history")
        );
      expect(store.getState().requestedSettingsTab).toBeNull();
    });

    it("ends the hold when the open throws", () => {
      const store = createRouterStore();
      expect(() =>
        store.getState().requestSettingsTabFor("web-search", () => {
          throw new Error("host failed");
        })
      ).toThrow("host failed");
      store.getState().setCurrentPage("settings");
      expect(store.getState().requestedSettingsTab).toBeNull();
    });
  });

  describe("requestSettingsTab", () => {
    it("sets and clears the requested tab", () => {
      const store = createRouterStore();
      store.getState().requestSettingsTab("mcp-servers");
      expect(store.getState().requestedSettingsTab).toBe("mcp-servers");
      store.getState().requestSettingsTab(null);
      expect(store.getState().requestedSettingsTab).toBeNull();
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
