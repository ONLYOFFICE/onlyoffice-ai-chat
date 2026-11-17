import { useEffect } from "react";
import { useI18n } from "../../providers/LocalesProvider";
import useEnsureTools from "../../hooks/useEnsureTools";
import { useStores } from "../../store/context";
import type { ToolPrefsScope } from "../../../shared/tool-prefs-scope";
import { Servers } from "./sub-components";

interface McpServersPageProps {
  hideHeader?: boolean;
  noPadding?: boolean;
  /**
   * Which disable list the page's toggles read and write. A host that
   * renders the page in its administrator settings passes `"tenant"` so a
   * switched-off tool is off for every user, not only for the
   * administrator; omitted, the page edits the viewer's own list.
   */
  toolPrefsScope?: ToolPrefsScope;
}

const McpServersPage = ({
  hideHeader,
  noPadding,
  toolPrefsScope,
}: McpServersPageProps) => {
  void noPadding;
  const { t } = useI18n();
  const { useServersStore } = useStores();
  const setToolPrefsScope = useServersStore((s) => s.setToolPrefsScope);
  // Declared before `useEnsureTools` so its effect runs first: the mount
  // fetch of the tool list then already reads the requested scope. Cleared
  // on unmount so the composer, which shares the store, stays on the
  // viewer's own list.
  useEffect(() => {
    setToolPrefsScope(toolPrefsScope);
    return () => setToolPrefsScope(undefined);
  }, [setToolPrefsScope, toolPrefsScope]);
  useEnsureTools();

  return (
    <div
      data-testid="mcp-servers-page"
      className="mcp-servers-page aui-root select-text flex min-h-full w-full px-[var(--mcp-servers-padding-x,0px)] py-[var(--mcp-servers-padding-y,0px)] [justify-content:var(--mcp-servers-justify,flex-start)] bg-[var(--layout-background-color)]"
    >
      <div className="w-full max-w-[var(--mcp-servers-max-width,560px)] min-w-0 select-none">
        {!hideHeader && (
          <h1 className="select-none font-bold text-[length:var(--mcp-servers-title-font-size,var(--fs-20,20px))] leading-[var(--mcp-servers-title-line-height,var(--lh-28,28px))] text-[var(--settings-header-color)] mb-[var(--mcp-servers-title-margin-bottom,24px)]">
            {t("MCPServers")}
          </h1>
        )}
        <Servers />
      </div>
    </div>
  );
};

export default McpServersPage;
