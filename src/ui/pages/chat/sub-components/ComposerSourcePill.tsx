import React from "react";
import { useComponents } from "../../../providers/ComponentsProvider";
import { cn } from "../../../../shared/utils";

export type ComposerSourceKind = "skills" | "knowledge" | "context";

const ICONS: Record<ComposerSourceKind, string> = {
  skills: "source-skills",
  knowledge: "source-knowledge",
  context: "source-context",
};

// Filled pills take their role's tint; every role has its own token set so a
// host can repaint one without touching the others.
const FILLED: Record<ComposerSourceKind, string> = {
  skills:
    "bg-[var(--chat-source-skills-background-color)] text-[var(--chat-source-skills-color)]",
  knowledge:
    "bg-[var(--chat-source-knowledge-background-color)] text-[var(--chat-source-knowledge-color)]",
  context:
    "bg-[var(--chat-source-context-background-color)] text-[var(--chat-source-context-color)]",
};

type ComposerSourcePillProps = {
  kind: ComposerSourceKind;
  /** The room or folder name, or the slot's name while it is empty. */
  label: string;
  /** An empty slot: dashed, muted, no chevron. */
  empty?: boolean;
  /** Short trailing detail, such as "4/5" switched-on skills. */
  meta?: string;
  isOpen?: boolean;
  title?: string;
  "data-testid"?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "title">;

/**
 * One source slot above the composer input: a tinted pill for a connected
 * skills room, knowledge base or context folder, or a dashed placeholder
 * naming the slot while nothing is connected. The role glyph keeps its color
 * in both states, so an empty slot already says what it will hold.
 *
 * Rendered as a `div` with `role="button"` so it can serve as a Radix
 * dropdown trigger as well as a plain button.
 */
const ComposerSourcePill = React.forwardRef<
  HTMLDivElement,
  ComposerSourcePillProps
>(({ kind, label, empty, meta, isOpen, title, className, ...rest }, ref) => {
  const { IconButton } = useComponents();

  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      title={title ?? label}
      data-source-kind={kind}
      data-empty={empty || undefined}
      // The dropdown trigger slot hands in its own text color; it goes first
      // so the role's paint wins the merge.
      className={cn(
        className,
        "inline-flex items-center gap-[4px] min-w-0 box-border cursor-pointer select-none outline-none",
        "h-[var(--chat-source-height,28px)] max-w-[var(--chat-composer-room-max-width,220px)] ps-[2px] pe-[10px]",
        "rounded-[var(--chat-source-border-radius,14px)] border transition-colors",
        "text-[length:var(--chat-model-selector-font-size,var(--fs-12,12px))] leading-[var(--lh-16)]",
        "focus-visible:border-[var(--input-active-border-color)]",
        empty
          ? cn(
              "border-dashed bg-transparent text-[var(--chat-source-empty-color)] hover:bg-[var(--chat-composer-room-hover-background-color)]",
              isOpen
                ? "border-[var(--input-active-border-color)]"
                : "border-[var(--chat-source-empty-border-color)]"
            )
          : cn(
              FILLED[kind],
              "pe-[6px] hover:brightness-[var(--chat-source-hover-brightness,0.97)]",
              isOpen
                ? "border-[var(--input-active-border-color)]"
                : "border-transparent"
            )
      )}
      {...rest}
    >
      <IconButton
        iconName={ICONS[kind]}
        size={24}
        color={`var(--chat-source-${kind}-icon-color)`}
        insideElement
        disableHover
        className="shrink-0"
      />
      <span dir="auto" className="min-w-0 truncate">
        {label}
      </span>
      {meta ? (
        <span className="shrink-0 opacity-75 tabular-nums">{meta}</span>
      ) : null}
      {empty ? null : (
        <IconButton
          iconName="arrow"
          size={16}
          width={7}
          height={4}
          color={`var(--chat-source-${kind}-color)`}
          isStroke
          insideElement
          disableHover
          className={cn("shrink-0 transition-transform", {
            "rotate-180": isOpen,
          })}
        />
      )}
    </div>
  );
});

ComposerSourcePill.displayName = "ComposerSourcePill";

export { ComposerSourcePill };
