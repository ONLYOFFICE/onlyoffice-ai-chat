import { useCallback } from "react";
import logger from "../../../../shared/logger";
import { usePlatform } from "../../../providers/PlatformProvider";
import { downloadImage, imageFileName, isSaveableImageSrc } from "../save-image";

/**
 * Save a chat picture to the user's device: through the host's
 * `PlatformFileOperations.saveImage` when it provides one, else through the
 * browser's own download.
 *
 * @returns A function taking the picture's `img` source and, optionally,
 *   the name to save it under (an attachment's file name) — without one,
 *   `image-<date>-<time>.<ext>`. It never throws: a failed save is logged.
 * @see PlatformFileOperations.saveImage
 */
const useSaveImage = (): ((
  src: string,
  fileName?: string
) => Promise<void>) => {
  const { file } = usePlatform();

  return useCallback(
    async (src: string, name?: string) => {
      // Checked before either path: the host's save gets no source the
      // browser's own download would refuse.
      if (!isSaveableImageSrc(src)) {
        logger.warn("[image] refused to save a picture of that source kind");
        return;
      }
      const fileName = name?.trim() || imageFileName(src);
      try {
        if (file?.saveImage) await file.saveImage(src, fileName);
        else downloadImage(src, fileName);
      } catch (error) {
        logger.error("[image] failed to save image", error);
      }
    },
    [file]
  );
};

export { useSaveImage };
