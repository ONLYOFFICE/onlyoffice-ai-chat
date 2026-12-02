import { useI18n } from "../../../providers/LocalesProvider";
import { IconButton } from "../../icon-button";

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

type ToolbarButtonProps = {
  iconName: string;
  /** Accessible name and hover title. */
  label: string;
  "data-testid": string;
  onClick: () => void;
  /**
   * Greys the button out and ignores clicks, but keeps it focusable: a zoom
   * button that hits its limit while focused would otherwise drop focus to
   * the page, out of the viewer's focus trap.
   */
  inactive?: boolean;
};

/**
 * One toolbar cell: a 48px button around a 24px glyph, as in the DocSpace
 * media viewer. The bar itself changes colour on hover, not the cells.
 */
const ToolbarButton = ({
  iconName,
  label,
  "data-testid": testId,
  onClick,
  inactive = false,
}: ToolbarButtonProps) => (
  <IconButton
    iconName={iconName}
    size={48}
    width={24}
    height={24}
    disableHover
    aria-disabled={inactive || undefined}
    aria-label={label}
    title={label}
    data-testid={testId}
    className="text-[var(--image-viewer-toolbar-color)] aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    onClick={inactive ? undefined : onClick}
  />
);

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

  return (
    <div
      role="toolbar"
      data-testid="image-viewer-toolbar"
      // Centred with physical `left`, not `start`: `translate-x` does not
      // flip in RTL, so a logical inset would push the bar off-centre.
      className="absolute bottom-[24px] left-1/2 flex h-[48px] -translate-x-1/2 items-center rounded-[18px] px-[24px] bg-[var(--image-viewer-toolbar-background-color)] transition-colors hover:bg-[var(--image-viewer-toolbar-hover-background-color)]"
      onClick={(event) => event.stopPropagation()}
    >
      <ToolbarButton
        iconName="viewer.zoom-out"
        label={t("ZoomOut")}
        data-testid="image-viewer-zoom-out-button"
        onClick={onZoomOut}
        inactive={!canZoomOut}
      />
      <span
        data-testid="image-viewer-zoom-level"
        aria-live="polite"
        className="min-w-[40px] select-none text-center text-[10px] font-bold text-[var(--image-viewer-toolbar-color)]"
      >
        {Math.round(scale * 100)}%
      </span>
      <ToolbarButton
        iconName="viewer.zoom-in"
        label={t("ZoomIn")}
        data-testid="image-viewer-zoom-in-button"
        onClick={onZoomIn}
        inactive={!canZoomIn}
      />
      <ToolbarButton
        iconName="viewer.rotate-left"
        label={t("RotateLeft")}
        data-testid="image-viewer-rotate-left-button"
        onClick={onRotateLeft}
      />
      <ToolbarButton
        iconName="viewer.rotate-right"
        label={t("RotateRight")}
        data-testid="image-viewer-rotate-right-button"
        onClick={onRotateRight}
      />
      {onDownload ? (
        <>
          <span
            aria-hidden
            className="mx-[16px] h-[16px] w-px bg-[var(--image-viewer-toolbar-separator-color)]"
          />
          <ToolbarButton
            iconName="viewer.download"
            label={t("Download")}
            data-testid="image-viewer-download-button"
            onClick={onDownload}
          />
        </>
      ) : null}
    </div>
  );
};

export { ImageViewerToolbar };
