import * as ToastPrimitive from "@radix-ui/react-toast";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  type ToastMeta,
  useOptionalPlatform,
} from "../../../providers/PlatformProvider";
import { useOptionalTheme } from "../../../providers/ThemeProvider";
import { ToastContent } from "./ToastContent";

import "../Toast.css";

/** How long a toast stays up before it closes itself. */
export const DEFAULT_TOAST_DURATION = 3000;

type ToastPosition = NonNullable<ShowToastOptions["position"]>;

type ToastItem = {
  id: number;
  title: ReactNode;
  heading?: string;
  duration: number;
  position: ToastPosition;
  open: boolean;
};

export type ShowToastOptions = {
  /** Milliseconds the toast stays up. Defaults to {@link DEFAULT_TOAST_DURATION}. */
  duration?: number;
  /** Bold line shown above `title`, for two-line toasts. */
  heading?: string;
  /**
   * Which stack the toast joins. `"bottom"` (the default) sits just above the
   * composer; `"top"` suits pages without one, such as web-search settings,
   * where a bottom toast would float over an empty pane. See
   * `--toast-viewport-top` / `--toast-viewport-bottom`.
   */
  position?: "top" | "bottom";
};

type ToastContextValue = {
  /** Queue a toast. Returns its id so a caller can dismiss it early. */
  showToast: (title: ReactNode, options?: ShowToastOptions) => number;
  /** Close a toast before its duration elapses. */
  dismissToast: (id: number) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export type ToastProviderProps = {
  children: ReactNode;
  /** Default lifetime for toasts queued without an explicit duration. */
  duration?: number;
  /**
   * Replaces the classes of the bottom stack, the one toasts join by default.
   * The editors' chat is a narrow panel, so it sits bottom-centre just above
   * the composer — see `--toast-viewport-*`. The `position: "top"` stack is
   * placed by `--toast-viewport-top` alone.
   */
  className?: string;
};

const VIEWPORT_BASE_CLASS =
  "aui-toast-viewport fixed z-[9999] flex flex-col items-center gap-[8px] m-0 list-none outline-none left-[var(--toast-viewport-inline,16px)] right-[var(--toast-viewport-inline,16px)]";

const VIEWPORT_POSITION_CLASS: Record<ToastPosition, string> = {
  top: "top-[var(--toast-viewport-top,16px)]",
  bottom: "bottom-[var(--toast-viewport-bottom,96px)]",
};

/**
 * Hosts the toast stack for everything below it.
 *
 * Nesting is a no-op: when a provider is already mounted above, this renders
 * `children` and nothing else, so the outer stack stays the single viewport.
 * That lets both `AIChatWidget` and `ChatPage` mount one unconditionally — a
 * host assembling its own tree out of the exported pages still gets toasts,
 * without the two paths producing two competing viewports.
 */
const ToastProvider = ({ children, ...props }: ToastProviderProps) => {
  const existing = useContext(ToastContext);
  if (existing) return <>{children}</>;
  return <ToastProviderImpl {...props}>{children}</ToastProviderImpl>;
};

const ToastProviderImpl = ({
  children,
  duration = DEFAULT_TOAST_DURATION,
  className,
}: ToastProviderProps) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const portalContainer = useOptionalTheme()?.portalContainer ?? null;

  const dismissToast = useCallback((id: number) => {
    setToasts((current) =>
      current.map((toast) =>
        toast.id === id ? { ...toast, open: false } : toast
      )
    );
  }, []);

  const showToast = useCallback(
    (title: ReactNode, options?: ShowToastOptions) => {
      const id = nextId.current++;
      setToasts((current) => [
        ...current,
        {
          id,
          title,
          heading: options?.heading,
          duration: options?.duration ?? duration,
          position: options?.position ?? "bottom",
          open: true,
        },
      ]);
      return id;
    },
    [duration]
  );

  // Radix animates the close, so the item is only dropped once the exit
  // animation has finished — removing it on `onOpenChange(false)` would cut
  // the fade off mid-way.
  const removeToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const value = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast]
  );

  const renderToasts = (position: ToastPosition) =>
    toasts
      .filter((toast) => toast.position === position)
      .map((toast) => (
        <ToastContent
          key={toast.id}
          title={toast.title}
          heading={toast.heading}
          duration={toast.duration}
          open={toast.open}
          onOpenChange={(open) => {
            if (!open) dismissToast(toast.id);
          }}
          onAnimationEnd={() => {
            if (!toast.open) removeToast(toast.id);
          }}
        />
      ));

  // The stack must live *inside* an `.aui-root`: the scoped preflight and the
  // `--fs-*` / `--lh-*` typography tokens are defined on that class, so a
  // viewport rendered as its sibling gets neither. `ThemeProvider` keeps a
  // dedicated `.aui-root` container for exactly this — dialogs, dropdowns and
  // tooltips already portal into it.
  //
  // Falls back to rendering in-tree when no theme container is mounted yet
  // (first render) or when the provider is used standalone in a host's own
  // tree — a toast is never worth dropping outright.
  const renderViewport = (
    position: ToastPosition,
    viewportClassName: string
  ) => {
    const viewport = (
      <ToastPrimitive.Viewport
        className={viewportClassName}
        data-toast-position={position}
        data-testid={`toast-viewport-${position}`}
        // The stack is an announcement, not a landmark the user tabs into;
        // Radix's default F8 hotkey would steal a key the editors use.
        hotkey={[]}
      />
    );
    return portalContainer ? createPortal(viewport, portalContainer) : viewport;
  };

  // A Radix provider owns exactly one viewport, so each position gets its own.
  // `children` stay under the bottom one, as before the split, so a host
  // rendering `ToastContent` directly still lands in the default stack.
  return (
    <ToastContext.Provider value={value}>
      <ToastPrimitive.Provider duration={duration} swipeDirection="down">
        {children}
        {renderToasts("bottom")}
        {renderViewport(
          "bottom",
          className ??
            `${VIEWPORT_BASE_CLASS} ${VIEWPORT_POSITION_CLASS.bottom}`
        )}
      </ToastPrimitive.Provider>
      <ToastPrimitive.Provider duration={duration} swipeDirection="up">
        {renderToasts("top")}
        {renderViewport(
          "top",
          `${VIEWPORT_BASE_CLASS} ${VIEWPORT_POSITION_CLASS.top}`
        )}
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
};

