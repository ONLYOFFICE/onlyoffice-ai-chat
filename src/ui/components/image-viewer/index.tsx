import * as DialogPrimitive from "@radix-ui/react-dialog";
import type React from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../../shared/utils";
import { useWidgetConfig } from "../../../widget-config";
import { useI18n } from "../../providers/LocalesProvider";
import { DialogPortal } from "../dialog";
import { IconButton } from "../icon-button";
import { ImageViewerToolbar } from "./toolbar";
import {
  ZOOM_LEVELS,
  quarterTurnFit,
  zoomInStep,
  zoomOutStep,
} from "./transform";

// Pointer travel, in px, past which a press on the picture is a pan and
// its release no longer counts as a click.
const DRAG_THRESHOLD = 3;

/**
 * A picture the chat asks to show full size, handed to
 * `WidgetConfig.onOpenImage` when the host shows it itself.
 */
type ImageViewerRequest = {
  /** Image URL or data URL to show. */
  src: string;
  /**
   * File name, when the chat knows one: an attachment's, or the name a
   * generated image's card shows.
   */
  title?: string;
  /**
   * The picture is one the AI produced: show the zoom, rotate and download
   * toolbar. An attachment is the user's own file and gets the plain viewer.
   */
  withToolbar?: boolean;
  /**
   * Set with `withToolbar`: the download the built-in toolbar would run.
   * For a generated image's card it is the card's own Download
   * (`WidgetConfig.onDownloadGeneratedImage`, else a browser download), so
   * the host's download button should call this rather than `useSaveImage`.
   */
  onDownload?: () => void;
};

type ImageViewerProps = {
  /** Image URL or data URL to show. */
  src: string;
  /** Attachment file name; announced as the dialog title. */
  title?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Shows the bottom toolbar — zoom, rotation and, with `onDownload`,
   * download. Meant for pictures the AI produced; an attachment is the
   * user's own file and gets the plain viewer.
   */
  withToolbar?: boolean;
  /** Adds a download button to the toolbar that calls this. */
  onDownload?: () => void;
};

type ViewerStageProps = Omit<ImageViewerProps, "open" | "onOpenChange"> & {
  onClose: () => void;
};

/**
 * The picture and its toolbar. Lives inside the dialog content, which
 * unmounts on close, so every opening starts at 100 % and unrotated.
 */
