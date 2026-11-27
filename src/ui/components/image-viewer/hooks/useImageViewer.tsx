import type React from "react";
import { useRef, useState } from "react";
import { useWidgetConfig } from "../../../../widget-config";
import { ImageViewer } from "..";
import { useSaveImage } from "./useSaveImage";

type UseImageViewerOptions = {
  /** The picture to show; `null` while it loads, when nothing opens. */
  src: string | null;
  /**
   * File name: handed to the host, announced by the viewer and the name the
   * picture is downloaded under.
   */
  title?: string;
};

type ImageViewerTriggerHandlers = {
  /** Opens the picture: in the host's window when it takes it, else here. */
  onClick: () => void;
  /**
   * Keeps the focus the closing viewer hands back to the trigger from
   * reaching its ancestors, where a tooltip trigger would pop its tooltip
   * over the chat as if the user had tabbed there.
   */
  onFocus: (event: React.FocusEvent) => void;
};

type UseImageViewerResult = {
  /** Spread onto the `ImageViewerTrigger` that shows the picture. */
  triggerProps: ImageViewerTriggerHandlers;
  /**
   * The download behind the viewer's toolbar button, here or in the host's
   * window, for a download button of the caller's own; `undefined` while
   * there is no picture.
   */
  download: (() => void) | undefined;
  /**
   * The built-in viewer, to render next to the picture. Kept out of any
   * element with its own click or hover handlers: events from the viewer's
   * portal bubble through the React tree to them.
   */
  viewer: React.ReactNode;
};

/**
 * Opens a chat picture full size on a click, with the zoom, rotate and
 * download toolbar: in the host's window when it sets
 * `WidgetConfig.onOpenImage`, else in the built-in {@link ImageViewer}.
 */
const useImageViewer = ({
  src,
  title,
}: UseImageViewerOptions): UseImageViewerResult => {
  const [open, setOpen] = useState(false);
  const { onOpenImage, isDialogFullscreen } = useWidgetConfig();
  const saveImage = useSaveImage();
  // Set while the closing viewer returns focus to the trigger.
  const returningFocusRef = useRef(false);

  const download = src ? () => void saveImage(src, title) : undefined;

  const handleOpenChange = (next: boolean) => {
    returningFocusRef.current = !next;
    setOpen(next);
  };

  const triggerProps: ImageViewerTriggerHandlers = {
    onClick: () => {
      if (!src) return;
      if (onOpenImage) onOpenImage({ src, title, onDownload: download });
      else handleOpenChange(true);
    },
    onFocus: (event) => {
      if (!returningFocusRef.current) return;
      returningFocusRef.current = false;
      event.stopPropagation();
    },
  };

  const viewer = src ? (
    <ImageViewer
      src={src}
      title={title}
      open={open}
      onOpenChange={handleOpenChange}
      onDownload={download}
      contained={isDialogFullscreen}
    />
  ) : null;

  return { triggerProps, download, viewer };
};

export { useImageViewer };
