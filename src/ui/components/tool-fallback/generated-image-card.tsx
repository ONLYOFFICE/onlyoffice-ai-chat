import { useI18n } from "../../providers/LocalesProvider";
import { useComponents } from "../../providers/ComponentsProvider";
import { useWidgetConfig } from "../../../widget-config";
import logger from "../../../shared/logger";
import type { GeneratedImage } from "../../pages/chat/generated-image-actions";
import { GeneratedImage as GeneratedImageView } from "../generated-image";
import { downloadImage, imageExtension } from "../image-viewer/save-image";

/** A stored title that is already a file name ("chart.png"), not a tool id. */
const FILE_NAME_RE = /\.[a-z0-9]{2,5}$/i;

/**
 * The file name a generated image's card shows: the stored title when it is
 * a file name (DocSpace stores the portal file's), else the localized
 * fallback with the picture's own extension — the library's own storage
 * titles a picture after the tool that made it.
 */
export const generatedImageName = (
  title: string | undefined,
  src: string,
  fallback: string
): string => {
  const trimmed = title?.trim();
  if (trimmed && FILE_NAME_RE.test(trimmed)) return trimmed;
  return `${fallback}.${imageExtension(src)}`;
};

const runSafely = (label: string, run: () => void | Promise<void>): void => {
  try {
    const result = run();
    if (result && typeof (result as Promise<void>).then === "function") {
      (result as Promise<void>).catch((err) => {
        logger.error(`${label} failed:`, err);
      });
    }
  } catch (err) {
    logger.error(`${label} failed:`, err);
  }
};

/**
 * A picture a reply generated, in a card: the picture, capped at
 * `--chat-generated-image-max-height` inside a card at most
 * `--chat-generated-image-card-max-width` wide, and a footer naming the
 * file as generated, with Download and the host's
 * {@link WidgetConfig.generatedImageActions}. A click on the picture opens it
 * full size in the image viewer. The file is already stored by
 * the time the card shows, so nothing marks it as unsaved.
 */
export const GeneratedImageCard = ({ image }: { image: GeneratedImage }) => {
  const { t } = useI18n();
  const { Button } = useComponents();
  const { generatedImageActions, onDownloadGeneratedImage } = useWidgetConfig();

  const actions = (generatedImageActions ?? []).filter((action) => {
    if (!action.isVisible) return true;
    try {
      return action.isVisible(image);
    } catch (err) {
      logger.error(
        `GeneratedImageAction "${action.id}" isVisible failed:`,
        err
      );
      return false;
    }
  });

  const onDownload = () =>
    runSafely("Generated image download", () =>
      onDownloadGeneratedImage
        ? onDownloadGeneratedImage(image)
        : downloadImage(image.src, image.name)
    );

  return (
    <figure
      data-testid="generated-image-card"
      className="m-0 box-border flex w-full max-w-[var(--chat-generated-image-card-max-width,420px)] flex-col rounded-[6px] border border-[var(--border-divider)] bg-[var(--background-normal)] p-[12px]"
    >
      {/* A click opens the picture in the viewer, whose Download is the
          footer's: the host's `onDownloadGeneratedImage` when it gives one,
          also in a viewer the host shows itself (`onOpenImage`). */}
      <GeneratedImageView
        src={image.src}
        alt={image.name}
        title={image.name}
        maxHeightVar="--chat-generated-image-max-height"
        imageClassName="rounded-[4px]"
        onDownload={onDownload}
        hideDownloadButton
      />
      <figcaption className="mt-[10px] flex flex-wrap items-center gap-x-[12px] gap-y-[8px] border-t border-[var(--border-divider)] pt-[10px]">
        <span
          data-testid="generated-image-name"
          title={image.name}
          className="min-w-0 flex-1 basis-[120px] truncate text-fs-12 leading-[var(--lh-16)] text-[var(--text-tertiary)]"
        >
          {image.name} · {t("GeneratedMark")}
        </span>
        <span className="flex shrink-0 items-center gap-[8px]">
          <Button
            variant="default"
            data-testid="generated-image-download"
            onClick={onDownload}
          >
            {t("Download")}
          </Button>
          {actions.map((action) => (
            <Button
              key={action.id}
              variant="default"
              data-testid={`generated-image-action-${action.id}`}
              onClick={() =>
                runSafely(`GeneratedImageAction "${action.id}"`, () =>
                  action.onClick(image)
                )
              }
            >
              {action.label}
            </Button>
          ))}
        </span>
      </figcaption>
    </figure>
  );
};
