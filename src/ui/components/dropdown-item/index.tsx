import { Item } from "@radix-ui/react-dropdown-menu";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../providers/LocalesProvider";
import { cn } from "../../../shared/utils";
import { useTheme } from "../../providers/ThemeProvider/context";
import { DropdownMenu } from "../dropdown";
import { HelpButton } from "../help-button";
import { Icon } from "../icon";
import { IconButton } from "../icon-button";
import { ToggleButton } from "../toggle-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../tooltip";
import { useIsTruncated } from "../../hooks/useIsTruncated";
import { useWidgetConfig } from "../../../widget-config";
import type { DropDownItemProps } from "./DropDownItem.types";

const SUBMENU_WIDTH = 300;

// The colour of a `tone: "link"` row's label and icon.
const LINK_COLOR = "var(--drop-down-menu-item-link-color,var(--text-link))";
const SUBMENU_MARGIN = 8;

// Horizontal padding per row layout, as overridable CSS tokens (see
// styles/index.css for the defaults). The start and end edges are resolved
// independently from the row's "kind"; combobox keeps its own symmetric pair.
const START_PADDING = {
  combobox: "ps-[var(--dropdown-item-padding-start-combobox,8px)]",
  icon: "ps-[var(--dropdown-item-padding-start-icon,4px)]",
  text: "ps-[var(--dropdown-item-padding-start-text,16px)]",
} as const;

const END_PADDING = {
  combobox: "pe-[var(--dropdown-item-padding-end-combobox,8px)]",
  control: "pe-[var(--dropdown-item-padding-end-control,8px)]",
  icon: "pe-[var(--dropdown-item-padding-end-icon,20px)]",
  text: "pe-[var(--dropdown-item-padding-end-text,16px)]",
} as const;

// Whether `menu` is a flyout opened from inside `submenu`, at any depth.
// Flyouts are portaled, so DOM containment can't tell: follow each menu's
// trigger (Radix labels the content by its trigger's id) back up the chain.
// A sibling row's flyout never reaches `submenu`, so it doesn't count.
const isDescendantMenu = (menu: Element, submenu: Element) => {
  const root = menu.getRootNode() as Document | ShadowRoot;
  let current: Element | null = menu;
  while (current && current !== submenu) {
    const triggerId: string | null = current.getAttribute("aria-labelledby");
    const trigger: HTMLElement | null = triggerId
      ? root.getElementById(triggerId)
      : null;
    current = trigger?.closest(".dropdown-menu") ?? null;
  }
  return current === submenu;
};

// The open hint popovers of `menu`'s rows. They are portaled as well, so the
// only link back to their row is the trigger's `aria-describedby`, which
// Radix points at the content (or a hidden node inside it) while open.
const openHintsOf = (menu: Element) => {
  const root = menu.getRootNode() as Document | ShadowRoot;
  return Array.from(
    menu.querySelectorAll("[data-slot='tooltip-trigger'][aria-describedby]")
  ).flatMap((trigger) => {
    const id = trigger.getAttribute("aria-describedby");
    const hint = id
      ? root.getElementById(id)?.closest("[data-slot='tooltip-content']")
      : null;
    return hint ? [hint] : [];
  });
};

const containsPoint = (el: Element, x: number, y: number) => {
  const rect = el.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
};

