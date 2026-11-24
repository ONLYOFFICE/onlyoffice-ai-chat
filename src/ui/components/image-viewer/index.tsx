import * as DialogPrimitive from "@radix-ui/react-dialog";
import type React from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../../shared/utils";
import { useI18n } from "../../providers/LocalesProvider";
import { DialogOverlay, DialogPortal } from "../dialog";
import { IconButton } from "../icon-button";
import { ImageViewerToolbar } from "./sub-components/ImageViewerToolbar";
import {
  ZOOM_LEVELS,
  clampPan,
  quarterTurnFit,
  zoomInStep,
  zoomOutStep,
  type Point,
} from "./transform";

// Pointer travel, in px, past which a press on the picture is a pan and
// its release no longer counts as a click.
const DRAG_THRESHOLD = 3;

// Same layer as `DialogContent`, so the viewer opens over a dialog too.
const VIEWER_Z_INDEX = 400;

/**
 * A picture the chat asks to show full size, handed to
 * `WidgetConfig.onOpenImage` when the host shows it itself.
 */
type ImageViewerRequest = {
  /** Image URL or data URL to show. */
  src: string;
  /** File name, when the chat knows one, such as an attachment's. */
  title?: string;
  /**
   * The download the built-in toolbar runs: saving through `useSaveImage`
   * under the file name. The host's download button should call this
   * rather than save the picture itself.
   */
  onDownload?: () => void;
};

/**
 * Props of {@link ImageViewer}: the picture, as the chat hands it to
 * `WidgetConfig.onOpenImage`, and the open state. Without `onDownload` the
 * toolbar has no download button; `title` is announced as the dialog's
 * name.
 */
type ImageViewerProps = ImageViewerRequest & {
  /** Whether the viewer is shown. */
  open: boolean;
  /** Called with `false` when the user closes the viewer. */
  onOpenChange: (open: boolean) => void;
  /**
   * Cover only the portal container instead of the viewport. The chat's
   * own viewer sets it from `WidgetConfig.isDialogFullscreen`, so an
   * embedded widget never paints over its host page. Leave it off in a
   * window of the host's own: the portal container there holds no in-flow
   * content, and a contained viewer would have no height.
   * @default false
   */
  contained?: boolean;
};

type ViewerStageProps = Omit<
  ImageViewerProps,
  "open" | "onOpenChange" | "contained"
> & {
  onClose: () => void;
};

/**
 * The box inside an element's padding, in the element's own coordinates.
 */
const contentBox = (element: HTMLElement) => {
  const style = getComputedStyle(element);
  const px = (value: string) => parseFloat(value) || 0;
  const left = px(style.paddingLeft);
  const top = px(style.paddingTop);
  return {
    left,
    top,
    width: element.clientWidth - left - px(style.paddingRight),
    height: element.clientHeight - top - px(style.paddingBottom),
  };
};

/**
 * The picture and its toolbar. Lives inside the dialog content, which
 * unmounts on close, so every opening starts at 100 % and unrotated.
 */
const ViewerStage = ({ src, title, onDownload, onClose }: ViewerStageProps) => {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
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
    setFit(
      quarterTurnFit(contentBox(area), {
        width: image.offsetWidth,
        height: image.offsetHeight,
      })
    );
  }, [isQuarterTurned]);

  useLayoutEffect(() => {
    measure();
    const area = areaRef.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measure();
      // A smaller window shrinks the room the pan had, and the fit only
      // changes for a picture on its side, so the pan is held to the new
      // limits here as well.
      reclampRef.current();
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [measure]);

  /** `next` held to the limits of {@link clampPan} at the current zoom. */
  const keepOnScreen = useCallback(
    (next: Point): Point => {
      const area = areaRef.current;
      const image = imageRef.current;
      // Not laid out (hidden, or a test DOM): nothing to measure against.
      if (!area || !image || area.clientWidth === 0) return next;
      const box = contentBox(area);
      const factor = scale * fit;
      const width = image.offsetWidth * factor;
      const height = image.offsetHeight * factor;
      return clampPan(
        next,
        { width: area.clientWidth, height: area.clientHeight },
        { x: box.left + box.width / 2, y: box.top + box.height / 2 },
        isQuarterTurned ? { width: height, height: width } : { width, height }
      );
    },
    [scale, fit, isQuarterTurned]
  );

  // A zoom out or a quarter turn shrinks the picture along an axis, which
  // can leave the earlier pan pointing past its edge.
  const reclamp = useCallback(() => {
    setOffset((current) => {
      const next = keepOnScreen(current);
      return next.x === current.x && next.y === current.y ? current : next;
    });
  }, [keepOnScreen]);
  useLayoutEffect(reclamp, [reclamp]);
  // The resize observer, set up once, reaches the current limits here.
  const reclampRef = useRef(reclamp);
  reclampRef.current = reclamp;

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
    setOffset(keepOnScreen({ x: drag.originX + dx, y: drag.originY + dy }));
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
        // The bottom padding keeps the fitted picture clear of the toolbar
        // floating below it.
        className="absolute inset-0 box-border flex items-center justify-center overflow-hidden p-[48px] pb-[96px]"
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
            // `touch-none`: a touch drag pans the picture; left to the
            // browser, it would scroll and cancel the pointer mid-pan.
            "block max-h-full max-w-full touch-none select-none rounded-[4px] object-contain",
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
    </>
  );
};

/**
 * Full-size lightbox for a chat image: the picture is centred on a dark
 * backdrop and scaled down (never up) to fit. Clicking anywhere but the
 * picture or a control, the close button or Escape dismisses it.
 *
 * A bar at the bottom zooms (the zoomed picture pans by dragging, as far
 * as its edges), rotates and, given `onDownload`, downloads the picture.
 *
 * Covers the viewport, or only the portal container when `contained`.
 *
 * A host may render it in a window of its own that spans its whole page
 * (exported for that, via `WidgetConfig.onOpenImage`). That window needs
 * `PlatformProvider`, `I18nProvider`, `ThemeProvider` and `ImagesProvider`
 * — see docs/ui/README.md.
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
  onDownload,
  contained = false,
}: ImageViewerProps) => {
  const { t, isRTL } = useI18n();
  const position = contained ? "absolute inset-0" : "fixed inset-0";

  const close = () => onOpenChange(false);

  // Same portal-bubbling reason as above: the composer focuses its input on
  // any click inside it, which would steal focus from the closing viewer.
  const stopPropagation = (event: React.SyntheticEvent) =>
    event.stopPropagation();

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogOverlay
          data-slot="image-viewer-overlay"
          isFullscreen={contained}
          className="bg-[var(--image-viewer-overlay-background)]"
          style={{ zIndex: VIEWER_Z_INDEX }}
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
          style={{ zIndex: VIEWER_Z_INDEX }}
          onClick={stopPropagation}
        >
          <DialogPrimitive.Title className="sr-only">
            {title || t("ImagePreview")}
          </DialogPrimitive.Title>
          <ViewerStage
            src={src}
            title={title}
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
