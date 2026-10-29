import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { ComposerSourcePill } from "./ComposerSourcePill";
import { useWidgetConfig } from "../../../../widget-config";

/**
 * The connected knowledge bases in the composer's sources row, the way the
 * skills rooms show (ComposerActionRoom): one base as a pill with its name,
 * two and more as one "Knowledge" pill with the number of bases. The menu
 * lists the connected bases — a click opens one through the host
 * (`onOpenKnowledgeRoom`) — then the host's picker (`onPickKnowledgeRooms`,
 * "Change rooms") and the way out. Renders nothing while no knowledge base
 * is connected.
 */
const ComposerActionKnowledge = () => {
  const { DropdownMenu, IconButton } = useComponents();
  const { t } = useI18n();
  const { onPickKnowledgeRooms, onOpenKnowledgeRoom, hideKnowledgePicker } =
    useWidgetConfig();
  const { useCloudsStore } = useStores();
  const [isOpen, setIsOpen] = React.useState(false);

  const selected = useCloudsStore((s) => s.selectedKnowledgeFolders);
  const deselectKnowledgeFolder = useCloudsStore(
    (s) => s.deselectKnowledgeFolder
  );
  const clearKnowledgeFolder = useCloudsStore((s) => s.clearKnowledgeFolder);

  if (selected.length === 0) return null;

  const single = selected.length === 1 ? selected[0] : null;

  const items: DropDownItemProps[] = selected.map(({ cloud, room }) => ({
    id: `knowledge-room:${cloud}:${room.id}`,
    text: room.name,
    withTruncateTooltip: true,
    "data-testid": "composer-knowledge-item",
    icon: (
      <IconButton
        iconName="source-knowledge"
        size={24}
        color="var(--chat-source-knowledge-icon-color)"
        disableHover
      />
    ),
    onClick: () => {
      if (!onOpenKnowledgeRoom) return;
      setIsOpen(false);
      onOpenKnowledgeRoom(cloud, room);
    },
  }));

  // The picker and the way out are pinned below the bases, so a long list
  // scrolls while they stay in view.
  const footerItems: DropDownItemProps[] = [
    {
      text: "",
      onClick: () => {
        // ignore
      },
      isSeparator: true,
    },
  ];
  // With the picker switched off a base connected earlier can still be
  // disconnected, but not swapped for another.
  if (onPickKnowledgeRooms && !hideKnowledgePicker) {
    footerItems.push({
      id: "change-knowledge-rooms",
      text: t("ChangeRooms"),
      "data-testid": "composer-knowledge-change",
      onClick: () => {
        setIsOpen(false);
        onPickKnowledgeRooms();
      },
    });
  }
  footerItems.push({
    id: "disconnect-knowledge",
    text: single ? t("DisconnectKnowledge") : t("DisconnectKnowledgeBases"),
    "data-testid": "composer-knowledge-disconnect",
    onClick: () => {
      setIsOpen(false);
      if (single) deselectKnowledgeFolder(single.cloud, single.room.id);
      else clearKnowledgeFolder();
    },
  });

  const trigger = (
    <ComposerSourcePill
      kind="knowledge"
      label={single ? single.room.name : t("KnowledgeSource")}
      title={selected.map((item) => item.room.name).join(", ")}
      meta={single ? undefined : String(selected.length)}
      isOpen={isOpen}
      data-testid="composer-knowledge-button"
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
      data-testid="composer-knowledge-menu"
      contentClassName="min-w-[var(--chat-composer-room-menu-min-width,240px)]"
      maxWidth="min(var(--chat-composer-room-menu-max-width,var(--dropdown-menu-max-width,300px)), var(--radix-dropdown-menu-content-available-width))"
    />
  );
};

export { ComposerActionKnowledge };
