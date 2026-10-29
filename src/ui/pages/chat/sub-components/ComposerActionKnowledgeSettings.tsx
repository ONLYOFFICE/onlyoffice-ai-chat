import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import type { ContextFolder } from "../../../../core/storage";
import { ComposerSourcePill } from "./ComposerSourcePill";
import { useWidgetConfig } from "../../../../widget-config";

/**
 * The empty Knowledge slot of the composer's sources row and its picker:
 * the rooms the host offers as a searchable knowledge base, straight at the
 * root — a knowledge room is searched, not read for skills, so it gets a
 * slot of its own rather than a row among the skills rooms. With nothing to
 * offer, or a knowledge base already connected, it is not rendered.
 */
const ComposerActionKnowledgeSettings = () => {
  const { DropdownMenu, HelpButton, IconButton } = useComponents();
  const [isOpen, setIsOpen] = React.useState(false);
  const { useCloudsStore } = useStores();
  const { t } = useI18n();
  const { onPickKnowledgeRooms, hideKnowledgePicker } = useWidgetConfig();
  const knowledgeFolders = useCloudsStore((s) => s.knowledgeFolders);
  const fetchKnowledgeFolders = useCloudsStore((s) => s.fetchKnowledgeFolders);
  const selectedKnowledgeFolders = useCloudsStore(
    (s) => s.selectedKnowledgeFolders
  );
  const selectKnowledgeFolder = useCloudsStore((s) => s.selectKnowledgeFolder);

  // Read on mount so the button is already there (or already absent) the
  // first time the bar renders, rather than popping in later.
  // A host with its own room picker, or none at all, needs no list.
  React.useEffect(() => {
    if (onPickKnowledgeRooms || hideKnowledgePicker) return;
    void fetchKnowledgeFolders();
  }, [fetchKnowledgeFolders, onPickKnowledgeRooms, hideKnowledgePicker]);

  // The host has switched knowledge search off: nothing to pick.
  if (hideKnowledgePicker) return null;

  // The host picks the bases (`onPickKnowledgeRooms`): the empty slot opens
  // its picker, and once bases are connected their pill's menu does.
  if (onPickKnowledgeRooms) {
    if (selectedKnowledgeFolders.length > 0) return null;
    return (
      <ComposerSourcePill
        kind="knowledge"
        label={t("KnowledgeSource")}
        empty
        data-testid="composer-knowledge-settings-button"
        onClick={() => onPickKnowledgeRooms()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          onPickKnowledgeRooms();
        }}
      />
    );
  }

  // The empty Knowledge slot of the sources row.
  const trigger = (
    <ComposerSourcePill
      kind="knowledge"
      label={t("KnowledgeSource")}
      empty
      isOpen={isOpen}
      data-testid="composer-knowledge-settings-button"
    />
  );

  // Connected knowledge bases show as pills of their own
  // (ComposerActionKnowledge); the picker offers the rest. Nothing left to
  // offer, nothing to open.
  const isConnected = (cloud: string, roomId: string) =>
    selectedKnowledgeFolders.some(
      (item) => item.cloud === cloud && item.room.id === roomId
    );
  const available = knowledgeFolders
    .map((folder) => ({
      ...folder,
      rooms: folder.rooms.filter((room) => !isConnected(folder.cloud, room.id)),
    }))
    .filter((folder) => folder.rooms.length > 0);
  if (available.length === 0) return null;

  // Room ids are only unique within their cloud, so a row's id carries
  // both halves.
  const roomRow = (
    cloud: string,
    room: ContextFolder["rooms"][number]
  ): DropDownItemProps => ({
    id: `knowledge-room:${cloud}:${room.id}`,
    text: room.name,
    "data-testid": "knowledge-menu-room",
    icon: (
      <IconButton
        iconName="source-knowledge"
        size={24}
        color="var(--chat-source-knowledge-icon-color)"
        disableHover
      />
    ),
    onClick: () => {
      setIsOpen(false);
      selectKnowledgeFolder(cloud, room);
    },
  });

  const items: DropDownItemProps[] = available.flatMap((folder) =>
    folder.rooms.map((room) => roomRow(folder.cloud, room))
  );

  const header = (
    <div
      data-testid="composer-knowledge-settings-header"
      className="flex items-center gap-[var(--dropdown-item-gap,10px)] ps-[var(--dropdown-item-padding-start-text,16px)] pe-[var(--dropdown-item-padding-end-control,8px)] pb-[4px] leading-[var(--lh-16)] text-[var(--text-secondary)]"
    >
      <span dir="auto" className="min-w-0 truncate">
        {t("AddKnowledgeContext")}
      </span>
      <HelpButton
        side="top"
        align="start"
        sideOffset={4}
        aria-label={t("AddKnowledgeContext")}
        data-testid="composer-knowledge-settings-help"
        content={
          <div className="flex flex-col items-start gap-[12px] p-[16px] max-w-[var(--composer-settings-hint-max-width,280px)] leading-[var(--lh-16)] text-[var(--text-normal)]">
            <p>{t("AddKnowledgeContextDescription")}</p>
          </div>
        }
      />
    </div>
  );

  return (
    <DropdownMenu
      trigger={trigger}
      items={items}
      headerContent={header}
      headerAtRootOnly
      open={isOpen}
      onOpenChange={setIsOpen}
      contentClassName="min-w-[var(--dropdown-context-menu-min-width)]"
      maxWidth="min(var(--dropdown-context-menu-max-width), var(--radix-dropdown-menu-content-available-width))"
      data-testid="composer-knowledge-settings-menu"
    />
  );
};

export { ComposerActionKnowledgeSettings };
