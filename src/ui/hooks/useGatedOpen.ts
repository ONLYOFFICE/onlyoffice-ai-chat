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
  // The open request still waiting on `ensure`, by id: a close forgets it,
  // so a late answer to a request made before a close-and-reopen cannot
  // open the menu ahead of the reopen's own `ensure`.
  const pending = useRef<number | null>(null);
  const lastRequest = useRef(0);
  // Set in the effect body as well as cleared in its cleanup: StrictMode
  // and Fast Refresh run setup -> cleanup -> setup on the same ref.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        pending.current = null;
        setOpen(false);
        return;
      }
      if (pending.current !== null) return;
      const request = ++lastRequest.current;
      pending.current = request;
      void Promise.resolve()
        .then(ensure)
        .catch(() => undefined)
        .then(() => {
          if (!mounted.current || pending.current !== request) return;
          pending.current = null;
          setOpen(true);
        });
    },
    [ensure]
  );

  return { open, onOpenChange };
}

export default useGatedOpen;
