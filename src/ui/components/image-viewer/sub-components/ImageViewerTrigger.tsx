import type React from "react";
import { cn } from "../../../../shared/utils";
import { useI18n } from "../../../providers/LocalesProvider";

type ImageViewerTriggerProps = React.ComponentProps<"button">;

/**
 * The clickable picture in the chat that opens it in the viewer: a bare
 * button with a zoom-in cursor, named "Image preview" unless the caller
 * names it. Its size and corner radius come from `className`.
 */
const ImageViewerTrigger = ({
  className,
  "aria-label": ariaLabel,
  ...props
}: ImageViewerTriggerProps) => {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-label={ariaLabel || t("ImagePreview")}
      className={cn(
        // A keyboard user still sees where the focus is: the ring the
        // question panel's rows use, drawn inside, since the picture's
        // containers clip what overflows them.
        "block cursor-zoom-in overflow-hidden border-none bg-transparent p-0 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--input-active-border-color)]",
        className
      )}
      {...props}
    />
  );
};

export { ImageViewerTrigger };
