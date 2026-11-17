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
  /** Second-level rows; when set and not empty, the row opens them. */
  items?: ComposerMenuItem[];
  /** A divider line between groups of rows; the other fields are ignored. */
  isSeparator?: boolean;
}
