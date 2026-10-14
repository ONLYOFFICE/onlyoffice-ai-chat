import { useWidgetConfig } from "../../widget-config";
import { useStores } from "../store/context";

/**
 * The context scope the next round runs in. Where the host asks for it, a
 * connected room *is* the round's context: its tools, allow-always
 * preferences and assignment fallback take over from the configured scope,
 * while the thread stays where the user is (`entityId`). Elsewhere (the
 * desktop editors) the room id would only point local storage at a scope it
 * has never heard of, so the room contributes its skills and nothing else.
 * Disconnecting hands the scope back to the host's value either way.
 *
 * `undefined` means the round falls back to the widget's `entityId`.
 */
const useRoundContextEntityId = (): string | undefined => {
  const { useCloudsStore } = useStores();
  const { contextEntityId, contextRoomScopesRounds } = useWidgetConfig();
  const selectedContextFolder = useCloudsStore((s) => s.selectedContextFolder);
  return contextRoomScopesRounds && selectedContextFolder
    ? selectedContextFolder.room.id
    : contextEntityId;
};

export default useRoundContextEntityId;
