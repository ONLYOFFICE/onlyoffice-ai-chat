import { useLayoutEffect } from "react";
import { useWidgetConfig } from "../../widget-config";
import { useStores } from "../store/context";
import type { ThreadSourceList } from "../store/create-clouds-store";

const LISTS: ThreadSourceList[] = [
  "skillSets",
  "knowledgeBases",
  "dataSources",
];

/**
 * Hands `WidgetConfig.hostOwnedSources` to the clouds store, where the
 * per-conversation memory of sources reads it when a conversation opens.
 * A layout effect, so the store has it before anything the user does.
 */
const useHostOwnedSources = () => {
  const { useCloudsStore } = useStores();
  const { hostOwnedSources } = useWidgetConfig();
  // The lists in a fixed order: a new array with the same lists is no change.
  const key = LISTS.filter((list) => hostOwnedSources?.includes(list)).join();
  useLayoutEffect(() => {
    useCloudsStore
      .getState()
      .setHostOwnedSources(
        key ? LISTS.filter((list) => key.split(",").includes(list)) : []
      );
  }, [key, useCloudsStore]);
};

export default useHostOwnedSources;