const DropDownItem = ({
  text,
  icon,
  iconSize = 24,
  onClick,
  isActive,
  isSeparator,
  withToggle,
  toggleChecked,
  onToggleChange,
  toggleDisabled,
  trailingIcon,
  trailingIconSize = 16,
  trailingText,
  trailingAction,
  tone = "default",
  subMenu,
  subMenuContent,
  subMenuHeader,
  subMenuClassName,
  subMenuMaxHeight,
  subMenuMaxWidth,
  subMenuIcon,
  subMenuIconSize,
  checked,
  disabled,
  tooltipText,
  withTruncateTooltip,
  withSpace,
  withAbout,
  aboutContent,
  variant = "menu",
  navigation = "flyout",
  onDrill,
  "data-testid": dataTestId = "dropdown-item",
}: DropDownItemProps) => {
  const { isRTL } = useI18n();
  const { portalContainer } = useTheme();
  const { aboutButtonSize = 20 } = useWidgetConfig();

  const [isSubMenuOpen, setIsSubMenuOpen] = useState(false);
  const [submenuSide, setSubmenuSide] = useState<"left" | "right" | "top">(
    isRTL ? "left" : "right"
  );
  const [submenuAlign, setSubmenuAlign] = useState<"start" | "end">("start");

  const itemRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const mouseMoveRef = useRef<((e: MouseEvent) => void) | null>(null);

  // Only offer the label tooltip when `truncate` actually clips the text.
  const { ref: labelRef, isTruncated: isLabelTruncated } =
    useIsTruncated<HTMLSpanElement>();

  useEffect(() => {
    return () => {
      if (mouseMoveRef.current) {
        window.removeEventListener("mousemove", mouseMoveRef.current);
        mouseMoveRef.current = null;
      }
    };
  }, []);

  if (isSeparator)
    // A 1px-tall background bar rounds away at fractional zoom levels; a top
    // border is snapped to the device pixel grid by the browser and stays
    // visible across scales.
    return (
      <div className="w-full border-t border-[var(--drop-down-menu-separator-color)] my-[var(--dropdown-separator-margin-y,4px)] shrink-0" />
    );

  const isDrill = navigation === "drilldown";
  // A level of rows, or one the caller draws (`subMenuContent`).
  const opensLevel = Boolean(subMenu || subMenuContent);

  const onSelect = (e: Event) => {
    if (withToggle) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    // Drill-down: a folder row (has subMenu, no explicit "more" icon) descends
    // in place instead of running a leaf action; keep the menu open. A
    // subMenuIcon row keeps its own leaf onClick and drills via the icon only.
    if (isDrill && opensLevel && !subMenuIcon) {
      e.preventDefault();
      onDrill?.();
      return;
    }
    // Flyout: a click (or Enter) on such a row opens its flyout, as hovering
    // does, and must not select the row — Radix would close the whole menu
    // the row sits in.
    if (opensLevel && !subMenuIcon) {
      e.preventDefault();
      handleMouseEnter();
      return;
    }
    onClick(e);
  };

  // Use `Element` (not `HTMLElement`): clicking the about/help button hits
  // its inner `<svg>` icon, which is an `SVGElement` — `instanceof
  // HTMLElement` would be false and the guard would be skipped. `Element`
  // covers both and still exposes `.closest`.
  const isAboutClick = (e: React.MouseEvent) =>
    e.target instanceof Element &&
    Boolean(
      e.target.closest("[data-slot='tooltip-trigger']") ||
      e.target.closest("[data-slot='tooltip-content']")
    );

  const handleToggleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    if (isAboutClick(e)) return;

    if (toggleDisabled) return;

    onToggleChange?.(!toggleChecked);
  };

  // A click on the row's about/help button bubbles up to the Radix item,
  // whose own click handler would select the row: run the leaf action, drill
  // into the submenu, or close the menu — and the hint popover with it.
  // Radix composes this handler before its own and skips selection once the
  // event is default-prevented, so the hint opens and the row stays put.
  const handleRowClick = (e: React.MouseEvent) => {
    if (!withAbout || !isAboutClick(e)) return;
    e.stopPropagation();
    e.preventDefault();
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!itemRef.current || !submenuRef.current) return;

    const mouseX = e.clientX;
    const mouseY = e.clientY;

    const itemRect = itemRef.current.getBoundingClientRect();
    const submenuRect = submenuRef.current?.getBoundingClientRect();

    const isInsideItem =
      mouseX >= itemRect.left &&
      mouseX <= itemRect.right &&
      mouseY >= itemRect.top &&
      mouseY <= itemRect.bottom;

    const isInsideSubmenu =
      submenuRect &&
      mouseX >= submenuRect.left &&
      mouseX <= submenuRect.right &&
      mouseY >= submenuRect.top &&
      mouseY <= submenuRect.bottom;

    // Only this row's own deeper flyouts keep it open. Counting every other
    // menu let a sibling row's flyout hold this one open, so hovering from
    // Effort onto Permissions left both submenus showing.
    const submenu = submenuRef.current;
    const nestedDropdowns = Array.from(
      document.querySelectorAll(".dropdown-menu")
    ).filter((el) => el !== submenu && isDescendantMenu(el, submenu));
    const isInsideNestedDropdown = nestedDropdowns.some((el) =>
      containsPoint(el, mouseX, mouseY)
    );

    // A row's hint popover (the "i" next to a submenu option) floats outside
    // the flyout; the pointer has to cross into it to reach its buttons, so
    // leaving for it must not close the flyout and the hint with it.
    const isInsideHint = [submenu, ...nestedDropdowns]
      .flatMap(openHintsOf)
      .some((el) => containsPoint(el, mouseX, mouseY));

    if (
      !isInsideItem &&
      !isInsideSubmenu &&
      !isInsideNestedDropdown &&
      !isInsideHint
    ) {
      setIsSubMenuOpen(false);
      window.removeEventListener("mousemove", handleMouseMove);
      mouseMoveRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    if (isSubMenuOpen || !opensLevel) return;
    if (!itemRef.current) return;

    const rect = itemRef.current.getBoundingClientRect();
    const container = portalContainer ?? document.documentElement;
    const cRect = container.getBoundingClientRect();

    const spaceRight = cRect.right - rect.right;
    const spaceLeft = rect.left - cRect.left;

    const preferred = isRTL ? "left" : "right";
    const opposite = isRTL ? "right" : "left";
    const preferSpace = isRTL ? spaceLeft : spaceRight;
    const oppositeSpace = isRTL ? spaceRight : spaceLeft;

    let side: "left" | "right" | "top";
    let align: "start" | "end" = "start";

    if (preferSpace >= SUBMENU_WIDTH + SUBMENU_MARGIN) {
      side = preferred;
    } else if (oppositeSpace >= SUBMENU_WIDTH + SUBMENU_MARGIN) {
      side = opposite;
    } else {
      side = "top";
      if (rect.left + SUBMENU_WIDTH > cRect.right - SUBMENU_MARGIN) {
        align = "end";
      }
    }

    setSubmenuSide(side);
    setSubmenuAlign(align);
    setIsSubMenuOpen(true);
    mouseMoveRef.current = handleMouseMove;
    window.addEventListener("mousemove", handleMouseMove);
  };

  const isHorizontalSide = submenuSide === "left" || submenuSide === "right";

  // Whether the row ends with an interactive control (these sit on the end
  // edge and supply their own visual weight, so the row's end padding tightens).
  const hasTrailingControl = Boolean(
    trailingIcon ||
    trailingText ||
    trailingAction ||
    opensLevel ||
    checked ||
    (withToggle && onToggleChange) ||
    withAbout
  );
  const hasLeadingIcon = Boolean(icon) || Boolean(withSpace);
  const isCombobox = variant === "combobox";

  // A string icon maps to an always-rendering IconButton, but an element icon
  // can itself render to null — and there's no way to know that before React
  // renders it. So for element icons we let CSS correct the row: when the
  // leading slot ends up empty the row falls back to text-row indentation
  // (see the `:has(.dd-leading:empty)` variants below). `withSpace`
  // deliberately reserves the icon column with no icon, so it must keep the
  // icon indentation — hence gating on an element icon, not on the empty slot.
  const isElementIcon = Boolean(icon) && typeof icon !== "string";

  // Classify each edge into a row "kind", then look up its padding class.
  // Start: icon rows indent less than plain text rows. End: a trailing control
  // tightens the edge; otherwise it mirrors the start (icon vs text). Combobox
  // overrides both with its own symmetric padding.
  const startKind = isCombobox ? "combobox" : hasLeadingIcon ? "icon" : "text";
  const endKind = isCombobox
    ? "combobox"
    : hasTrailingControl
      ? "control"
      : hasLeadingIcon
        ? "icon"
        : "text";

  const paddingClass = cn(START_PADDING[startKind], END_PADDING[endKind]);

  const isLink = tone === "link";

  const labelText = (
    <span
      ref={withTruncateTooltip ? labelRef : undefined}
      dir="auto"
      className={cn(
        "truncate [font-weight:var(--dropdown-item-font-weight,400)]",
        isLink
          ? "text-[var(--drop-down-menu-item-link-color,var(--text-link))]"
          : "text-[var(--drop-down-menu-item-color)]",
        withSpace ? "ms-[var(--dropdown-item-label-space,28px)]" : "",
        isElementIcon
          ? "[.dd-leading:empty+&]:ms-[var(--dropdown-item-label-space,28px)]"
          : "",
        trailingIcon ? "flex-1" : ""
      )}
    >
      {text}
    </span>
  );

  // `tooltipText` always gets a tooltip; otherwise the label gains one only
  // once `truncate` actually clips it. Either way it hangs on the label, not
  // the row: Radix focuses a menu row the moment the pointer moves onto it,
  // and a tooltip opens on its trigger's focus with no hover delay, so on the
  // row it would flash on every row the pointer crossed. Below the label, it
  // leaves the row above (often a same-named file) in view. The trigger's
  // `data-slot` is overridden so `isAboutClick` doesn't mistake a click on the
  // label for a click on the row's about/help button.
  const labelTooltip =
    tooltipText ?? (withTruncateTooltip && isLabelTruncated ? text : null);
  const label = labelTooltip ? (
    <Tooltip>
      <TooltipTrigger asChild data-slot="dropdown-item-label">
        {labelText}
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="start"
        sideOffset={4}
        // A long unbroken value (a file path) wraps instead of running off
        // the screen; the content keeps its line breaks.
        className="max-w-[272px] break-words"
      >
        {/* The content takes its direction from the UI language: in an RTL
            locale a path's leading "/" would jump to the other end. */}
        <span dir="auto">{labelTooltip}</span>
      </TooltipContent>
    </Tooltip>
  ) : (
    labelText
  );

  return (
    <Item
      className={cn(
        "dropdown-menu-item group",
        "flex items-center justify-between gap-[var(--dropdown-item-gap,10px)] min-w-0 w-full max-w-full min-h-[var(--dropdown-item-height,26px)] h-[var(--dropdown-item-height,26px)] select-none cursor-pointer",
        paddingClass,
        "outline-none focus:outline-none focus-visible:outline-none ring-0 focus:ring-0 focus-visible:ring-0 border-0",
        "hover:bg-[var(--drop-down-menu-item-hover-color)] hover:text-[var(--drop-down-menu-item-hover-color)]",
        "data-[disabled]:opacity-50 data-[disabled]:pointer-events-none",
        isActive || (opensLevel && isSubMenuOpen)
          ? "bg-[var(--drop-down-menu-item-active-color)] text-[var(--drop-down-menu-item-active-color)]"
          : ""
      )}
      disabled={disabled}
      onSelect={withToggle ? (e) => e.preventDefault() : onSelect}
      onClick={withToggle ? handleToggleClick : handleRowClick}
      onMouseEnter={!isDrill && !subMenuIcon ? handleMouseEnter : undefined}
      ref={itemRef}
      dir={isRTL ? "rtl" : "ltr"}
      data-testid={dataTestId}
    >
      <div
        className={cn(
          "flex items-center gap-[var(--dropdown-item-content-gap,4px)] min-w-0 flex-1"
        )}
      >
        {/* `display: contents` so the icon stays a direct flex child (gap
            intact); when the icon renders null the wrapper has no children,
            so it produces no box (no stray gap) and matches `:empty`. */}
        <span className="dd-leading contents">
          {icon && typeof icon === "string" ? (
            <IconButton
              iconName={icon}
              size={iconSize}
              disableHover
              color={isLink ? LINK_COLOR : undefined}
            />
          ) : (
            (icon ?? null)
          )}
        </span>
        {label}
        {trailingIcon && typeof trailingIcon === "string" ? (
          <IconButton
            iconName={trailingIcon}
            size={trailingIconSize}
            disableHover
            isStroke
          />
        ) : (
          (trailingIcon ?? null)
        )}
        {withAbout ? (
          <HelpButton
            size={aboutButtonSize}
            side="top"
            align="center"
            sideOffset={4}
            content={aboutContent}
            data-testid={`${dataTestId}-help-button`}
          />
        ) : null}
        {trailingText ? (
          <span
            dir="auto"
            className="ms-auto shrink-0 truncate ps-[var(--dropdown-item-gap,10px)] text-[var(--text-secondary)]"
          >
            {trailingText}
          </span>
        ) : null}
      </div>

      {opensLevel && isDrill ? (
        subMenuIcon ? (
          // "More"-style row: reveal on row hover/focus, click drills in.
          // stopPropagation so the row's own onSelect (leaf action) doesn't
          // also fire.
          <div
            className="pointer-coarse:opacity-100 opacity-0 group-hover:opacity-100 focus-within:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              onDrill?.();
            }}
          >
            <IconButton
              iconName={subMenuIcon}
              size={subMenuIconSize ?? 12}
              insideElement
              data-testid={`${dataTestId}-submenu-button`}
            />
          </div>
        ) : (
          // Folder-style row: a plain chevron indicator with no hover of its
          // own — the whole row is the drill target (via onSelect).
          <IconButton
            iconName="arrow.right"
            size={12}
            insideElement
            isStroke
            disableHover
            className={isRTL ? "rotate-180" : ""}
          />
        )
      ) : null}

      {opensLevel && !isDrill ? (
        <div
          onClick={subMenuIcon ? (e) => e.stopPropagation() : undefined}
          // The "more" trigger only reveals on row hover/focus (or while its
          // menu is open), kept in layout via opacity so the row doesn't shift.
          // The plain submenu chevron (no subMenuIcon) stays always visible.
          // On touch devices there is no hover, so it stays visible there too —
          // otherwise the submenu would be unreachable.
          className={
            subMenuIcon
              ? "pointer-coarse:opacity-100 opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100"
              : undefined
          }
        >
          <DropdownMenu
            trigger={
              <IconButton
                iconName={subMenuIcon ?? "arrow.right"}
                size={subMenuIconSize ?? 12}
                insideElement
                isStroke={!subMenuIcon}
                className={!subMenuIcon && isRTL ? "rotate-180" : ""}
                data-testid={`${dataTestId}-submenu-button`}
              />
            }
            items={subMenu ?? []}
            content={subMenuContent}
            headerContent={subMenuHeader}
            side={submenuSide}
            align={submenuAlign}
            // Above the row the flyout sits flush against it: the hover
            // tracking closes it the moment the pointer leaves both the row
            // and the flyout, so a gap there would drop it on the way up.
            sideOffset={isHorizontalSide ? 8 : 0}
            alignOffset={isHorizontalSide ? -8 : 0}
            open={subMenuIcon ? undefined : isSubMenuOpen}
            // The hover flyout is its own Radix root nested in the parent
            // menu. As a modal it would lock pointer events on everything
            // outside itself — the parent's rows included — for as long as
            // it is open, and it opens the moment the pointer enters this
            // row: a click on the row's about button never reached it. A
            // click-opened "more" menu keeps the modal default.
            modal={subMenuIcon ? undefined : false}
            contentClassName={subMenuClassName}
            maxHeight={subMenuMaxHeight}
            maxWidth={subMenuMaxWidth}
            dropdownRef={submenuRef}
            data-testid={`${dataTestId}-submenu`}
          />
        </div>
      ) : null}
      {checked ? (
        <IconButton iconName="checked" size={24} disableHover isStroke />
      ) : null}
      {trailingAction ? (
        <button
          type="button"
          aria-label={trailingAction.label}
          title={trailingAction.label}
          data-testid={trailingAction["data-testid"] ?? `${dataTestId}-action`}
          // Shown while the pointer is on the row, the keyboard is on it or
          // the focus is on the control; a touch screen keeps it shown.
          className="pointer-coarse:opacity-100 flex size-[24px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] border-0 bg-transparent p-0 text-[var(--icon-gray-secondary)] opacity-0 outline-none group-hover:opacity-100 group-data-[highlighted]:opacity-100 hover:text-[var(--drop-down-menu-item-color)] focus-visible:opacity-100 [&_svg_path]:fill-current [&_svg_path[stroke]]:fill-none [&_svg_path[stroke]]:stroke-current"
          // The row is a Radix item: a click that reached it would run the
          // row and close the menu. Default-prevented and stopped here, the
          // click is the control's alone.
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            trailingAction.onClick();
          }}
        >
          {typeof trailingAction.icon === "string" ? (
            <Icon name={trailingAction.icon} size={16} noColor />
          ) : (
            trailingAction.icon
          )}
        </button>
      ) : null}
      {withToggle && onToggleChange ? (
        <div onClick={(e) => e.stopPropagation()}>
          <ToggleButton
            checked={toggleChecked ?? false}
            onCheckedChange={onToggleChange}
            disabled={toggleDisabled}
            data-testid={`${dataTestId}-toggle`}
          />
        </div>
      ) : null}
    </Item>
  );
};

export { DropDownItem };
