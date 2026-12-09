import type React from "react";

/**
 * A control drawn at the end of a row, beside the row's own action — the
 * bin that disconnects a listed source. Using it runs only its handler: the
 * row's `onClick` does not run and the menu stays open.
 */
export type DropDownItemTrailingAction = {
  /** An icon name of the widget, or an element the host draws. */
  icon: string | React.ReactNode;
  /** What the control does ("Remove Company policies"): its accessible name and tooltip. */
  label: string;
  onClick: () => void;
  /** Test hook. Defaults to the row's test id with `-action`. */
  "data-testid"?: string;
};

export type DropDownItemProps = {
  text: string;
  onClick: (e: Event) => void;

  icon?: string | React.ReactNode;
  iconSize?: number;
  iconColor?: string;

  trailingIcon?: string | React.ReactNode;
  trailingIconSize?: number;
  /** See {@link DropDownItemTrailingAction}. */
  trailingAction?: DropDownItemTrailingAction;
  /**
   * `"link"` draws the label and the icon in the link colour — a row that
   * opens something to manage the list it ends ("Manage sources..."). The
   * row behaves as any other.
   */
  tone?: "default" | "link";
  /**
   * Secondary text pinned to the end of the label area, before the submenu
   * chevron — the current value of a row that opens a picker ("Effort ·
   * Medium").
   */
  trailingText?: string;

  id?: string;
  /** Test hook for the row. Defaults to `"dropdown-item"`. */
  "data-testid"?: string;
  isActive?: boolean;
  isSeparator?: boolean;
  /**
   * The row is shown dimmed and takes no pointer or keyboard selection —
   * for a row whose data is still being read.
   */
  disabled?: boolean;

  withToggle?: boolean;
  toggleChecked?: boolean;
  onToggleChange?: (checked: boolean) => void;
  toggleDisabled?: boolean;

  subMenu?: DropDownItemProps[];
  /**
   * A level the caller draws instead of `subMenu` rows - a list with its
   * own caption, groups and controls. The row opens it as it would a
   * `subMenu` (a flyout, or a drilled-in level); what happens inside is the
   * content's own: a click there neither selects a row nor closes the menu.
   */
  subMenuContent?: React.ReactNode;
  /**
   * Drawn above the rows of this row's `subMenu` level - a caption and a
   * line saying what the list is for. It is not a row: it takes no hover,
   * no selection and no place in the keyboard walk.
   */
  subMenuHeader?: React.ReactNode;
  subMenuClassName?: string;
  /**
   * Height cap for this row's `subMenu` only, replacing the menu's default
   * `min(--dropdown-menu-max-height, available height)`. Applies in both
   * navigation modes — the
   * flyout it opens, or the drilled-in level that replaces the menu. Other
   * levels keep the default.
   */
  subMenuMaxHeight?: number | string;
  /**
   * Width cap for this row's level only, replacing the default
   * `min(--dropdown-menu-max-width, available width)` - for a
   * `subMenuContent` that is wider than a list of rows.
   */
  subMenuMaxWidth?: number | string;
  subMenuIcon?: string;
  subMenuIconSize?: number;

  checked?: boolean;

  /**
   * Tooltip shown on the row's label (not the whole row), below it, wrapped
   * at 272px — e.g. a recent file's full path.
   */
  tooltipText?: string;
  /**
   * Show the full `text` in a tooltip when the label is clipped by its
   * ellipsis — for user-named rows (saved prompts, folders) whose names can
   * outgrow the menu width. Ignored when `tooltipText` is set.
   */
  withTruncateTooltip?: boolean;

  withSpace?: boolean;

  /**
   * Visual context the item is rendered in. "combobox" keeps symmetric
   * padding (matching the trigger field); "menu" (default) uses the
   * icon-aware horizontal padding driven by the `--dropdown-item-*`
   * tokens. Set automatically by `DropdownMenu` / `ComboBox`.
   */
  variant?: "menu" | "combobox";

  /**
   * How this row presents its `subMenu`. Set automatically by `DropdownMenu`
   * from its own mode; a value set on the item overrides that mode for this
   * row alone.
   * - `"flyout"` (default) — the row renders its own nested side flyout.
   * - `"drilldown"` — the row does NOT render a flyout; instead it shows a
   *   drill indicator and calls `onDrill` to ask the parent menu to descend.
   */
  navigation?: "flyout" | "drilldown";
  /**
   * Called when a `"drilldown"` row should descend into its `subMenu`. The
   * parent `DropdownMenu` owns the navigation stack and supplies this.
   */
  onDrill?: () => void;

  withAbout?: boolean;
  aboutContent?: React.ReactNode;
};
