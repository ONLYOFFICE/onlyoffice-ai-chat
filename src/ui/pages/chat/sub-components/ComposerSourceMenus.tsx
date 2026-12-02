import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { useWidgetConfig } from "../../../../widget-config";
import type { ContextFolder, ContextRoom } from "../../../../core/storage";
import type { ComposerMenuItem } from "../composer-menu-items";
import logger from "../../../../shared/logger";
import {
  ComposerSkillsList,
  ComposerSourceList,
  SourceListHeader,
} from "./ComposerSkillsMenu";
import type { ComposerSourceRow, OfferedSkillSet } from "./ComposerSkillsMenu";

/** How deep a host list may go below its section row. */
const MAX_DEPTH = 2;

// The skill list's flyout takes the slash menu's width and height, bound by
// the room Radix measured beside the menu.
const SKILL_LIST_MAX_WIDTH =
  "min(var(--chat-skills-menu-width,320px),var(--radix-dropdown-menu-content-available-width))";
const SKILL_LIST_MAX_HEIGHT =
  "min(var(--chat-skills-menu-max-height,min(560px,60vh)),var(--radix-dropdown-menu-content-available-height))";

type Section = "skills" | "knowledge" | "data-sources";

type RoomRef = { cloud: string; room: ContextRoom };

const separator = (): DropDownItemProps => ({
  text: "",
  isSeparator: true,
  onClick: () => undefined,
});

/** Drops a separator at either end of a level and collapses repeated ones. */
const tidy = (rows: DropDownItemProps[]): DropDownItemProps[] => {
  const result: DropDownItemProps[] = [];
  for (const row of rows) {
    if (row.isSeparator && (result.length === 0 || result.at(-1)?.isSeparator))
      continue;
    result.push(row);
  }
  if (result.at(-1)?.isSeparator) result.pop();
  return result;
};

const run = (onClick: (() => void | Promise<void>) | undefined) => {
  if (!onClick) return;
  void Promise.resolve()
    .then(onClick)
    .catch((err: unknown) => {
      logger.error("[ComposerSourceMenus] host menu item failed", err);
    });
};

/**
 * A host list ({@link ComposerMenuItem}) as dropdown rows. `depth` is the
 * level the rows sit on below the section row; the rows of the last level
 * are leaves whatever `items` they carry.
 */
const toRows = (
  list: ComposerMenuItem[],
  section: Section,
  depth: number,
  closeMenu: () => void
): DropDownItemProps[] => {
  const rows = list.map((item): DropDownItemProps => {
    if (item.isSeparator) return separator();
    const children =
      depth < MAX_DEPTH && item.items?.length
        ? toRows(item.items, section, depth + 1, closeMenu)
        : [];
    const opensLevel = children.length > 0;
    const action = item.trailingAction;
    return {
      id: `${section}:${item.id}`,
      text: item.text,
      icon: item.icon,
      checked: item.checked,
      tone: item.tone,
      withTruncateTooltip: true,
      "data-testid": `attachment-menu-${section}-item`,
      // The control keeps the menu open: the host drops the row itself.
      trailingAction: action
        ? {
            icon: action.icon,
            label: action.label,
            "data-testid": `attachment-menu-${section}-item-action`,
            onClick: () => run(action.onClick),
          }
        : undefined,
      onClick: opensLevel
        ? () => undefined
        : () => {
            closeMenu();
            run(item.onClick);
          },
      subMenu: opensLevel ? children : undefined,
    };
  });
  return tidy(rows);
};

const sameRoom = (a: RoomRef, cloud: string, roomId: string) =>
  a.cloud === cloud && a.room.id === roomId;

/**
 * The engine's skill sets the chat is not connected to, in the engine's
 * order. With several clouds (and their level not hidden) each names its
 * cloud, so sets named alike can be told apart.
 */
export const offeredSkillSets = (
  folders: ContextFolder[],
  connected: RoomRef[],
  hideClouds: boolean
): OfferedSkillSet[] => {
  const offered = folders
    .map((folder) => ({
      cloud: folder.cloud,
      rooms: folder.rooms.filter(
        (room) =>
          !connected.some((item) => sameRoom(item, folder.cloud, room.id))
      ),
    }))
    .filter((folder) => folder.rooms.length > 0);
  // Labels only when the sets offered come from more than one cloud.
  const labelled = !hideClouds && offered.length > 1;
  return offered.flatMap((folder) =>
    folder.rooms.map((room) => ({
      cloud: folder.cloud,
      room,
      ...(labelled ? { label: folder.cloud } : {}),
    }))
  );
};

