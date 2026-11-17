import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { useWidgetConfig } from "../../../../widget-config";
import type { ContextFolder } from "../../../../core/storage";
import { ComposerSourcePill } from "./ComposerSourcePill";

/**
 * The empty Skills slot of the composer's sources row and its picker: one
 * row per cloud account the host reports,
 * that account's rooms one level down — or, with `hideContextClouds`, the
 * rooms straight at the root. Attachment entries and the web-search
 * switch live in the paperclip menu next door, the reasoning "Effort" picker
 * in the model picker — this menu is only about *which room the model sees*,
 * so with no clouds to offer it is not rendered at all.
 */
const ComposerActionSettings = () => {
  const { Button, DropdownMenu, HelpButton, IconButton } = useComponents();
  const { roomContextHelpUrl, hideContextClouds, onPickContextRooms } =
    useWidgetConfig();
  const [isOpen, setIsOpen] = React.useState(false);
  const { useCloudsStore } = useStores();
  const { t } = useI18n();
  const contextFolders = useCloudsStore((s) => s.contextFolders);
  const fetchContextFolders = useCloudsStore((s) => s.fetchContextFolders);
  const selectedContextFolders = useCloudsStore(
    (s) => s.selectedContextFolders
  );
  const selectContextFolder = useCloudsStore((s) => s.selectContextFolder);
  // The menu is rendered controlled so a room pick can close it: a flyout
  // submenu is its own Radix root, and selecting a row inside it dismisses
  // only that root — the outer menu would otherwise stay open.

  // Read on mount so the row is already there (or already absent) the
  // first time the menu opens, rather than popping in mid-hover.
  // A host with its own room picker needs no list from the engine.
  React.useEffect(() => {
    if (onPickContextRooms) return;
    void fetchContextFolders();
  }, [fetchContextFolders, onPickContextRooms]);

  // The host picks the rooms (`onPickContextRooms`): the empty slot opens
  // its picker, and once rooms are connected their pill's menu does.
  if (onPickContextRooms) {
    if (selectedContextFolders.length > 0) return null;
    return (
      <ComposerSourcePill
        kind="skills"
        label={t("InstructionsSource")}
        empty
        data-testid="composer-settings-button"
        onClick={() => onPickContextRooms()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          onPickContextRooms();
        }}
      />
    );
  }

  // The Skills slot of the sources row; the menu below lists the rooms
  // still to connect. Shown empty before the first pick, as a plain "+"
  // slot next to the connected pills after it.
  const trigger = (
    <ComposerSourcePill
      kind="skills"
      label={t("InstructionsSource")}
      empty
      isOpen={isOpen}
      data-testid="composer-settings-button"
    />
  );

  // Connected rooms show as pills of their own (ComposerActionRoom); the
  // picker offers the rest. Nothing left to offer, nothing to open.
  const isConnected = (cloud: string, roomId: string) =>
    selectedContextFolders.some(
      (item) => item.cloud === cloud && item.room.id === roomId
    );
  const available = contextFolders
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
    id: hideContextClouds
      ? `context-room:${cloud}:${room.id}`
      : `context-room:${room.id}`,
    text: room.name,
    "data-testid": "context-menu-room",
    icon: (
      <IconButton
        iconName="source-skills"
        size={24}
        color="var(--chat-source-skills-icon-color)"
        disableHover
      />
    ),
    onClick: () => {
      setIsOpen(false);
      selectContextFolder(cloud, room);
    },
  });

  // Each cloud is a root row of its own — the host's hierarchy starts at
  // the account, so the menu does too: cloud → its rooms. Only clouds with
  // rooms make it into `contextFolders`, so an empty picker never shows.
  // A host that is one cloud to the widget skips that level and lists the
  // rooms at the root.
  const items: DropDownItemProps[] = hideContextClouds
    ? available.flatMap((folder) =>
        folder.rooms.map((room) => roomRow(folder.cloud, room))
      )
    : available.map((folder) => ({
        id: `context-cloud:${folder.cloud}`,
        text: folder.cloud,
        "data-testid": "context-menu-cloud",
        // The logo is drawn on a 16px grid, unlike the 24px room glyph:
        // keep the row's 24px icon slot so the labels line up, but draw the
        // logo at its native 16px instead of stretching it ×1.5.
        icon: (
          <IconButton
            iconName="onlyoffice"
            size={24}
            width={16}
            height={16}
            disableHover
            noColor
          />
        ),
        onClick: () => {
          // ignore — the row only opens its submenu
        },
        subMenu: folder.rooms.map((room) => roomRow(folder.cloud, room)),
      }));

  // The heading names the menu's job — rows below are accounts, not
  // settings — and the "i" explains what connecting a room does.
  const header = (
    <div
      data-testid="composer-settings-header"
      className="flex items-center gap-[var(--dropdown-item-gap,10px)] ps-[var(--dropdown-item-padding-start-text,16px)] pe-[var(--dropdown-item-padding-end-control,8px)] pb-[4px] leading-[var(--lh-16)] text-[var(--text-secondary)]"
    >
      <span dir="auto" className="min-w-0 truncate">
        {t("AddRoomContext")}
      </span>
      <HelpButton
        side="top"
        align="start"
        sideOffset={4}
        aria-label={t("AddRoomContext")}
        data-testid="composer-settings-help"
        content={
          <div className="flex flex-col items-start gap-[12px] p-[16px] max-w-[var(--composer-settings-hint-max-width,280px)] leading-[var(--lh-16)] text-[var(--text-normal)]">
            <p>{t("AddRoomContextDescription")}</p>
            {roomContextHelpUrl ? (
              <Button
                variant="default"
                data-testid="composer-settings-read-more"
                onClick={() =>
                  window.open(roomContextHelpUrl, "_blank", "noopener")
                }
              >
                {t("ReadMore")}
              </Button>
            ) : null}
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
      backRowLabel
      open={isOpen}
      onOpenChange={setIsOpen}
      // Capped like the model picker, so a long room name truncates on its
      // row instead of stretching the panel to fit it.
      contentClassName="min-w-[var(--dropdown-context-menu-min-width)]"
      maxWidth="min(var(--dropdown-context-menu-max-width), var(--radix-dropdown-menu-content-available-width))"
      data-testid="composer-settings-menu"
    />
  );
};

export { ComposerActionSettings };
