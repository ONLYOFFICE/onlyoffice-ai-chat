import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { useWidgetConfig } from "../../../../widget-config";
import { ComposerSourcePill } from "./ComposerSourcePill";

/**
 * The Folder slot of the sources row: the folder connected as the round's
 * context through the host's picker, as a grey pill named after the folder
 * (its path in the tooltip). The pill's menu opens the folder in the host
 * (`onOpenFolderContext`), swaps it through the picker ("Change folder")
 * and disconnects it. While none is connected it is an empty "Folder" pill
 * that opens the host's picker, with a tooltip saying what the folder does
 * for the chat — or nothing, for a host without a picker
 * (`onPickFolderContext` unset).
 */
const ComposerActionFolderContext = () => {
  const { DropdownMenu, IconButton } = useComponents();
  const { t } = useI18n();
  const { onPickFolderContext, onOpenFolderContext } = useWidgetConfig();
  const { useCloudsStore } = useStores();
  const [isOpen, setIsOpen] = React.useState(false);

  const selected = useCloudsStore((s) => s.selectedFolderContext);
  const clearFolderContext = useCloudsStore((s) => s.clearFolderContext);

  if (!selected) {
    if (!onPickFolderContext) return null;
    return (
      <ComposerSourcePill
        kind="context"
        label={t("FolderSource")}
        title={t("FolderContextHint")}
        empty
        data-testid="composer-folder-context-empty"
        onClick={() => onPickFolderContext()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          onPickFolderContext();
        }}
      />
    );
  }

  const { cloud, room: folder } = selected;
  const label = t("FolderContextLabel").replace("{{name}}", () => folder.name);

  // The folder itself is the menu's row; the picker and the way out are
  // pinned below it, as in the rooms' menu.
  const items: DropDownItemProps[] = [];
  if (onOpenFolderContext) {
    items.push({
      id: "open-folder-context",
      text: folder.path ?? folder.name,
      withTruncateTooltip: true,
      "data-testid": "composer-folder-context-open",
      icon: (
        <IconButton
          iconName="source-context"
          size={24}
          color="var(--chat-source-context-icon-color)"
          disableHover
        />
      ),
      onClick: () => {
        setIsOpen(false);
        onOpenFolderContext(cloud, folder);
      },
    });
  }

  const footerItems: DropDownItemProps[] = [];
  if (onPickFolderContext) {
    footerItems.push({
      id: "change-folder-context",
      text: t("ChangeFolder"),
      "data-testid": "composer-folder-context-change",
      onClick: () => {
        setIsOpen(false);
        onPickFolderContext();
      },
    });
  }
  footerItems.push({
    id: "disconnect-folder-context",
    text: t("DisconnectFolderContext"),
    "data-testid": "composer-folder-context-disconnect",
    onClick: () => {
      setIsOpen(false);
      clearFolderContext();
    },
  });
  if (items.length > 0) {
    footerItems.unshift({
      text: "",
      onClick: () => {
        // ignore
      },
      isSeparator: true,
    });
  }

  const trigger = (
    <ComposerSourcePill
      kind="context"
      label={folder.name}
      title={folder.path ? `${label}\n${folder.path}` : label}
      isOpen={isOpen}
      data-testid="composer-folder-context-button"
    />
  );

  return (
    <DropdownMenu
      trigger={trigger}
      items={items}
      footerItems={footerItems}
      open={isOpen}
      onOpenChange={setIsOpen}
      side="bottom"
      align="start"
      data-testid="composer-folder-context-menu"
      contentClassName="min-w-[var(--chat-composer-room-menu-min-width,240px)]"
      maxWidth="min(var(--chat-composer-room-menu-max-width,var(--dropdown-menu-max-width,300px)), var(--radix-dropdown-menu-content-available-width))"
    />
  );
};

export { ComposerActionFolderContext };