/**
 * The "+" menu's Skill sets, Knowledge bases and Data sources rows. Each one
 * lists what the host passes in `composerSkills` / `composerKnowledge` /
 * `composerDataSources`; while a list is unset the widget builds it from the
 * clouds store, as the composer's source pills used to. With
 * `composerSkillList` Skill sets opens the slash menu's skill list instead.
 * The levels of Knowledge bases and Data sources are headed as that list is:
 * the caption and the line saying what the assistant does with them. A row is `null` when
 * it has nothing to offer, and all three are while `hideComposerContext` is
 * on.
 *
 * `closeMenu` closes the whole "+" menu: a flyout submenu is a Radix root of
 * its own, and a pick inside one dismisses only that root.
 */
const useSourceMenus = (closeMenu: () => void) => {
  const { t } = useI18n();
  const {
    hideComposerContext,
    composerSkills,
    composerSkillList,
    composerOfferSkillSets,
    onManageSkillSets,
    composerKnowledge,
    composerDataSources,
    hideContextClouds,
    hideContextRoomDisconnect,
    hideKnowledgePicker,
    onPickContextRooms,
    onOpenContextRoom,
    onPickKnowledgeRooms,
    onOpenKnowledgeRoom,
    onPickFolderContext,
    onOpenFolderContext,
  } = useWidgetConfig();
  const { useCloudsStore } = useStores();

  const contextFolders = useCloudsStore((s) => s.contextFolders);
  const fetchContextFolders = useCloudsStore((s) => s.fetchContextFolders);
  const selectedContextFolders = useCloudsStore(
    (s) => s.selectedContextFolders
  );
  const selectContextFolder = useCloudsStore((s) => s.selectContextFolder);
  const deselectContextFolder = useCloudsStore((s) => s.deselectContextFolder);
  const clearContextFolder = useCloudsStore((s) => s.clearContextFolder);

  const knowledgeFolders = useCloudsStore((s) => s.knowledgeFolders);
  const fetchKnowledgeFolders = useCloudsStore((s) => s.fetchKnowledgeFolders);
  const selectedKnowledgeFolders = useCloudsStore(
    (s) => s.selectedKnowledgeFolders
  );
  const selectKnowledgeFolder = useCloudsStore((s) => s.selectKnowledgeFolder);
  const deselectKnowledgeFolder = useCloudsStore(
    (s) => s.deselectKnowledgeFolder
  );
  const clearKnowledgeFolder = useCloudsStore((s) => s.clearKnowledgeFolder);

  const selectedFolderContexts = useCloudsStore(
    (s) => s.selectedFolderContexts
  );
  const clearFolderContext = useCloudsStore((s) => s.clearFolderContext);

  // The built-in lists read the engine's rooms on mount, so a row is already
  // there (or already absent) the first time the menu opens. A host with its
  // own list or picker needs no read; the skill list that offers the engine's
  // sets to connect (`composerOfferSkillSets`) reads them too.
  const offersSkillSets =
    !!composerSkillList &&
    !!composerOfferSkillSets &&
    !onManageSkillSets &&
    !onPickContextRooms;
  const skillsFromEngine =
    !hideComposerContext &&
    (composerSkillList
      ? offersSkillSets
      : !composerSkills && !onPickContextRooms);
  const knowledgeFromEngine =
    !hideComposerContext &&
    !composerKnowledge &&
    !onPickKnowledgeRooms &&
    !hideKnowledgePicker;
  // While a read is in flight its row is disabled and opens nothing.
  const [skillsLoading, setSkillsLoading] = React.useState(false);
  const [knowledgeLoading, setKnowledgeLoading] = React.useState(false);
  React.useEffect(() => {
    if (!skillsFromEngine) return;
    let current = true;
    setSkillsLoading(true);
    void fetchContextFolders()
      .catch(() => undefined)
      .then(() => {
        if (current) setSkillsLoading(false);
      });
    return () => {
      current = false;
      setSkillsLoading(false);
    };
  }, [skillsFromEngine, fetchContextFolders]);
  React.useEffect(() => {
    if (!knowledgeFromEngine) return;
    let current = true;
    setKnowledgeLoading(true);
    void fetchKnowledgeFolders()
      .catch(() => undefined)
      .then(() => {
        if (current) setKnowledgeLoading(false);
      });
    return () => {
      current = false;
      setKnowledgeLoading(false);
    };
  }, [knowledgeFromEngine, fetchKnowledgeFolders]);

  if (hideComposerContext) {
    return { skills: null, knowledge: null, dataSources: null };
  }

  const loadingRow = (
    section: Section,
    text: string,
    icon: string
  ): DropDownItemProps => ({
    id: section,
    text,
    icon,
    disabled: true,
    "data-testid": `attachment-menu-${section}`,
    onClick: () => undefined,
  });

  // `hint` heads the level with the section's caption and the line saying
  // what the assistant does with its sources, as the skill list is headed;
  // the level then takes the skill list's width, so the line wraps as there.
  const sectionRow = (
    section: Section,
    text: string,
    icon: string,
    rows: DropDownItemProps[],
    hint?: string
  ): DropDownItemProps | null =>
    rows.length === 0
      ? null
      : {
          id: section,
          text,
          icon,
          "data-testid": `attachment-menu-${section}`,
          onClick: () => undefined,
          subMenu: rows,
          ...(hint
            ? {
                subMenuHeader: (
                  <div className="flex w-[var(--chat-skills-menu-width,320px)] max-w-full shrink-0 flex-col">
                    <SourceListHeader
                      title={text}
                      hint={hint}
                      testId={`attachment-menu-${section}`}
                    />
                  </div>
                ),
                subMenuMaxWidth: SKILL_LIST_MAX_WIDTH,
              }
            : {}),
        };

  // A host's flat list of sources, drawn as the Skill sets level draws its
  // sets rather than as dropdown rows: the same icons, weights and bin. A
  // list with a second level or a divider keeps the dropdown rows.
  const sourceListRow = (
    section: Section,
    text: string,
    icon: string,
    items: ComposerMenuItem[],
    hint: string
  ): DropDownItemProps | null => {
    if (items.length === 0) return null;
    if (items.some((item) => item.isSeparator || item.items?.length))
      return sectionRow(
        section,
        text,
        icon,
        toRows(items, section, 1, closeMenu),
        hint
      );
    const rows = items.map((item): ComposerSourceRow => {
      const onClick = item.onClick;
      const action = item.trailingAction;
      return {
        id: item.id,
        text: item.text,
        icon: item.icon,
        isManage: item.tone === "link",
        checked: item.checked,
        onClick: onClick
          ? () => {
              closeMenu();
              run(onClick);
            }
          : undefined,
        // The bin keeps the menu open: the host drops the row itself.
        remove: action
          ? { label: action.label, onClick: () => run(action.onClick) }
          : undefined,
      };
    });
    return {
      id: section,
      text,
      icon,
      "data-testid": `attachment-menu-${section}`,
      onClick: () => undefined,
      subMenuContent: (
        <ComposerSourceList
          section={section}
          title={text}
          hint={hint}
          rows={rows}
        />
      ),
      subMenuMaxWidth: SKILL_LIST_MAX_WIDTH,
      subMenuMaxHeight: SKILL_LIST_MAX_HEIGHT,
    };
  };

  // A row that opens the host's picker straight away: the section while
  // nothing is connected yet.
  const pickerRow = (
    section: Section,
    text: string,
    icon: string,
    onPick: () => void
  ): DropDownItemProps => ({
    id: section,
    text,
    icon,
    "data-testid": `attachment-menu-${section}`,
    onClick: () => {
      closeMenu();
      onPick();
    },
  });

  const action = (
    id: string,
    text: string,
    onClick: () => void
  ): DropDownItemProps => ({
    id,
    text,
    "data-testid": `attachment-menu-${id}`,
    onClick: () => {
      closeMenu();
      onClick();
    },
  });

  // A host with its own picker: the connected rooms (a click opens one in
  // the host; a folder shows its path), then the picker and the way out.
  const connectedRows = (
    section: Section,
    selected: RoomRef[],
    onOpen: ((cloud: string, room: ContextRoom) => void) | undefined,
    footer: DropDownItemProps[]
  ): DropDownItemProps[] =>
    tidy([
      ...selected.map(({ cloud, room }): DropDownItemProps => ({
        id: `${section}:${cloud}:${room.id}`,
        text: room.path || room.name,
        checked: true,
        withTruncateTooltip: true,
        "data-testid": `attachment-menu-${section}-item`,
        onClick: () => {
          closeMenu();
          onOpen?.(cloud, room);
        },
      })),
      separator(),
      ...footer,
    ]);

  // The engine's rooms: ticked while connected, switched by a click. A
  // connected room the list no longer offers stays listed, so it can still
  // be switched off.
  const engineRows = (
    section: Section,
    folders: ContextFolder[],
    selected: RoomRef[],
    flat: boolean,
    toggle: (cloud: string, room: ContextRoom, connected: boolean) => void
  ): DropDownItemProps[] => {
    const roomRow = (cloud: string, room: ContextRoom): DropDownItemProps => {
      const connected = selected.some((item) => sameRoom(item, cloud, room.id));
      return {
        id: `${section}:${cloud}:${room.id}`,
        text: room.name,
        checked: connected,
        withTruncateTooltip: true,
        "data-testid": `attachment-menu-${section}-item`,
        onClick: () => {
          closeMenu();
          toggle(cloud, room, connected);
        },
      };
    };
    const listed = (item: RoomRef) =>
      folders.some(
        (folder) =>
          folder.cloud === item.cloud &&
          folder.rooms.some((room) => room.id === item.room.id)
      );
    const orphans = selected
      .filter((item) => !listed(item))
      .map((item) => roomRow(item.cloud, item.room));
    const listedRows = flat
      ? folders.flatMap((folder) =>
          folder.rooms.map((room) => roomRow(folder.cloud, room))
        )
      : folders.map((folder): DropDownItemProps => ({
          id: `${section}-cloud:${folder.cloud}`,
          text: folder.cloud,
          icon: "onlyoffice",
          withTruncateTooltip: true,
          "data-testid": `attachment-menu-${section}-cloud`,
          onClick: () => undefined,
          subMenu: folder.rooms.map((room) => roomRow(folder.cloud, room)),
        }));
    return [...orphans, ...listedRows];
  };

  const skillsText = t("SkillSets");
  const skillsIcon = "source-skills";
  let skills: DropDownItemProps | null;
  if (composerSkillList) {
    // The slash menu's list, as a level of its own; a pick closes the menu,
    // and "Manage skill sets..." closes it before it opens the host's picker
    // or form. A host that
    // asks for it gets the engine's sets that are not connected yet.
    const onManage = onManageSkillSets ?? onPickContextRooms;
    const offered: OfferedSkillSet[] = !offersSkillSets
      ? []
      : offeredSkillSets(
          contextFolders,
          selectedContextFolders,
          !!hideContextClouds
        );
    skills =
      skillsLoading && selectedContextFolders.length === 0
        ? loadingRow("skills", skillsText, skillsIcon)
        : selectedContextFolders.length > 0 || onManage || offered.length > 0
          ? {
              id: "skills",
              text: skillsText,
              icon: skillsIcon,
              "data-testid": "attachment-menu-skills",
              onClick: () => undefined,
              subMenuContent: (
                <ComposerSkillsList
                  onManage={
                    onManage
                      ? () => {
                          closeMenu();
                          onManage();
                        }
                      : undefined
                  }
                  offered={offered}
                  onPicked={closeMenu}
                />
              ),
              subMenuMaxWidth: SKILL_LIST_MAX_WIDTH,
              subMenuMaxHeight: SKILL_LIST_MAX_HEIGHT,
            }
          : null;
  } else if (composerSkills) {
    skills = sectionRow(
      "skills",
      skillsText,
      skillsIcon,
      toRows(composerSkills, "skills", 1, closeMenu)
    );
  } else if (onPickContextRooms) {
    const single =
      selectedContextFolders.length === 1 ? selectedContextFolders[0] : null;
    const footer = [
      action("skills-change", t("ChangeRooms"), onPickContextRooms),
    ];
    if (!hideContextRoomDisconnect) {
      footer.push(
        action(
          "skills-disconnect",
          single ? t("DisconnectRoom") : t("DisconnectRooms"),
          () => {
            if (single) deselectContextFolder(single.cloud, single.room.id);
            else clearContextFolder();
          }
        )
      );
    }
    skills =
      selectedContextFolders.length === 0
        ? pickerRow("skills", skillsText, skillsIcon, onPickContextRooms)
        : sectionRow(
            "skills",
            skillsText,
            skillsIcon,
            connectedRows(
              "skills",
              selectedContextFolders,
              onOpenContextRoom,
              footer
            )
          );
  } else if (skillsLoading) {
    skills = loadingRow("skills", skillsText, skillsIcon);
  } else {
    skills = sectionRow(
      "skills",
      skillsText,
      skillsIcon,
      engineRows(
        "skills",
        contextFolders,
        selectedContextFolders,
        !!hideContextClouds,
        (cloud, room, connected) => {
          if (!connected) selectContextFolder(cloud, room);
          else if (!hideContextRoomDisconnect)
            deselectContextFolder(cloud, room.id);
        }
      )
    );
  }

  const knowledgeText = t("KnowledgeBases");
  const knowledgeIcon = "source-knowledge";
  const knowledgeHint = t("KnowledgeBasesHint");
  let knowledge: DropDownItemProps | null;
  if (composerKnowledge) {
    knowledge = sourceListRow(
      "knowledge",
      knowledgeText,
      knowledgeIcon,
      composerKnowledge,
      knowledgeHint
    );
  } else if (onPickKnowledgeRooms) {
    const single =
      selectedKnowledgeFolders.length === 1
        ? selectedKnowledgeFolders[0]
        : null;
    // With the picker switched off a base connected earlier can still be
    // disconnected, but not swapped for another.
    const footer = hideKnowledgePicker
      ? []
      : [action("knowledge-change", t("ChangeRooms"), onPickKnowledgeRooms)];
    footer.push(
      action(
        "knowledge-disconnect",
        single ? t("DisconnectKnowledge") : t("DisconnectKnowledgeBases"),
        () => {
          if (single) deselectKnowledgeFolder(single.cloud, single.room.id);
          else clearKnowledgeFolder();
        }
      )
    );
    if (selectedKnowledgeFolders.length > 0) {
      knowledge = sectionRow(
        "knowledge",
        knowledgeText,
        knowledgeIcon,
        connectedRows(
          "knowledge",
          selectedKnowledgeFolders,
          onOpenKnowledgeRoom,
          footer
        ),
        knowledgeHint
      );
    } else {
      knowledge = hideKnowledgePicker
        ? null
        : pickerRow(
            "knowledge",
            knowledgeText,
            knowledgeIcon,
            onPickKnowledgeRooms
          );
    }
  } else if (knowledgeLoading) {
    knowledge = loadingRow("knowledge", knowledgeText, knowledgeIcon);
  } else {
    knowledge = sectionRow(
      "knowledge",
      knowledgeText,
      knowledgeIcon,
      engineRows(
        "knowledge",
        hideKnowledgePicker ? [] : knowledgeFolders,
        selectedKnowledgeFolders,
        !!hideContextClouds,
        (cloud, room, connected) => {
          if (connected) deselectKnowledgeFolder(cloud, room.id);
          else selectKnowledgeFolder(cloud, room);
        }
      ),
      knowledgeHint
    );
  }

  const dataSourcesText = t("DataSources");
  // The sliders, as on the boards: the folder icon belongs to a connected
  // folder, not to the list of every source. Drawn in the weight of the
  // menu's other rows, not the hairline "btn-settings" of the header.
  const dataSourcesIcon = "source-data";
  const dataSourcesHint = t("DataSourcesHint");
  let dataSources: DropDownItemProps | null;
  if (composerDataSources) {
    dataSources = sourceListRow(
      "data-sources",
      dataSourcesText,
      dataSourcesIcon,
      composerDataSources,
      dataSourcesHint
    );
  } else if (selectedFolderContexts.length > 0) {
    const footer: DropDownItemProps[] = [];
    if (onPickFolderContext) {
      footer.push(
        action("data-sources-change", t("ChangeFolder"), onPickFolderContext)
      );
    }
    footer.push(
      action(
        "data-sources-disconnect",
        t("DisconnectFolderContext"),
        clearFolderContext
      )
    );
    dataSources = sectionRow(
      "data-sources",
      dataSourcesText,
      dataSourcesIcon,
      connectedRows(
        "data-sources",
        selectedFolderContexts,
        onOpenFolderContext,
        footer
      ),
      dataSourcesHint
    );
  } else {
    dataSources = onPickFolderContext
      ? pickerRow(
          "data-sources",
          dataSourcesText,
          dataSourcesIcon,
          onPickFolderContext
        )
      : null;
  }

  return { skills, knowledge, dataSources };
};

export { useSourceMenus, MAX_DEPTH };
