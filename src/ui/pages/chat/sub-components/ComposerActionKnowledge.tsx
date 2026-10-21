import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { ComposerSourcePill } from "./ComposerSourcePill";

/**
 * The connected knowledge base, shown in the composer's bottom row next to
 * the context room chip. A knowledge room is searched, not read for skills,
 * so its menu holds only the way out ("Disconnect knowledge base"). Renders
 * nothing while no knowledge base is connected.
 */
const ComposerActionKnowledge = () => {
  const { DropdownMenu } = useComponents();
  const { t } = useI18n();
  const { useCloudsStore } = useStores();
  const [isOpen, setIsOpen] = React.useState(false);

  const selected = useCloudsStore((s) => s.selectedKnowledgeFolder);
  const clearKnowledgeFolder = useCloudsStore((s) => s.clearKnowledgeFolder);

  if (!selected) return null;

  const items: DropDownItemProps[] = [
    {
      id: "disconnect-knowledge",
      text: t("DisconnectKnowledge"),
      "data-testid": "composer-knowledge-disconnect",
      onClick: () => {
        setIsOpen(false);
        clearKnowledgeFolder();
      },
    },
  ];

  const trigger = (
    <ComposerSourcePill
      kind="knowledge"
      label={selected.room.name}
      isOpen={isOpen}
      data-testid="composer-knowledge-button"
    />
  );

  return (
    <DropdownMenu
      trigger={trigger}
      items={items}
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
