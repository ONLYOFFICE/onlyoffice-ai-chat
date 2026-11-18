import type { ImageMessagePartComponent } from "@assistant-ui/react";
import { cn } from "../../../shared/utils";
import { useI18n } from "../../providers/LocalesProvider";
import { BoundedImage } from "../bounded-image";
import { IconButton } from "../icon-button";
import { useImageViewer } from "../image-viewer/hooks/useImageViewer";
import { useSaveImage } from "../image-viewer/hooks/useSaveImage";
import { ImageViewerTrigger } from "../image-viewer/trigger";

type GeneratedImageProps = {
  /** Image URL or data URL. */
  src: string;
  /** Alternative text for the picture. */
  alt?: string;
  /** File name, when known: announced by the viewer, handed to the host. */
  title?: string;
  /**
   * CSS custom property capping the picture's height in the chat (see
   * `BoundedImage`). Omitted, the picture keeps its own size up to the
   * message width — a generated image is the answer itself.
   */
  maxHeightVar?: string;
  /** Extra classes for the outer box. */
  className?: string;
  /** Extra classes for the picture itself, such as its corner radius. */
  imageClassName?: string;
  /**
   * Saves the picture instead of `useSaveImage`, for both the corner button
   * and the viewer's toolbar.
   */
  onDownload?: () => void;
  /**
   * Leaves out the download button over the picture's corner — for a
   * container that offers its own, such as the generated image's card.
   */
  hideDownloadButton?: boolean;
};

/**
 * A picture the AI produced, shown in a reply: a click opens it full size
 * in the image viewer with its zoom, rotate and download toolbar,
 * and a download button appears over its
 * corner on hover (always on touch screens, which have no hover). Both the
 * button and the viewer — the built-in one or the host's — save the file
 * through `useSaveImage`, unless `onDownload` replaces it.
 */
const GeneratedImage = ({
  src,
  alt = "",
  title,
  maxHeightVar,
  className,
  imageClassName,
  onDownload,
  hideDownloadButton = false,
}: GeneratedImageProps) => {
  const { t } = useI18n();
  const saveImage = useSaveImage();
  const download = onDownload ?? (() => void saveImage(src));
  const { openViewer, viewer } = useImageViewer({
    src,
    title,
    withToolbar: true,
    onDownload: download,
  });

  return (
    <div
      data-testid="generated-image"
      className={cn("group relative w-fit max-w-full", className)}
    >
      <ImageViewerTrigger
        data-testid="generated-image-open-button"
        className={cn("max-w-full rounded-[8px]", imageClassName)}
        onClick={openViewer}
      >
        {maxHeightVar ? (
          <BoundedImage
            src={src}
            alt={alt}
            data-testid="generated-image-image"
            maxHeightVar={maxHeightVar}
          />
        ) : (
          <img
            src={src}
            alt={alt}
            data-testid="generated-image-image"
            className="block max-w-full"
          />
        )}
      </ImageViewerTrigger>
      {hideDownloadButton ? null : (
        <IconButton
          iconName="btn-download"
          size={32}
          width={24}
          height={24}
          aria-label={t("Download")}
          title={t("Download")}
          data-testid="generated-image-download-button"
          className="absolute top-[8px] end-[8px] rounded-[8px] bg-[var(--generated-image-action-background-color)] text-[var(--generated-image-action-color)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 hover:enabled:bg-[var(--generated-image-action-hover-background-color)] active:enabled:bg-[var(--generated-image-action-pressed-background-color)]"
          onClick={download}
        />
      )}
      {viewer}
    </div>
  );
};

/**
 * `MessagePrimitive.Content` renderer for an assistant `image` part — the
 * picture an OpenAI-compatible provider streams inside the reply rather than
 * through the `generate_image` tool.
 */
const GeneratedImagePart: ImageMessagePartComponent = ({ image }) => (
  <GeneratedImage src={image} className="my-[8px]" />
);

export { GeneratedImage, GeneratedImagePart };
