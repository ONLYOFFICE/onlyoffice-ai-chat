import { useCallback } from "react";
import { useWidgetConfig } from "../../../../widget-config";
import type { ImageViewerRequest } from "..";

/**
 * Hand a picture to the host's own viewer when it has one
 * (`WidgetConfig.onOpenImage`) — an embedded widget may sit in a pane too
 * small for a lightbox, and the host can show it over its whole window.
 *
 * @returns A function taking the picture; `true` when the host took it,
 *   `false` when the caller should open the built-in {@link ImageViewer}.
 */
const useHostImageViewer = (): ((image: ImageViewerRequest) => boolean) => {
  const { onOpenImage } = useWidgetConfig();

  return useCallback(
    (image: ImageViewerRequest) => {
      if (!onOpenImage) return false;
      onOpenImage(image);
      return true;
    },
    [onOpenImage]
  );
};

export { useHostImageViewer };
