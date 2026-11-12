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
 * A folder connected as context through the host's picker is the most
 * specific scope of all and wins over the rooms; it is gated the same way,
 * since its id means as little to a remote-cloud host as a room's. Several
 * rooms or folders, one scope: the first connected one is the round's.
 *
 * `undefined` means the round falls back to the widget's `entityId`.
 */
const useRoundContextEntityId = (): string | undefined => {
  const { useCloudsStore } = useStores();
  const { contextEntityId, contextRoomScopesRounds } = useWidgetConfig();
  const selectedFolderContext = useCloudsStore((s) => s.selectedFolderContext);
  const firstContextRoomId = useCloudsStore(
    (s) => s.selectedContextFolders[0]?.room.id
  );
  if (!contextRoomScopesRounds) return contextEntityId;
  if (selectedFolderContext) return selectedFolderContext.room.id;
  return firstContextRoomId ?? contextEntityId;
};

export default useRoundContextEntityId;
