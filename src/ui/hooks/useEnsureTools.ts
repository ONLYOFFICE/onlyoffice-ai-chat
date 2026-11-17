import { useEffect } from "react";
import { useStores } from "../store/context";
import { useToolsContext } from "../tools/context";

/**
 * Page-level hook that initialises MCP servers, syncs host tool
 * groups, and fetches the available tool list on mount. Subscribes
 * to `tools-changed` events on the bus for the duration of the
 * mount so toggles in other parts of the UI propagate.
 *
 * Re-fires on every mount — moving away from the page and back
 * triggers a fresh fetch.
 *
 * `toolsEntityId` points the listing and the toggles at another scope
 * than the bundle's entity — the chat page passes the round's context
 * scope, so the cards match the tools the round reaches. A change refetches.
 * Omitted, the page works on the bundle's entity.
 */
/**
 * Keeps the tools aggregator wired (host tool groups, the tools entity, the
 * `tools-changed` bus). Without `lazy` it also reads the servers and tools
 * on mount; with it they are read by `ensureServers` when the first round,
 * the attachments menu or the permissions row needs them.
 */
const useEnsureTools = (options?: {
  toolsEntityId?: string;
  lazy?: boolean;
}) => {
  const { useServersStore } = useStores();
  const initServers = useServersStore((s) => s.initServers);
  const getTools = useServersStore((s) => s.getTools);
  const setToolsEntityId = useServersStore((s) => s.setToolsEntityId);
  const { servers, hostToolGroups, eventBus } = useToolsContext();
  const toolsEntityId = options?.toolsEntityId;
  const lazy = options?.lazy ?? false;

  useEffect(() => {
    servers.hostToolSource.setGroups(hostToolGroups);
  }, [servers, hostToolGroups]);

  useEffect(() => {
    setToolsEntityId(toolsEntityId);
    if (lazy) return;
    initServers();
    getTools();
  }, [initServers, getTools, setToolsEntityId, toolsEntityId, lazy]);

  useEffect(() => {
    const handler = () => {
      getTools();
    };
    eventBus.on("tools-changed", handler);
    return () => {
      eventBus.off("tools-changed", handler);
    };
  }, [getTools, eventBus]);
};

export default useEnsureTools;
