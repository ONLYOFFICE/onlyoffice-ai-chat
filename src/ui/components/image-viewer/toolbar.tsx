import { useI18n } from "../../providers/LocalesProvider";
import { IconButton } from "../icon-button";

type ImageViewerToolbarProps = {
  /** Current zoom, `1` being the fitted size. */
  scale: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  /** Adds the download button after a separator. */
  onDownload?: () => void;
};

// 48px cells, as in the DocSpace media viewer, around a 24px glyph; the bar
// itself changes colour on hover, not the cells.
const buttonClassName = "text-[var(--image-viewer-toolbar-color)]";

/**
 * The floating bar at the bottom of the image viewer: zoom out, the zoom
 * level, zoom in, rotate left and right, then download.
 */
const ImageViewerToolbar = ({
  scale,
  canZoomIn,
  canZoomOut,
  onZoomIn,
  onZoomOut,
  onRotateLeft,
  onRotateRight,
  onDownload,
}: ImageViewerToolbarProps) => {
  const { t } = useI18n();

  const button = (
    iconName: string,
    label: string,
    testId: string,
    onClick: () => void,
    disabled = false
  ) => (
    <IconButton
      iconName={iconName}
      size={48}
      width={24}
      height={24}
      disableHover
      disabled={disabled}
      aria-label={label}
      title={label}
      data-testid={testId}
      className={buttonClassName}
      onClick={onClick}
    />
  );

  return (
    <div
      role="toolbar"
      data-testid="image-viewer-toolbar"
      // Centred with physical `left`, not `start`: `translate-x` does not
      // flip in RTL, so a logical inset would push the bar off-centre.
      className="absolute bottom-[24px] left-1/2 flex h-[48px] -translate-x-1/2 items-center rounded-[18px] px-[24px] bg-[var(--image-viewer-toolbar-background-color)] transition-colors hover:bg-[var(--image-viewer-toolbar-hover-background-color)]"
      onClick={(event) => event.stopPropagation()}
    >
      {button(
        "viewer.zoom-out",
        t("ZoomOut"),
        "image-viewer-zoom-out-button",
        onZoomOut,
        !canZoomOut
      )}
      <span
        data-testid="image-viewer-zoom-level"
        aria-live="polite"
        className="min-w-[40px] select-none text-center text-[10px] font-bold text-[var(--image-viewer-toolbar-color)]"
      >
        {Math.round(scale * 100)}%
      </span>
      {button(
        "viewer.zoom-in",
        t("ZoomIn"),
        "image-viewer-zoom-in-button",
        onZoomIn,
        !canZoomIn
      )}
      {button(
        "viewer.rotate-left",
        t("RotateLeft"),
        "image-viewer-rotate-left-button",
        onRotateLeft
      )}
      {button(
        "viewer.rotate-right",
        t("RotateRight"),
        "image-viewer-rotate-right-button",
        onRotateRight
      )}
      {onDownload ? (
        <>
          <span
            aria-hidden
            className="mx-[16px] h-[16px] w-px bg-[var(--image-viewer-toolbar-separator-color)]"
          />
          {button(
            "viewer.download",
            t("Download"),
            "image-viewer-download-button",
            onDownload
          )}
        </>
      ) : null}
    </div>
  );
};

export { ImageViewerToolbar };
