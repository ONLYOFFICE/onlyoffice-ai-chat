import * as DialogPrimitive from "@radix-ui/react-dialog";
import type React from "react";
import { cn } from "../../../shared/utils";
import { useWidgetConfig } from "../../../widget-config";
import { useI18n } from "../../providers/LocalesProvider";
import { DialogPortal } from "../dialog";
import { IconButton } from "../icon-button";

type ImageViewerProps = {
  /** Image URL or data URL to show. */
  src: string;
  /** Attachment file name; announced as the dialog title. */
  title?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Full-size lightbox for an attached image: the picture is centred on a
 * dark backdrop and scaled down (never up) to fit. Clicking anywhere but
 * the picture, the close button or Escape dismisses it.
 *
 * Covers the viewport, or only the portal container when the widget is
 * configured with `isDialogFullscreen` — same rule as `DialogContent`, so
 * an embedded widget never paints over its host page.
 *
 * Render it outside any tooltip trigger: React bubbles events from a
 * portal through the component tree, so a pointer move over the viewer
 * would otherwise reach the trigger and pop its tooltip on top.
 */
const ImageViewer = ({ src, title, open, onOpenChange }: ImageViewerProps) => {
  const { t, isRTL } = useI18n();
  const { isDialogFullscreen } = useWidgetConfig();
  const position = isDialogFullscreen ? "absolute inset-0" : "fixed inset-0";

  const close = () => onOpenChange(false);

  // Same portal-bubbling reason as above: the composer focuses its input on
  // any click inside it, which would steal focus from the closing viewer.
  const stopPropagation = (event: React.SyntheticEvent) =>
    event.stopPropagation();

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogPrimitive.Overlay
          data-slot="image-viewer-overlay"
          className={cn(
            position,
            "bg-[var(--image-viewer-overlay-background)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          )}
          style={{ zIndex: 400 }}
        />
        <DialogPrimitive.Content
          data-slot="image-viewer-content"
          data-testid="image-viewer"
          dir={isRTL ? "rtl" : "ltr"}
          aria-describedby={undefined}
          className={cn(
            position,
            "box-border flex items-center justify-center p-[48px] outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95"
          )}
          style={{ zIndex: 400 }}
          onClick={(event) => {
            stopPropagation(event);
            close();
          }}
        >
          <DialogPrimitive.Title className="sr-only">
            {title || t("ImagePreview")}
          </DialogPrimitive.Title>
          <img
            src={src}
            alt={title ?? ""}
            data-testid="image-viewer-image"
            className="block max-h-full max-w-full rounded-[4px] object-contain"
            onClick={stopPropagation}
          />
          <IconButton
            iconName="btn-close"
            size={24}
            aria-label={t("Close")}
            data-testid="image-viewer-close-button"
            className="absolute top-[8px] end-[8px] text-[var(--image-viewer-close-color)] hover:enabled:bg-[var(--image-viewer-close-hover-background-color)] active:enabled:bg-[var(--image-viewer-close-pressed-background-color)]"
            onClick={(event) => {
              stopPropagation(event);
              close();
            }}
          />
        </DialogPrimitive.Content>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
};

export { ImageViewer };
