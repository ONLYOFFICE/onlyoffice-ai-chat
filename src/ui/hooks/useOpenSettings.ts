import { useCallback } from "react";
import { useWidgetConfig } from "../../widget-config";
import { useStores } from "../store/context";
import type { SettingsTab } from "../store";

/**
 * Opens the settings from inside the widget, wherever they live.
 *
 * A host that sets `onSettingsClick` owns the settings (they may live in
 * another window), so it gets the call with the tab as its argument. The tab
 * is also left in the router for a `<Settings />` the host renders on the
 * same stores, and a `setCurrentPage("settings")` the host makes inside the
 * callback opens the widget's page on it (see `requestSettingsTabFor`); if
 * nothing consumes it, the next router navigation drops it. An open without
 * a tab drops a pending request itself — otherwise a tab asked for earlier
 * and never consumed would redirect this plain open. Without the callback,
 * the router opens the widget's own settings page.
 *
 * @returns A function that opens the settings, on `tab` when given.
 * @see RouterStoreState.requestSettingsTab
 */
const useOpenSettings = () => {
  const { useRouter } = useStores();
  const { onSettingsClick } = useWidgetConfig();
  const goToSettings = useRouter((s) => s.goToSettings);
  const requestSettingsTabFor = useRouter((s) => s.requestSettingsTabFor);

  return useCallback(
    (tab?: SettingsTab) => {
      if (!onSettingsClick) {
        goToSettings(tab);
        return;
      }
      requestSettingsTabFor(tab ?? null, () => onSettingsClick(tab));
    },
    [onSettingsClick, goToSettings, requestSettingsTabFor]
  );
};

export { useOpenSettings };
