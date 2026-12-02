import { ThreadPrimitive } from "@assistant-ui/react";
import type { RefObject } from "react";
import { Icon } from "../../../components/icon";
import { useI18n } from "../../../providers/LocalesProvider";
import { useContentBelow } from "./useContentBelow";

export type ScrollToBottomButtonProps = {
  /** The message viewport — the scroll container the button scrolls. */
  viewportRef: RefObject<HTMLDivElement | null>;
};

/**
 * The floating "scroll to bottom" button. It sticks to the bottom of the
 * scroll viewport and fades out (`disabled:`) while there is nothing to
 * scroll to: the primitive disables it when the runtime takes the reader to
 * be at the end of the thread, and so does this component when the viewport
 * shows the thread to within a few pixels of its end (`useContentBelow`),
 * which the runtime's one-pixel test misses on a zoomed page.
 *
 * Rendered next to the viewport, after it, so the viewport is mounted when
 * its effects run.
 */
export const ScrollToBottomButton = ({ viewportRef }: ScrollToBottomButtonProps) => {
  const { t } = useI18n();
  const hasContentBelow = useContentBelow(viewportRef);

  return (
    <div className="scroll-to-bottom pointer-events-none absolute inset-x-0 z-10 mx-auto flex w-full max-w-[var(--thread-max-width)] justify-end">
      <ThreadPrimitive.ScrollToBottom asChild>
        <button
          type="button"
          aria-label={t("ScrollToBottom")}
          data-testid="scroll-to-bottom-button"
          className="scroll-to-bottom-btn pointer-events-auto m-0 box-border flex items-center justify-center border p-0 leading-none transition-opacity duration-150 disabled:pointer-events-none disabled:opacity-0"
          // Only ever adds the disabled state: a `disabled={false}` here would
          // override the primitive's own.
          {...(hasContentBelow ? {} : { disabled: true })}
        >
          <Icon
            name="dropdown-toggle"
            color="var(--icon-normal)"
            width={16}
            height={24}
            isStroke
          />
        </button>
      </ThreadPrimitive.ScrollToBottom>
    </div>
  );
};
