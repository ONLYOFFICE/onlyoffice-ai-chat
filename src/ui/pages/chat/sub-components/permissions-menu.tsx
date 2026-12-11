import { useMemo } from "react";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import type { TranslationKey } from "../../../providers/LocalesProvider/generated-types";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useI18n } from "../../../providers/LocalesProvider";
import { useStores } from "../../../store/context";
import { useWidgetConfig } from "../../../../widget-config";
import logger from "../../../../shared/logger";
import type { ComposerMenuItem } from "../composer-menu-items";
import {
  TOOL_PERMISSION_MODES,
  type ToolPermissionMode,
} from "../../../../shared/tool-permission-mode";

/** Translation key for each mode's menu label. */
export const TOOL_PERMISSION_MODE_LABELS: Record<
  ToolPermissionMode,
  TranslationKey
> = {
  ask: "PermissionsAskEveryTime",
  auto: "PermissionsAutoApprove",
  allow: "PermissionsAllowWithoutAsking",
};

/** Where the auto-approve hint's "Read more" leads. */
const AUTO_APPROVE_HELP_URL = "https://helpcenter.onlyoffice.com/docspace/administration/managing-ai-agents/using-ai-agents#ai-chat-permissions";

const SEPARATOR: DropDownItemProps = {
  text: "",
  onClick: () => {
    // ignore
  },
  isSeparator: true,
};

/**
 * The host's rows ({@link WidgetConfig.permissionsMenuItems}) as submenu
 * rows. The submenu is one level of leaves, so `items` and
 * `trailingAction` are not drawn.
 */
const toPermissionsHostRows = (list: ComposerMenuItem[]): DropDownItemProps[] =>
  list.map((item) =>
    item.isSeparator
      ? SEPARATOR
      : {
          id: item.id,
          text: item.text,
          icon: item.icon,
          checked: item.checked,
          tone: item.tone,
          "data-testid": `permissions-menu-host-option-${item.id}`,
          onClick: () => {
            void Promise.resolve()
              .then(item.onClick)
              .catch((err: unknown) => {
                logger.error("[PermissionsMenu] host menu item failed", err);
              });
          },
        }
  );

/**
 * The composer's "Permissions" row, pinned at the foot of the model picker
 * right after Effort: its trailing value is the mode tool calls are
 * approved under, and its submenu lists the three modes. The pick is
 * persisted through the servers store. The host's
 * {@link WidgetConfig.permissionsMenuItems} follow the modes under a
 * separator; the trailing value stays the tool-approval mode.
 */
export function usePermissionsMenuItem(): DropDownItemProps {
  const { t } = useI18n();
  const { Button, IconButton } = useComponents();
  const { useServersStore } = useStores();
  const { permissionsMenuItems } = useWidgetConfig();
  const mode = useServersStore((s) => s.toolPermissionMode);
  const setMode = useServersStore((s) => s.setToolPermissionMode);

  const hostRows = useMemo(
    () =>
      permissionsMenuItems?.length
        ? [SEPARATOR, ...toPermissionsHostRows(permissionsMenuItems)]
        : [],
    [permissionsMenuItems]
  );

  return useMemo(
    () => ({
      text: t("Permissions"),
      "data-testid": "permissions-menu-item",
      icon: <IconButton iconName="btn-permission" size={24} disableHover />,
      onClick: () => {
        // ignore — the row only opens its submenu
      },
      trailingText: t(TOOL_PERMISSION_MODE_LABELS[mode]),
      subMenu: [
        ...TOOL_PERMISSION_MODES.map((m) => ({
          text: t(TOOL_PERMISSION_MODE_LABELS[m]),
          "data-testid": `permissions-menu-option-${m}`,
          checked: m === mode,
          onClick: () => {
            void setMode(m);
          },
          // Only "auto" needs explaining: which actions count as safe is not
          // obvious from the label, unlike "ask" and "allow".
          ...(m === "auto"
            ? {
                withAbout: true,
                aboutContent: (
                  <div className="flex flex-col items-start gap-[12px] p-[16px] max-w-[280px] leading-[var(--lh-16)] text-[var(--text-secondary)]">
                    <p>{t("PermissionsAutoApproveDescription")}</p>
                    <Button
                      variant="default"
                      data-testid="permissions-auto-read-more"
                      onClick={() =>
                        window.open(AUTO_APPROVE_HELP_URL, "_blank", "noopener")
                      }
                    >
                      {t("ReadMore")}
                    </Button>
                  </div>
                ),
              }
            : {}),
        })),
        ...hostRows,
      ],
    }),
    [Button, IconButton, mode, setMode, t, hostRows]
  );
}