/**
 * Queue a toast from anywhere under a {@link ToastProvider}.
 *
 * A host that supplies `PlatformAdapter.showToast` gets the toast instead of
 * the built-in stack, so its own notification system (and positioning) wins.
 * Delegation lives here rather than at the call-sites so every toast the chat
 * raises routes the same way.
 *
 * Returns no-ops when no provider is mounted, so a host embedding a single
 * page without the widget shell doesn't crash on a toast it never wanted.
 */
const useToast = (): ToastContextValue => {
  const context = useContext(ToastContext);
  const hostToast = useOptionalPlatform()?.showToast;

  return useMemo(() => {
    const fallback: ToastContextValue = context ?? {
      showToast: () => -1,
      dismissToast: () => undefined,
    };
    if (!hostToast) return fallback;

    return {
      showToast: (title, options) => {
        // The host slot takes a plain string. Marked-up titles can't survive
        // that, so they stay with the built-in stack rather than being
        // stringified into `[object Object]`.
        if (typeof title !== "string") return fallback.showToast(title, options);
        // Only the parts actually set are passed, so a plain toast still
        // reaches the host as a single argument.
        const meta: ToastMeta = {};
        if (options?.heading) meta.heading = options.heading;
        if (options?.position) meta.position = options.position;
        if (Object.keys(meta).length > 0) hostToast(title, meta);
        else hostToast(title);
        // Nothing local to dismiss — the host owns the toast's lifetime.
        return -1;
      },
      dismissToast: () => undefined,
    };
  }, [context, hostToast]);
};

export { ToastProvider, useToast };
