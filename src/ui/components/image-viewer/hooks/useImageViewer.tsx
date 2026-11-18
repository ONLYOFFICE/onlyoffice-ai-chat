import type React from "react";
import { useState } from "react";
import { ImageViewer } from "..";
import { useHostImageViewer } from "./useHostImageViewer";
import { useSaveImage } from "./useSaveImage";

type UseImageViewerOptions = {
  /** The picture to show; `null` while it loads, when nothing opens. */
  src: string | null;
  /**
   * File name: handed to the host, announced by the viewer and, by default,
   * the name the picture is downloaded under.
   */
  title?: string;
  /**
   * Download behind the toolbar's button, here or in the host's window.
   * Omitted → `useSaveImage`, under `title` when there is one.
   */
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
 * Opens a chat picture full size on a click, with the zoom, rotate and
 * download toolbar: in the host's window when it sets
 * `WidgetConfig.onOpenImage`, else in the built-in {@link ImageViewer}.
 */
const useImageViewer = ({
  src,
  title,
  onDownload,
}: UseImageViewerOptions): UseImageViewerResult => {
  const [open, setOpen] = useState(false);
  const openInHost = useHostImageViewer();
  const saveImage = useSaveImage();

  const download =
    onDownload ?? (src ? () => void saveImage(src, title) : undefined);

  const openViewer = () => {
    if (!src) return;
    const request = { src, title, withToolbar: true, onDownload: download };
    if (!openInHost(request)) setOpen(true);
  };

  const viewer = src ? (
    <ImageViewer
      src={src}
      title={title}
      open={open}
      onOpenChange={setOpen}
      withToolbar
      onDownload={download}
    />
  ) : null;

  return { openViewer, viewer };
};

export { useImageViewer };
