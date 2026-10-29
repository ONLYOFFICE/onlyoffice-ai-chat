import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { ComposerSourcePill } from "./ComposerSourcePill";
import { useWidgetConfig } from "../../../../widget-config";

/**
 * The connected context (Instructions) rooms in the composer's sources row.
 * One room shows as a pill with its name; two and more as one "Skills" pill
 * with the number of rooms, so a long list does not crowd the row. The
 * pill's menu lists the connected rooms — a click opens one through the
 * host (`onOpenContextRoom`) — and below them the host's room picker
 * (`onPickContextRooms`, "Change rooms") and the way out, unless the host hid
 * it with `hideContextRoomDisconnect`. Every skill of a connected room is
 * used: skills are not switched one by one. Renders nothing while no room
 * is connected.
 */
const ComposerActionRoom = () => {
  const { DropdownMenu, IconButton } = useComponents();
  const { t } = useI18n();
  const { hideContextRoomDisconnect, onPickContextRooms, onOpenContextRoom } =
    useWidgetConfig();
  const { useCloudsStore } = useStores();
  const [isOpen, setIsOpen] = React.useState(false);

  const selected = useCloudsStore((s) => s.selectedContextFolders);
  const deselectContextFolder = useCloudsStore((s) => s.deselectContextFolder);
  const clearContextFolder = useCloudsStore((s) => s.clearContextFolder);

  if (selected.length === 0) return null;

  const single = selected.length === 1 ? selected[0] : null;

  const items: DropDownItemProps[] = selected.map(({ cloud, room }) => ({
    id: `context-room:${cloud}:${room.id}`,
    text: room.name,
    withTruncateTooltip: true,
    "data-testid": "composer-room-item",
    icon: (
      <IconButton
        iconName="source-skills"
        size={24}
        color="var(--chat-source-skills-icon-color)"
        disableHover
      />
    ),
    onClick: () => {
      if (!onOpenContextRoom) return;
      setIsOpen(false);
      onOpenContextRoom(cloud, room);
    },
  }));

  // The picker and the way out are pinned below the rooms, so a long list
  // scrolls while they stay in view.
  const footerItems: DropDownItemProps[] = [];
  if (onPickContextRooms) {
    footerItems.push({
      id: "change-context-rooms",
      text: t("ChangeRooms"),
      "data-testid": "composer-room-change",
      onClick: () => {
        setIsOpen(false);
        onPickContextRooms();
      },
    });
  }
  if (!hideContextRoomDisconnect) {
    footerItems.push({
      id: "disconnect-room",
      text: single ? t("DisconnectRoom") : t("DisconnectRooms"),
      "data-testid": "composer-room-disconnect",
      onClick: () => {
        setIsOpen(false);
        if (single) deselectContextFolder(single.cloud, single.room.id);
        else clearContextFolder();
      },
    });
  }
  if (footerItems.length > 0) {
    footerItems.unshift({
      text: "",
      onClick: () => {
        // ignore
      },
      isSeparator: true,
    });
  }

  // A purple pill in the sources row: the skills glyph and the room's name,
  // or "Skills" and how many rooms are connected.
  const trigger = (
    <ComposerSourcePill
      kind="skills"
      label={single ? single.room.name : t("SkillsSource")}
      title={selected.map((item) => item.room.name).join(", ")}
      meta={single ? undefined : String(selected.length)}
      isOpen={isOpen}
      data-testid="composer-room-button"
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
      data-testid="composer-room-menu"
      contentClassName="min-w-[var(--chat-composer-room-menu-min-width,240px)]"
      maxWidth="min(var(--chat-composer-room-menu-max-width,var(--dropdown-menu-max-width,300px)), var(--radix-dropdown-menu-content-available-width))"
    />
  );
};

export { ComposerActionRoom };