const ViewerStage = ({
  src,
  title,
  withToolbar,
  onDownload,
  onClose,
}: ViewerStageProps) => {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [fit, setFit] = useState(1);
  const [isDragging, setIsDragging] = useState(false);

  const areaRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  // Set by a pan so the click its release fires does not close the viewer.
  const suppressClickRef = useRef(false);

  const isQuarterTurned = rotation % 180 !== 0;

  const measure = useCallback(() => {
    const area = areaRef.current;
    const image = imageRef.current;
    if (!area || !image || !isQuarterTurned) {
      setFit(1);
      return;
    }
    const style = getComputedStyle(area);
    setFit(
      quarterTurnFit(
        {
          width:
            area.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight),
          height:
            area.clientHeight -
            parseFloat(style.paddingTop) -
            parseFloat(style.paddingBottom),
        },
        { width: image.offsetWidth, height: image.offsetHeight }
      )
    );
  }, [isQuarterTurned]);

  useLayoutEffect(() => {
    measure();
    const area = areaRef.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [measure]);

  const zoomTo = (next: number) => {
    setScale(next);
    // Back at the fitted size or below, the picture is whole again and a
    // leftover pan would only push it off-centre.
    if (next <= 1) setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLImageElement>) => {
    if (scale <= 1 || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > DRAG_THRESHOLD) drag.moved = true;
    setOffset({ x: drag.originX + dx, y: drag.originY + dy });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLImageElement>) => {
    if (!dragRef.current) return;
    suppressClickRef.current = dragRef.current.moved;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setIsDragging(false);
  };

  return (
    <>
      <div
        ref={areaRef}
        data-testid="image-viewer-area"
        className={cn(
          "absolute inset-0 box-border flex items-center justify-center overflow-hidden p-[48px]",
          // Keep the fitted picture clear of the toolbar floating below it.
          withToolbar && "pb-[96px]"
        )}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          onClose();
        }}
      >
        <img
          ref={imageRef}
          src={src}
          alt={title ?? ""}
          data-testid="image-viewer-image"
          draggable={false}
          className={cn(
            "block max-h-full max-w-full select-none rounded-[4px] object-contain",
            !isDragging && "transition-transform duration-200 ease-out",
            scale > 1 && (isDragging ? "cursor-grabbing" : "cursor-grab")
          )}
          style={{
            // Translate first, in screen space, so a pan follows the
            // pointer whatever the rotation.
            transform: `translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${scale * fit})`,
          }}
          onLoad={measure}
          onClick={(event) => {
            event.stopPropagation();
            suppressClickRef.current = false;
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
      </div>
      {withToolbar ? (
        <ImageViewerToolbar
          scale={scale}
          canZoomIn={scale < ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
          canZoomOut={scale > ZOOM_LEVELS[0]}
          onZoomIn={() => zoomTo(zoomInStep(scale))}
          onZoomOut={() => zoomTo(zoomOutStep(scale))}
          onRotateLeft={() => setRotation((r) => r - 90)}
          onRotateRight={() => setRotation((r) => r + 90)}
          onDownload={onDownload}
        />
      ) : null}
    </>
  );
};

/**
 * Full-size lightbox for a chat image: the picture is centred on a dark
 * backdrop and scaled down (never up) to fit. Clicking anywhere but the
 * picture or a control, the close button or Escape dismisses it.
 *
 * With `withToolbar` a bar at the bottom zooms (the zoomed picture pans by
 * dragging), rotates and, given `onDownload`, downloads the picture.
 *
 * Covers the viewport, or only the portal container when the widget is
 * configured with `isDialogFullscreen` — same rule as `DialogContent`, so
 * an embedded widget never paints over its host page.
 *
 * Render it outside any tooltip trigger: React bubbles events from a
 * portal through the component tree, so a pointer move over the viewer
 * would otherwise reach the trigger and pop its tooltip on top.
 */
const ImageViewer = ({
  src,
  title,
  open,
  onOpenChange,
  withToolbar,
  onDownload,
}: ImageViewerProps) => {
  const { t, isRTL } = useI18n();
  const { isDialogFullscreen } = useWidgetConfig();
  const position = isDialogFullscreen ? "absolute inset-0" : "fixed inset-0";

  const close = () => onOpenChange(false);

  // Same portal-bubbling reason as above: the composer focuses its input on
  // any click inside it, which would steal focus from the closing viewer.
  const stopPropagation = (event: React.SyntheticEvent) =>
    event.stopPropagation();

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogPrimitive.Overlay
          data-slot="image-viewer-overlay"
          className={cn(
            position,
            "bg-[var(--image-viewer-overlay-background)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          )}
          style={{ zIndex: 400 }}
        />
        <DialogPrimitive.Content
          data-slot="image-viewer-content"
          data-testid="image-viewer"
          dir={isRTL ? "rtl" : "ltr"}
          aria-describedby={undefined}
          className={cn(
            position,
            "outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95"
          )}
          style={{ zIndex: 400 }}
          onClick={stopPropagation}
        >
          <DialogPrimitive.Title className="sr-only">
            {title || t("ImagePreview")}
          </DialogPrimitive.Title>
          <ViewerStage
            src={src}
            title={title}
            withToolbar={withToolbar}
            onDownload={onDownload}
            onClose={close}
          />
          <IconButton
            // A white glyph of its own: the theme's `btn-close` is drawn dark,
            // and a host on PNG icons gets that raster, which CSS cannot
            // recolour for the dark backdrop.
            iconName="viewer.close"
            size={32}
            aria-label={t("Close")}
            data-testid="image-viewer-close-button"
            className="absolute top-[8px] end-[8px] text-[var(--image-viewer-close-color)] hover:enabled:bg-[var(--image-viewer-close-hover-background-color)] active:enabled:bg-[var(--image-viewer-close-pressed-background-color)]"
            onClick={close}
          />
        </DialogPrimitive.Content>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
};

export { ImageViewer, type ImageViewerProps, type ImageViewerRequest };
