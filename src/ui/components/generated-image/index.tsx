import type { ImageMessagePartComponent } from "@assistant-ui/react";
import { cn } from "../../../shared/utils";
import { useI18n } from "../../providers/LocalesProvider";
import { BoundedImage } from "../bounded-image";
import { IconButton } from "../icon-button";
import { useImageViewer } from "../image-viewer/hooks/useImageViewer";
import { ImageViewerTrigger } from "../image-viewer/sub-components/ImageViewerTrigger";

type GeneratedImageProps = {
  /** Image URL or data URL. */
  src: string;
  /** Alternative text for the picture. */
  alt?: string;
  /**
   * CSS custom property capping the picture's height in the chat (see
   * `BoundedImage`). Omitted, the picture keeps its own size up to the
   * message width — a generated image is the answer itself.
   */
  maxHeightVar?: string;
  /** Extra classes for the outer box. */
  className?: string;
};

/**
 * A picture the AI produced, shown in a reply: a click opens it full size
 * in the image viewer with its zoom, rotate and download toolbar, and a
 * download button appears over its corner on hover (always on touch
 * screens, which have no hover). The button and the viewer — the built-in
 * one or the host's — run the same download, through `useSaveImage`.
 */
const GeneratedImage = ({
  src,
  alt = "",
  maxHeightVar,
  className,
}: GeneratedImageProps) => {
  const { t } = useI18n();
  const { triggerProps, download, viewer } = useImageViewer({ src });

  return (
    <div
      data-testid="generated-image"
      className={cn("group relative w-fit max-w-full", className)}
    >
      <ImageViewerTrigger
        data-testid="generated-image-open-button"
        className="max-w-full rounded-[8px]"
        {...triggerProps}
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
