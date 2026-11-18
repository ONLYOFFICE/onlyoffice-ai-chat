import React from "react";
import { cn } from "../../../shared/utils";
import { useWidgetConfig } from "../../../widget-config";
import { DropdownMenu } from "../dropdown";
import type { DropDownItemProps } from "../dropdown-item/DropDownItem.types";
import { Icon } from "../icon";

export type ComboBoxProps = {
  placeholder?: string;
  value?: string;
  /**
   * Short text shown right after the value (e.g. the model's reasoning
   * depth). The value truncates to make room; the suffix truncates only
   * once the value has no width left to give.
   */
  valueSuffix?: string;
  className?: string;
  isError?: boolean;
  withoutBg?: boolean;
  disabled?: boolean;
  items: DropDownItemProps[];
  /**
   * Rows pinned below the scrolling list; never filtered by the search.
   * See `DropdownMenuProps.footerItems`.
   */
  footerItems?: DropDownItemProps[];
  searchable?: boolean;
  searchPlaceholder?: string;
  /**
   * When true (default) the dropdown matches the trigger width (min 150px).
   * Set to false to size the panel to its content (`w-fit`).
   */
  matchTriggerWidth?: boolean;
  /** Extra classes applied to the dropdown panel (e.g. min width). */
  contentClassName?: string;
  /** Caps the dropdown panel width (px number or CSS length). */
  maxWidth?: number | string;
  /**
   * Icon name for the trigger's chevron/arrow. When omitted, falls back to the
   * `comboBoxArrowIcon` widget config and then to the bundled `"arrow"`.
   */
  arrowIcon?: string;
  /** See `DropdownMenuProps.navigation`. */
  navigation?: "flyout" | "drilldown";
  /**
   * Test hook for the trigger; the panel gets `<id>-menu` and the search field
   * `<id>-search-input`. Defaults to `"combo-box"`.
   */
  "data-testid"?: string;
  /** Controlled open state; the combo box keeps its own when left out. */
  open?: boolean;
  /** Fired when the trigger asks to open or the panel to close. */
  onOpenChange?: (open: boolean) => void;
};

const ComboBox = ({
  placeholder,
  value,
  valueSuffix,
  className,
  isError,
  withoutBg,
  disabled,
  items,
  footerItems,
  searchable,
  searchPlaceholder,
  matchTriggerWidth = true,
  contentClassName,
  maxWidth,
  arrowIcon,
  navigation,
  "data-testid": dataTestId = "combo-box",
  open,
  onOpenChange,
}: ComboBoxProps) => {
  const [ownOpen, setOwnOpen] = React.useState(false);
  const isOpen = open ?? ownOpen;
  const [searchQuery, setSearchQuery] = React.useState("");
  const { comboBoxArrowIcon } = useWidgetConfig();
  // Explicit prop wins (e.g. the model selector passes its own icon), then
  // the host's combobox-wide config, then the bundled default.
  const resolvedArrowIcon = arrowIcon ?? comboBoxArrowIcon ?? "arrow";
  const hasSuffix = !!value && !!valueSuffix;

  const handleOpenChange = (next: boolean) => {
    if (!next) setSearchQuery("");
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };

  const visibleItems =
    searchable && searchQuery
      ? items.filter((item) =>
          item.text.toLowerCase().includes(searchQuery.toLowerCase())
        )
      : items;

  const searchHeader = searchable ? (
    <div className="px-[var(--combo-box-search-padding-x,8px)] pb-[var(--combo-box-search-padding-bottom,4px)]">
      <input
        autoFocus
        data-testid={`${dataTestId}-search-input`}
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        placeholder={searchPlaceholder}
        className={cn(
          "w-full h-[var(--combo-box-search-input-height,24px)] px-[var(--combo-box-search-input-padding-x,4px)] rounded-[4px]",
          "leading-[var(--lh-16)] text-[var(--input-color)]",
          "bg-[var(--input-background-color)] border border-[var(--input-border-color)]",
          "placeholder:text-[var(--input-placeholder-color)]",
          "focus:outline-none focus:border-[var(--input-active-border-color)]"
        )}
      />
    </div>
  ) : undefined;

  return (
    <DropdownMenu
      open={isOpen}
      onOpenChange={handleOpenChange}
      trigger={
        <div
          data-testid={dataTestId}
          // Radix clones this div through `asChild` and gives it no role, so
          // without one it reads as a plain gap. The chat composer focuses its
          // textarea on any click that doesn't land on a control (it matches
          // `[role='combobox']`), and the menu is non-modal (see `modal`
          // below), so it dismisses on focus leaving it: the click that opened
          // the model panel closed it again (Bug 84070).
          role="combobox"
          aria-expanded={isOpen}
          className={cn(
            "h-[var(--combo-box-height,24px)] rounded-[var(--input-border-radius)] ps-[var(--combo-box-padding-start,4px)] pe-[var(--combo-box-padding-end,0px)] box-border",
            "cursor-pointer flex items-center justify-between",
            "text-[var(--input-color)] leading-[var(--lh-16)]",
            withoutBg
              ? ""
              : isOpen
                ? "border bg-[var(--input-background-color)] border-[var(--input-active-border-color)]"
                : "border bg-[var(--input-background-color)] border-[var(--input-border-color)] hover:bg-[var(--input-hover-background-color)] hover:border-[var(--input-hover-border-color)]",
            className,
            disabled || items.length + (footerItems?.length ?? 0) === 0
              ? "cursor-not-allowed pointer-events-none opacity-50"
              : ""
          )}
          style={{
            borderColor: isError ? "var(--border-error)" : undefined,
          }}
        >
          <span
            dir="auto"
            className={cn(
              "min-w-0 truncate",
              // Flex shrink is weighted, so this lopsided factor makes the
              // value give up its width before the suffix loses any.
              hasSuffix && "shrink-[9999]",
              disabled
                ? "text-[var(--input-placeholder-color)]"
                : "text-[var(--input-color)]"
            )}
          >
            {value || placeholder}
          </span>
          {hasSuffix ? (
            <span
              dir="auto"
              data-testid={`${dataTestId}-value-suffix`}
              className={cn(
                // Truncates too, as a last resort: a suffix that refused to
                // shrink would push the trigger past a narrow container.
                "min-w-0 truncate ms-[var(--combo-box-value-suffix-gap,6px)] me-auto",
                disabled
                  ? "text-[var(--input-placeholder-color)]"
                  : "text-[var(--text-secondary)]"
              )}
            >
              {valueSuffix}
            </span>
          ) : null}
          <div className="flex items-center justify-center h-[var(--combo-box-height,24px)] w-[var(--combo-box-arrow-container-width,16px)] shrink-0">
            <Icon
              name={resolvedArrowIcon}
              color="var(--icon-normal)"
              width={7}
              height={4}
              isStroke
              className={cn("transition-transform", {
                "rotate-180": isOpen,
              })}
            />
          </div>
        </div>
      }
      matchTriggerWidth={matchTriggerWidth}
      contentClassName={contentClassName}
      maxWidth={maxWidth}
      data-testid={`${dataTestId}-menu`}
      headerContent={searchHeader}
      items={visibleItems}
      footerItems={footerItems}
      variant="combobox"
      navigation={navigation}
      // Radix menus are modal by default, which parks `pointer-events: none`
      // on the body while the panel is open. Comboboxes sit side by side (the
      // model assignment rows, the model config form), and there a click on
      // the next trigger is swallowed: the first click only dismisses this
      // panel, so opening the next one takes two. A combobox has nothing to
      // guard against outside interaction, so it opts out of modality.
      modal={false}
    />
  );
};

export { ComboBox };
