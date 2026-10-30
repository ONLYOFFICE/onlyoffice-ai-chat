import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A controlled dropdown that opens only once its data is there. The click
 * on the trigger starts `ensure`; nothing changes on screen until it
 * settles, then the menu opens (a failed read opens it on what the store
 * holds). Clicks meanwhile are ignored, closing works at any time, and a
 * trigger whose data is already loaded opens at once.
 */
export function useGatedOpen(ensure: () => Promise<unknown>) {
  const [open, setOpen] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );

  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        pending.current = false;
        setOpen(false);
        return;
      }
      if (pending.current) return;
      pending.current = true;
      void Promise.resolve()
        .then(ensure)
        .catch(() => undefined)
        .then(() => {
          if (!mounted.current || !pending.current) return;
          pending.current = false;
          setOpen(true);
        });
    },
    [ensure]
  );

  return { open, onOpenChange };
}

export default useGatedOpen;
