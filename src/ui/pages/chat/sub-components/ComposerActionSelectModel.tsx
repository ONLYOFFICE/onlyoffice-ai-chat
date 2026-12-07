import React from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { CapabilitiesUI } from "../../../../capabilities";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useStores } from "../../../store/context";
import { useWidgetConfig } from "../../../../widget-config";
import logger from "../../../../shared/logger";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";
import { AddModelDialog } from "../../../components/model-config-cards";
import { useToast } from "../../../components/toast";
import type { ProfilePickerAction } from "../profile-picker-actions";
import type { Profile } from "../../../../types";
import { useEffortMenuItem } from "./effort-menu";
import { usePermissionsMenuItem } from "./permissions-menu";
import { useGatedOpen } from "../../../hooks/useGatedOpen";

const SEPARATOR: DropDownItemProps = {
  text: "",
  onClick: () => {
    // ignore
  },
  isSeparator: true,
};

const isChatProfile = (p: Profile) =>
  !p.capabilities || (p.capabilities & CapabilitiesUI.Chat) !== 0;

type SelectModelProps = {
  /**
   * The host fixes the profile (`hideProfilePicker`, or an entity chat by
   * default): the menu offers no other profile and no host actions — just
   * the current profile as a checked, inert row and, pinned below a
   * separator, the Effort and Permissions rows, which have nowhere else
   * to live.
   */
  locked?: boolean;
};

