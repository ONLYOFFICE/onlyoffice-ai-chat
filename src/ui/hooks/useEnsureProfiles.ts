import { useEffect } from "react";
import { useStores } from "../store/context";

/**
 * Reads the current chat model on mount (`init`). With `full` the whole
 * profile catalogue follows, for the pages that list or edit profiles; the
 * chat leaves that to its model picker, which loads it when opened.
 */
const useEnsureProfiles = (options?: { full?: boolean }) => {
  const { useProfilesStore } = useStores();
  const init = useProfilesStore((s) => s.init);
  const ensureProfiles = useProfilesStore((s) => s.ensureProfiles);
  const full = options?.full ?? false;

  useEffect(() => {
    void init().then(() => (full ? ensureProfiles() : undefined));
  }, [init, ensureProfiles, full]);
};

export default useEnsureProfiles;
