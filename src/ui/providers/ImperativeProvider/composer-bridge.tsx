import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type ReactNode,
} from "react";

/**
 * Bridge between the imperative widget ref (lives at the widget root) and
 * the `Composer` (lives inside `AssistantRuntimeProvider`, where the
 * composer runtime is accessible). The composer registers its
 * implementations on mount and clears them on unmount; callers read them on
 * demand.
 */
export type ComposerBridge = {
  /** Replaces the draft. */
  setText: ((text: string) => void) | null;
  /**
   * Appends to the draft on its own line, keeping what the user already
   * typed, and focuses the input with the caret at the end.
   */
  insertText?: ((text: string) => void) | null;
};

type ComposerBridgeRef = { current: ComposerBridge };

const ComposerBridgeContext = createContext<ComposerBridgeRef | null>(null);

export const ComposerBridgeProvider = ({
  children,
  bridgeRef,
}: {
  children: ReactNode;
  bridgeRef?: ComposerBridgeRef;
}) => {
  const localRef = useRef<ComposerBridge>({ setText: null });
  const value = useMemo(() => bridgeRef ?? localRef, [bridgeRef]);
  return (
    <ComposerBridgeContext.Provider value={value}>
      {children}
    </ComposerBridgeContext.Provider>
  );
};

/**
 * Returns the shared bridge ref. Returns `null` if not wrapped in the
 * provider, so callers can no-op gracefully (e.g. tests).
 */
export const useComposerBridge = (): ComposerBridgeRef | null =>
  useContext(ComposerBridgeContext);
