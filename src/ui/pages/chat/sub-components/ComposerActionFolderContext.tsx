import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { useStores } from "../../../store/context";
import { useWidgetConfig } from "../../../../widget-config";
import { ComposerSourcePill } from "./ComposerSourcePill";

/**
 * The Context slot of the sources row: the folder connected as the round's
 * context through the host's picker, as a grey pill whose menu holds only
 * the way out ("Disconnect context"). While none is connected it is an
 * empty "Context" pill that opens the host's picker — or nothing, for a
 * host without one (`onPickFolderContext` unset).
 */
const ComposerActionFolderContext = () => {
  const { DropdownMenu } = useComponents();
  const { t } = useI18n();
  const { onPickFolderContext } = useWidgetConfig();
  const { useCloudsStore } = useStores();
  const [isOpen, setIsOpen] = React.useState(false);

  const selected = useCloudsStore((s) => s.selectedFolderContext);
  const clearFolderContext = useCloudsStore((s) => s.clearFolderContext);

  if (!selected) {
    if (!onPickFolderContext) return null;
    return (
      <ComposerSourcePill
        kind="context"
        label={t("ContextSource")}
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

  const label = t("FolderContextLabel").replace(
    "{{name}}",
    () => selected.room.name
  );

  const items: DropDownItemProps[] = [
    {
      id: "disconnect-folder-context",
      text: t("DisconnectFolderContext"),
      "data-testid": "composer-folder-context-disconnect",
      onClick: () => {
        setIsOpen(false);
        clearFolderContext();
      },
    },
  ];

  const trigger = (
    <ComposerSourcePill
      kind="context"
      label={selected.room.name}
      title={label}
      isOpen={isOpen}
      data-testid="composer-folder-context-button"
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
      data-testid="composer-folder-context-menu"
      contentClassName="min-w-[var(--chat-composer-room-menu-min-width,240px)]"
      maxWidth="min(var(--chat-composer-room-menu-max-width,var(--dropdown-menu-max-width,300px)), var(--radix-dropdown-menu-content-available-width))"
    />
  );
};

export { ComposerActionFolderContext };
