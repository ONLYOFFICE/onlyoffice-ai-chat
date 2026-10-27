import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { ComposerSourcePill } from "./ComposerSourcePill";
import { useWidgetConfig } from "../../../../widget-config";

/**
 * The connected context rooms, shown in the composer's bottom row next to
 * the settings cog: one pill per room. A pill's menu lists that room's
 * skills — one switch each — and the way out ("Disconnect room") unless the
 * host hid it with `hideContextRoomDisconnect`. Renders nothing while no
 * room is connected, and — with the way out hidden — nothing for a room
 * without skills: an empty `.ai` folder is not worth a button.
 */
const ComposerActionRoom = () => {
  const { useCloudsStore } = useStores();
  const selected = useCloudsStore((s) => s.selectedContextFolders);

  if (selected.length === 0) return null;

  return (
    <>
      {selected.map((item) => (
        <ComposerActionRoomPill
          key={`${item.cloud}:${item.room.id}`}
          cloud={item.cloud}
          room={item.room}
        />
      ))}
    </>
  );
};

type ComposerActionRoomPillProps = {
  cloud: string;
  room: { id: string; name: string };
};

const ComposerActionRoomPill = ({ cloud, room }: ComposerActionRoomPillProps) => {
  const { DropdownMenu, IconButton } = useComponents();
  const { t } = useI18n();
  const { hideContextRoomDisconnect } = useWidgetConfig();
  const { useCloudsStore } = useStores();
  const [isOpen, setIsOpen] = React.useState(false);

  const allSkills = useCloudsStore((s) => s.roomSkills);
  const disabledSkillIds = useCloudsStore((s) => s.disabledSkillIds);
  const setSkillEnabled = useCloudsStore((s) => s.setSkillEnabled);
  const deselectContextFolder = useCloudsStore((s) => s.deselectContextFolder);

  // The store reads the skills when the room is picked and drops them when
  // it is disconnected, so the menu never shows another room's skills.
  const roomSkills = allSkills.filter(
    (skill) => skill.cloud === cloud && skill.roomId === room.id
  );

  const items: DropDownItemProps[] = roomSkills.map((skill) => ({
    id: `room-skill:${skill.id}`,
    text: skill.name,
    "data-testid": "composer-room-skill",
    icon: <IconButton iconName="code.small" size={24} disableHover />,
    onClick: () => {
      // ignore — the switch is the control
    },
    withToggle: true,
    toggleChecked: !disabledSkillIds.includes(skill.id),
    onToggleChange: (checked: boolean) => {
      setSkillEnabled(skill.id, checked);
    },
  }));

  // Disconnect room is pinned below the skills, like Effort under the
  // profiles: a room with many skills scrolls its switches, the way out
  // stays in view. The separator goes only when there is a list above it.
  const footerItems: DropDownItemProps[] = [];
  if (!hideContextRoomDisconnect) {
    if (items.length > 0) {
      footerItems.push({
        text: "",
        onClick: () => {
          // ignore
        },
        isSeparator: true,
      });
    }
    footerItems.push({
      id: "disconnect-room",
      text: t("DisconnectRoom"),
      "data-testid": "composer-room-disconnect",
      onClick: () => {
        setIsOpen(false);
        deselectContextFolder(cloud, room.id);
      },
    });
  }

  // Nothing to switch and no way out: the room has nothing to show.
  if (items.length === 0 && footerItems.length === 0) return null;

  // A purple pill in the sources row: the skills glyph, the room name and
  // how many of its skills are switched on.
  const enabledCount = roomSkills.filter(
    (skill) => !disabledSkillIds.includes(skill.id)
  ).length;
  const trigger = (
    <ComposerSourcePill
      kind="skills"
      label={room.name}
      meta={
        roomSkills.length > 0
          ? `${enabledCount}/${roomSkills.length}`
          : undefined
      }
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
