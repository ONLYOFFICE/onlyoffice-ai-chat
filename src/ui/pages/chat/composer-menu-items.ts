import type { ReactNode } from "react";
import type { IconName } from "../../providers/ImagesProvider";

/**
 * One row of a list the host builds for the composer's "+" menu — the
 * Skill sets, Knowledge bases and Data sources submenus
 * ({@link WidgetConfig.composerSkills} and its siblings).
 *
 * The list is the submenu's first level. A row with `items` opens a second
 * level; the rows of that level are leaves — their own `items` are ignored,
 * so a list is at most two levels deep.
 */
export interface ComposerMenuItem {
  id: string;
  text: string;
  icon?: IconName | (string & {}) | ReactNode;
  /**
   * Draws a check mark at the end of the row — the entry is in use, such as
   * a room connected to the chat. The host owns that state and passes it in
   * again after a click changes it.
   */
  checked?: boolean;
  /** Runs on a click on a leaf row; the whole "+" menu closes first. */
  onClick?: () => void | Promise<void>;
  /**
   * A control at the end of the row - the bin that disconnects a listed
   * source. Using it runs only its own `onClick`: the row's does not run
   * and the menu stays open, so the host drops the row and passes the list
   * in again.
   */
  trailingAction?: ComposerMenuItemAction;
  /**
   * `"link"` draws the row's text and icon in the link colour - the
   * "Manage ..." row that ends a list. It is clicked as any other row.
   */
  tone?: "default" | "link";
  /** Second-level rows; when set and not empty, the row opens them. */
  items?: ComposerMenuItem[];
  /** A divider line between groups of rows; the other fields are ignored. */
  isSeparator?: boolean;
}

/** The control at the end of a {@link ComposerMenuItem}. */
export interface ComposerMenuItemAction {
  /** An icon name of the widget (`"btn-remove"` for a bin) or the host's element. */
  icon: IconName | (string & {}) | ReactNode;
  /** What the control does ("Remove Company policies"): its accessible name and tooltip. */
  label: string;
  onClick: () => void | Promise<void>;
}