const SelectModel = ({ locked = false }: SelectModelProps) => {
  const { ComboBox, IconButton } = useComponents();
  const {
    profilePickerActions,
    onProfilePickerSelect,
    modelSelectorArrowIcon,
    profilePickerReadOnly,
    onAddModel,
    onProfilePickerOpen,
    hideSettingsButton,
  } = useWidgetConfig();
  // "Add model..." creates a profile, as the settings do. A host that hides
  // the settings button keeps users out of that, unless it supplies its own
  // add flow.
  const canAddModel = !hideSettingsButton || !!onAddModel;
  const { useProfilesStore, useServersStore, selectCurrentChatProfile } =
    useStores();
  const profiles = useProfilesStore((s) => s.profiles);
  const ensureProfiles = useProfilesStore((s) => s.ensureProfiles);
  const ensureReasoningLevel = useProfilesStore((s) => s.ensureReasoningLevel);
  const ensureToolPermissionMode = useServersStore(
    (s) => s.ensureToolPermissionMode
  );
  // The menu opens once what it lists is there: the catalogue, the depth
  // of the Effort row, the mode of the Permissions row and the host's
  // own entries.
  const ensureMenu = React.useCallback(
    () =>
      Promise.all([
        ensureProfiles(),
        ensureReasoningLevel(),
        ensureToolPermissionMode(),
        Promise.resolve(onProfilePickerOpen?.()),
      ]),
    [
      ensureProfiles,
      ensureReasoningLevel,
      ensureToolPermissionMode,
      onProfilePickerOpen,
    ]
  );
  const gated = useGatedOpen(ensureMenu);
  const setSessionChatProfile = useProfilesStore(
    (s) => s.setSessionChatProfile
  );
  const getProfileById = useProfilesStore((s) => s.getProfileById);
  const reloadProfiles = useProfilesStore((s) => s.reloadProfiles);
  const currentProfile = useProfilesStore(selectCurrentChatProfile);
  const { t } = useI18n();
  const { showToast } = useToast();
  // The reasoning depth belongs with the model it applies to, so the row
  // sits at the foot of the model picker rather than among the composer's
  // request switches. `null` for a model that cannot think — no row then.
  const effortItem = useEffortMenuItem();
  // The trigger shows that depth next to the model's name, so the stored
  // pick is read as soon as there is a depth to show, not when the menu
  // first opens. Until it is in, the store holds the default, and the
  // trigger shows no depth rather than a wrong one.
  const reasoningLevelLoaded = useProfilesStore((s) => s.reasoningLevelLoaded);
  const showsDepth = effortItem !== null && !(profilePickerReadOnly && !locked);
  React.useEffect(() => {
    if (showsDepth && !reasoningLevelLoaded) void ensureReasoningLevel();
  }, [showsDepth, reasoningLevelLoaded, ensureReasoningLevel]);
  // Permissions follows Effort in the same pinned footer.
  const permissionsItem = usePermissionsMenuItem();
  const [isAddModelOpen, setIsAddModelOpen] = React.useState(false);

  const chatProfiles = React.useMemo(
    () => profiles.filter(isChatProfile),
    [profiles]
  );

  const onSelectProfile = React.useCallback(
    (profile: Profile, opts?: { persistAssignment?: boolean }) => {
      // Compare the name too: the same profile can be active under an
      // action's alias (e.g. an agent name), and re-picking the plain
      // profile row must restore its own name.
      if (
        currentProfile?.id === profile.id &&
        currentProfile?.name === profile.name
      )
        return;
      setSessionChatProfile(profile, opts);
    },
    [currentProfile, setSessionChatProfile]
  );

  React.useEffect(() => {
    if (!currentProfile && chatProfiles.length > 0) {
      onSelectProfile(chatProfiles[0]);
    }
  }, [currentProfile, chatProfiles, onSelectProfile]);

  // A model added from the picker is the one the user wants to talk to, so
  // it is picked right away — as an explicit pick, like any other row.
  const onModelAdded = React.useCallback(
    (profile?: Profile | null) => {
      if (!profile || !isChatProfile(profile)) return;
      onSelectProfile(profile, { persistAssignment: true });
      onProfilePickerSelect?.(profile);
    },
    [onSelectProfile, onProfilePickerSelect]
  );

  // A host flow adds the model outside this widget's stores, so the list is
  // re-read before the new profile can be looked up and picked. The menu has
  // closed by then, so a failure — the flow rejecting, or an id the reloaded
  // list doesn't hold — is shown as a toast; otherwise the row would just
  // seem to do nothing.
  const openAddModel = React.useCallback(async () => {
    if (!onAddModel) {
      setIsAddModelOpen(true);
      return;
    }
    try {
      const profileId = await onAddModel();
      if (!profileId) return;
      await reloadProfiles();
      const profile = getProfileById(profileId);
      if (!profile) {
        throw new Error(`profile "${profileId}" not found after reload`);
      }
      onModelAdded(profile);
    } catch (e) {
      logger.error("onAddModel handler failed:", e);
      showToast(t("ProfileCreateFailed"));
    }
  }, [onAddModel, reloadProfiles, getProfileById, onModelAdded, showToast, t]);

  const items = React.useMemo(() => {
    if (locked) {
      if (!currentProfile) return [];
      return [
        {
          text: currentProfile.name,
          id: currentProfile.id,
          "data-testid": "model-selector-current",
          checked: true,
          onClick: () => {
            // ignore — the profile is the host's to change
          },
        },
      ];
    }

    const profileItems: DropDownItemProps[] = chatProfiles.map((p) => ({
      text: p.name,
      id: p.id,
      "data-testid": "model-selector-option",
      onClick: () => {
        // Explicit user pick only — the auto-select effect above goes
        // through onSelectProfile directly and must neither notify the
        // host nor touch the persisted Chat assignment. The store skips
        // the persist when the widget is entity-scoped.
        onSelectProfile(p, { persistAssignment: true });
        onProfilePickerSelect?.(p);
      },
      // Name is compared too so the plain profile row is not marked while
      // the profile is active under an action's alias.
      checked: p.id === currentProfile?.id && p.name === currentProfile?.name,
    }));

    // "Add model..." is a command, not a model: it leads the list, where a
    // long catalogue cannot push it out of view, and a separator keeps it
    // apart from the rows that can be checked. With no model below it there
    // is nothing to separate, so the separator goes.
    if (canAddModel) {
      if (profileItems.length > 0) profileItems.unshift(SEPARATOR);
      profileItems.unshift({
        text: t("AddModelMenuItem"),
        id: "add-model",
        "data-testid": "model-selector-add-model",
        icon: <IconButton iconName="btn-zoomup" size={24} disableHover />,
        onClick: () => void openAddModel(),
      });
    }

    if (!profilePickerActions?.length) return profileItems;

    const toItem = (action: ProfilePickerAction): DropDownItemProps => ({
      id: action.id,
      "data-testid": `model-selector-action-${action.id}`,
      text: action.text,
      icon:
        typeof action.icon === "string" ? (
          <IconButton iconName={action.icon} size={24} disableHover />
        ) : (
          action.icon
        ),
      checked:
        !!action.profileId &&
        currentProfile?.id === action.profileId &&
        currentProfile?.name === action.text,
      onClick: () => {
        // A row with a submenu only navigates; it never fires handlers.
        if (action.items?.length) return;
        if (action.profileId) {
          const profile = getProfileById(action.profileId);
          // Select the underlying profile but display the action's own
          // label (e.g. an agent name) as the picker value; the profile id
          // is what every request carries.
          if (profile) {
            const aliased = { ...profile, name: action.text };
            setSessionChatProfile(aliased);
            onProfilePickerSelect?.(aliased, action.id);
          }
        }
        void action.onClick?.();
      },
      subMenu: action.items?.length ? action.items.map(toItem) : undefined,
    });

    return [...profileItems, SEPARATOR, ...profilePickerActions.map(toItem)];
  }, [
    chatProfiles,
    currentProfile,
    onSelectProfile,
    onProfilePickerSelect,
    profilePickerActions,
    getProfileById,
    setSessionChatProfile,
    IconButton,
    locked,
    t,
    openAddModel,
    canAddModel,
  ]);

  // Effort and Permissions are pinned below the list under their own
  // separator: however many profiles there are, only they scroll and the
  // two rows stay in view. With nothing above them (locked, no profile yet)
  // the separator would separate nothing, so it goes too.
  //
  // Effort and Permissions are pick-one-of-few settings: a hover flyout
  // reads like any native menu, and where the pane is too narrow for a side
  // flyout it opens above the row, so it never leaves the pane. Drill-down
  // would trade the whole list away for a five-row choice. Only these rows
  // are forced: the host's `profilePickerActions` submenus above keep
  // `WidgetConfig.dropdownNavigation`.
  const footerItems = React.useMemo<DropDownItemProps[]>(() => {
    const rows = (
      effortItem ? [effortItem, permissionsItem] : [permissionsItem]
    ).map((row) => ({ ...row, navigation: "flyout" as const }));
    return items.length > 0 ? [SEPARATOR, ...rows] : rows;
  }, [effortItem, permissionsItem, items]);

  // Read-only mode: the current profile is a plain, non-interactive label
  // (no dropdown, no arrow) for hosts that fix the profile themselves.
  // Text metrics match the ComboBox trigger; color drops to secondary.
  // A lock wins over it: the label would leave Effort unreachable.
  if (profilePickerReadOnly && !locked) {
    if (!currentProfile?.name) return null;
    return (
      <span
        dir="auto"
        className="block min-w-0 truncate leading-[var(--lh-16)] text-[var(--text-secondary)]"
        data-testid="model-selector-readonly"
      >
        {currentProfile.name}
      </span>
    );
  }

  return (
    <>
      <ComboBox
        placeholder={t("SelectModel")}
        value={currentProfile?.name ?? ""}
        // The depth the model runs at sits right after its name; the name
        // truncates first so the depth stays readable as long as it can.
        valueSuffix={
          reasoningLevelLoaded ? effortItem?.trailingText : undefined
        }
        items={items}
        footerItems={footerItems}
        withoutBg
        matchTriggerWidth={false}
        contentClassName="min-w-[var(--dropdown-model-selector-min-width)]"
        maxWidth="min(var(--dropdown-model-selector-max-width), var(--radix-dropdown-menu-content-available-width))"
        className="h-[22px] ps-[4px] pe-0 rounded-[4px] hover:bg-[var(--icon-button-hover-background-color)] aria-expanded:bg-[var(--icon-button-hover-background-color)] text-[length:var(--chat-model-selector-font-size,var(--fs-12,12px))]"
        arrowIcon={modelSelectorArrowIcon ?? "arrow"}
        open={gated.open}
        onOpenChange={gated.onOpenChange}
        data-testid="model-selector"
      />
      {isAddModelOpen && (
        <AddModelDialog
          onClose={() => setIsAddModelOpen(false)}
          onSuccess={onModelAdded}
        />
      )}
    </>
  );
};

export { SelectModel };
