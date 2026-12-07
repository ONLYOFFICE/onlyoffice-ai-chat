import { useMemo, useState } from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import { ModelCard } from "../../../components/model-card";
import { AddModelCard } from "../../../components/model-config-cards";
import { useStores } from "../../../store/context";
import {
  MODELS_SORTS,
  sortProfiles,
  type ModelsSort,
} from "../../../store/models-sort";
import type { TranslationKey } from "../../../providers/LocalesProvider/generated-types";
import { useWidgetConfig } from "../../../../widget-config";

interface ModelsProps {
  isAddModelCardHorizontal?: boolean;
}

type ActiveCard = null | "add" | { editingProfileId: string };

// The trigger names the order in a word; the menu spells out the direction.
const SORT_LABELS: Record<
  ModelsSort,
  { short: TranslationKey; full: TranslationKey }
> = {
  "date-added": { short: "SortDateAdded", full: "SortDateAddedNewestFirst" },
  name: { short: "SortName", full: "SortNameAZ" },
  provider: { short: "Provider", full: "Provider" },
};

export const Models = ({ isAddModelCardHorizontal }: ModelsProps) => {
  const { Button, ComboBox } = useComponents();
  const { t, locale } = useI18n();
  const { onOpenCustomProvider } = useWidgetConfig();
  const { useProfilesStore } = useStores();
  const profiles = useProfilesStore((s) => s.profiles);
  const modelsSort = useProfilesStore((s) => s.modelsSort);
  const setModelsSort = useProfilesStore((s) => s.setModelsSort);
  const sortedProfiles = useMemo(
    () => sortProfiles(profiles, modelsSort, locale),
    [profiles, modelsSort, locale]
  );
  // Only one Add or Edit card may be open at a time across the whole list.
  const [activeCard, setActiveCard] = useState<ActiveCard>(null);
  const isAddCardOpen = activeCard === "add";

  return (
    <div className="flex flex-col gap-[var(--ai-models-content-gap,8px)] select-none">
      {isAddCardOpen ? (
        <AddModelCard
          onClose={() => setActiveCard(null)}
          isHorizontal={isAddModelCardHorizontal}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-[var(--ai-models-actions-gap,8px)]">
          <Button
            data-testid="ai-models-add-button"
            onClick={() => setActiveCard("add")}
          >
            {t("AddModel")}
          </Button>
          {onOpenCustomProvider && (
            <Button
              variant="default"
              data-testid="ai-models-custom-providers-button"
              onClick={onOpenCustomProvider}
            >
              {t("CustomProviders")}
            </Button>
          )}
        </div>
      )}

      {/* The list's own header: always a line of its own above the list,
          never beside the action buttons. */}
      {profiles.length > 0 && (
        <div
          data-testid="ai-models-list-header"
          className="flex items-center gap-[var(--ai-models-actions-gap,8px)]"
        >
          <span
            data-testid="ai-models-count"
            className="min-w-0 truncate text-[var(--text-secondary)]"
          >
            {t("ModelsCount").replace("{{count}}", String(profiles.length))}
          </span>
          {/* A single model has no order to pick. */}
          {profiles.length > 1 && (
            <ComboBox
              className="ms-auto shrink-0"
              withoutBg
              value={t(SORT_LABELS[modelsSort].short)}
              items={MODELS_SORTS.map((sort) => ({
                text: t(SORT_LABELS[sort].full),
                checked: sort === modelsSort,
                onClick: () => setModelsSort(sort),
                "data-testid": `ai-models-sort-${sort}`,
              }))}
              // The menu spells the orders out in full, wider than the
              // trigger that names the picked one in a word.
              matchTriggerWidth={false}
              data-testid="ai-models-sort"
            />
          )}
        </div>
      )}

      <div
        data-testid="ai-models-list"
        className="flex flex-col gap-[var(--ai-models-list-gap,8px)]"
      >
        {sortedProfiles.map((profile) => (
          <ModelCard
            key={profile.id}
            profile={profile}
            isEditing={
              typeof activeCard === "object" &&
              activeCard?.editingProfileId === profile.id
            }
            onStartEdit={() => setActiveCard({ editingProfileId: profile.id })}
            onStopEdit={() => setActiveCard(null)}
            isEditModelCardHorizontal={isAddModelCardHorizontal}
          />
        ))}
      </div>
    </div>
  );
};
