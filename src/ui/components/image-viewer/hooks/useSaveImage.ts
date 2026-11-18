import { useCallback } from "react";
import logger from "../../../../shared/logger";
import { usePlatform } from "../../../providers/PlatformProvider";
import { downloadImage, imageFileName } from "../save-image";

/**
 * Save a chat picture to the user's device: through the host's
 * `PlatformFileOperations.saveImage` when it provides one, else through the
 * browser's own download.
 *
 * @returns A function taking the picture's `img` source; it never throws —
 *   a failed save is logged.
 * @see PlatformFileOperations.saveImage
 */
const useSaveImage = (): ((src: string) => Promise<void>) => {
  const { file } = usePlatform();

  return useCallback(
    async (src: string) => {
      const fileName = imageFileName(src);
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
