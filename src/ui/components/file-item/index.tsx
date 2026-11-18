import { useEffect, useState } from "react";
import { usePlatform } from "../../providers/PlatformProvider/context";
import { useI18n } from "../../providers/LocalesProvider";
import { cn, getFileIconName } from "../../../shared/utils";
import { chipClassName } from "./chip";
import { useStores } from "../../store/context";
import { selectImageBase64 } from "../../store/create-attachments-store";
import type { TAttachmentFile, TAttachmentRef } from "../../../types";
import { Icon } from "../icon";
import { IconButton } from "../icon-button";
import { ImageViewer } from "../image-viewer";
import { useHostImageViewer } from "../image-viewer/use-host-image-viewer";
import { Tooltip, TooltipContent, TooltipTrigger } from "../tooltip";

/**
 * `FileItem` accepts either a {@link TAttachmentRef} (composer draft —
 * id-only, image base64 fetched lazily from `attachments` service) or
 * the legacy {@link TAttachmentFile} (used by historical message
 * bubbles where the inline `{path, type, content}` form persists).
 */
type FileItemProps = {
  file: TAttachmentRef | TAttachmentFile;
  withoutClose?: boolean;
  /** Extra classes for the chip, merged over its own. */
  className?: string;
};

const isRef = (
  file: TAttachmentRef | TAttachmentFile
): file is TAttachmentRef => "id" in file && "kind" in file;

const FileItem = ({ file, withoutClose, className }: FileItemProps) => {
  const { t, isRTL } = useI18n();
  const platform = usePlatform();
  const { useAttachmentsStore, api } = useStores();
  const deleteAttachmentFile = useAttachmentsStore(
    (s) => s.deleteAttachmentFile
  );
  const deleteAttachmentImage = useAttachmentsStore(
    (s) => s.deleteAttachmentImage
  );

  const ref = isRef(file) ? file : null;
  const legacy = ref ? null : (file as TAttachmentFile);
  const isImage = ref ? ref.kind === "image" : false;
  const filePath: string = ref ? (ref.path ?? "") : (legacy?.path ?? "");
  const fileType: number = ref ? (ref.type ?? 0) : (legacy?.type ?? 0);
  const title = ref
    ? ref.title
    : filePath.includes("\\")
      ? (filePath.split("\\").pop() ?? "")
      : (filePath.split("/").pop() ?? "");
  const extension = title.split(".").pop() ?? "";
  const nameWithoutExtension = title.replace(`.${extension}`, "");
  const iconName = getFileIconName(fileType);

  // Composer draft holds only the ref; base64 either lives in the
  // session cache (just-uploaded — no round trip needed) or in
  // `storage.attachments` (history reload). Subscribe to the cache so
  // newly added images render synchronously.
  const cachedBase64 = useAttachmentsStore(
    selectImageBase64(ref?.kind === "image" ? ref.id : undefined)
  );
  const [fetchedSrc, setFetchedSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!ref || ref.kind !== "image") return;
    if (cachedBase64) return; // cache hit — skip fetch
    let cancelled = false;
    api.attachments.get(ref.id).then((rec) => {
      if (cancelled) return;
      setFetchedSrc(rec?.base64 ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [api, ref, cachedBase64]);
  const imageSrc = cachedBase64 ?? fetchedSrc;
  const [viewerOpen, setViewerOpen] = useState(false);
  const openInHost = useHostImageViewer();

  const handleDelete = () => {
    if (ref) {
      if (ref.kind === "file") deleteAttachmentFile(ref.id);
      else deleteAttachmentImage(ref.id);
      return;
    }
    // Legacy inline shape — historical messages don't render in places
    // that show a close button, so this branch is effectively unused.
  };

  // The composer chip has a 1px border inside its fixed 36px box, so the
  // thumbnail must shrink to the 34px content box (and its radius to the
  // chip's inner 7px) — otherwise it pokes out 1px above and below.
  const thumbClassName = cn(
    "shrink-0",
    withoutClose ? "size-[36px]" : "size-[34px]",
    isRTL
      ? withoutClose
        ? "rounded-r-[8px]"
        : "rounded-r-[7px]"
      : withoutClose
        ? "rounded-l-[8px]"
        : "rounded-l-[7px]"
  );

  const chip = (
    <div
      data-testid="file-item"
      data-kind={isImage ? "image" : "file"}
      className={cn(chipClassName({ isImage, withoutClose, isRTL }), className)}
      onClick={() => {
        if (!withoutClose) return;
        if (!filePath) return;
        platform.file?.openFile?.(filePath, title);
      }}
    >
      {isImage ? (
        imageSrc ? (
          <button
            type="button"
            aria-label={t("ImagePreview")}
            data-testid="file-item-image-button"
            className={cn(
              thumbClassName,
              "block cursor-zoom-in overflow-hidden border-none bg-transparent p-0 outline-none"
            )}
            onClick={(event) => {
              // A `withoutClose` chip opens the file through the platform on
              // click; the viewer replaces that for an image, not adds to it.
              event.stopPropagation();
              if (!openInHost({ src: imageSrc, title })) setViewerOpen(true);
            }}
          >
            <img
              className="block size-full object-cover"
              src={imageSrc}
              alt=""
            />
          </button>
        ) : (
          <div
            className={cn(thumbClassName, "bg-[var(--background-tertiary)]")}
          />
        )
      ) : (
        <div className="flex flex-row items-center h-[24px] gap-[4px] min-w-0">
          <Icon name={iconName} size={24} noColor className="shrink-0" />
          <p className="text-[var(--file-items-color)] font-normal whitespace-nowrap overflow-hidden text-ellipsis">
            {nameWithoutExtension}
            <span className="text-[var(--file-items-ext-color)]">
              .{extension}
            </span>
          </p>
        </div>
      )}

      {!withoutClose ? (
        <IconButton
          iconName="btn-close.small"
          size={16}
          data-testid="file-item-remove-button"
          onClick={handleDelete}
        />
      ) : null}
    </div>
  );

  // The chip truncates its name to fit the row (and an image chip shows no
  // name at all), so the full title is only ever available on hover.
  // `asChild` keeps the chip itself as the trigger — an extra wrapper node
  // would become the row's flex item and undo the chip's own sizing.
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>{chip}</TooltipTrigger>
        <TooltipContent
          className="max-w-[var(--file-item-tooltip-max-width,280px)] break-words"
          side="top"
          align="start"
        >
          {title}
        </TooltipContent>
      </Tooltip>
      {/* A sibling of the tooltip, not a child of the chip: events from the
          viewer's portal bubble through the React tree and would otherwise
          reopen the tooltip under the pointer. */}
      {imageSrc ? (
        <ImageViewer
          src={imageSrc}
          title={title}
          open={viewerOpen}
          onOpenChange={setViewerOpen}
        />
      ) : null}
    </>
  );
};

export { FileItem };
