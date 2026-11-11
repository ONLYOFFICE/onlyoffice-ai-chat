import { describe, expect, it } from "vitest";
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
});
