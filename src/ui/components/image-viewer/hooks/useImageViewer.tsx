import type React from "react";
import { useState } from "react";
import { ImageViewer } from "..";
import { useHostImageViewer } from "./useHostImageViewer";

type UseImageViewerOptions = {
  /** The picture to show; `null` while it loads, when nothing opens. */
  src: string | null;
  /** Attachment file name, handed to the host and announced by the viewer. */
  title?: string;
  /** Shows the zoom, rotate and download toolbar (a picture the AI made). */
  withToolbar?: boolean;
  /** Download behind the toolbar's button, here or in the host's window. */
  onDownload?: () => void;
};

type UseImageViewerResult = {
  /** Opens the picture: in the host's window when it takes it, else here. */
  openViewer: () => void;
  /**
   * The built-in viewer, to render next to the picture. Kept out of any
   * element with its own click or hover handlers: events from the viewer's
   * portal bubble through the React tree to them.
   */
  viewer: React.ReactNode;
};

/**
 * Opens a chat picture full size on a click: in the host's window when it
 * sets `WidgetConfig.onOpenImage`, else in the built-in {@link ImageViewer}.
 */
const useImageViewer = ({
  src,
  title,
  withToolbar,
  onDownload,
}: UseImageViewerOptions): UseImageViewerResult => {
  const [open, setOpen] = useState(false);
  const openInHost = useHostImageViewer();

  const openViewer = () => {
    if (!src) return;
    if (!openInHost({ src, title, withToolbar, onDownload })) setOpen(true);
  };

  const viewer = src ? (
    <ImageViewer
      src={src}
      title={title}
      open={open}
      onOpenChange={setOpen}
      withToolbar={withToolbar}
      onDownload={onDownload}
    />
  ) : null;

  return { openViewer, viewer };
};

export { useImageViewer };
