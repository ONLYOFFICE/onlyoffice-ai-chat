import { useEffect, useState } from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useStores } from "../../../store/context";
import type {
  Profile,
  ProviderType,
  TOnlyOfficeConfig,
} from "../../../../types";
import { useComponents } from "../../../providers/ComponentsProvider";
import { ProviderLogo } from "../../provider-logo";
import { useModelForm } from "../hooks/useModelForm";
import { ModelCardShell } from "./ModelCardShell";
import { ModelConfigForm, type ModelFormValues } from "./ModelConfigForm";

interface EditModelCardProps {
  profile: Profile;
  onClose: () => void;
  onDelete: () => void;
  isHorizontal?: boolean;
}

const profileToFormValues = (
  p: Profile,
  externalOnlyofficeConfig?: TOnlyOfficeConfig
): ModelFormValues => {
  const isExternal =
    p.providerType === "onlyoffice" && !!externalOnlyofficeConfig;
  return {
    provider: p.providerType,
    apiKey: isExternal
      ? (externalOnlyofficeConfig!.apiKey ?? "")
      : (p.key ?? ""),
    baseUrl: isExternal ? externalOnlyofficeConfig!.baseUrl : p.baseUrl,
    model: p.modelId,
    profileName: p.name,
    isCloudProvider: p.isCloudProvider,
  };
};

export const EditModelCard = ({
  profile,
  onClose,
  onDelete,
  isHorizontal,
}: EditModelCardProps) => {
  const { Button } = useComponents();
  const { t } = useI18n();
  const { useProfilesStore, useCloudsStore } = useStores();
  const editProfile = useProfilesStore((s) => s.editProfile);
  const externalOnlyofficeConfig = useCloudsStore(
    (s) => s.externalOnlyofficeConfig
  );
  const initialValues = profileToFormValues(profile, externalOnlyofficeConfig);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const {
    values,
    setIsLoading,
    errors,
    setErrors,
    isFormValid,
    fetchModels,
    handleChange,
    models,
    isOnlyofficeAISetupIncomplete,
    checkOnlyofficeAISetup,
  } = useModelForm(initialValues);

  useEffect(() => {
    fetchModels(
      initialValues.provider as ProviderType,
      initialValues.apiKey,
      initialValues.baseUrl,
      {
        keepModelIfExists: true,
        isCloudProvider: profile.isCloudProvider,
      }
    );
    if (initialValues.provider === "onlyoffice" || profile.isCloudProvider) {
      checkOnlyofficeAISetup(initialValues.baseUrl, initialValues.apiKey);
    }
  }, [
    fetchModels,
    checkOnlyofficeAISetup,
    initialValues.baseUrl,
    initialValues.apiKey,
    initialValues.provider,
    profile.isCloudProvider,
  ]);

  const handleSave = async () => {
    const hasChanges = (
      Object.keys(initialValues) as (keyof ModelFormValues)[]
    ).some((key) => values[key] !== initialValues[key]);

    if (!hasChanges) {
      onClose();
      return;
    }

    setIsLoading(true);
    setIsSubmitting(true);
    setErrors({});

    const selectedModel = models.find((m) => m.id === values.model);
    // What the profile recorded about its model (the probe's reasoning
    // record among it) describes that model only: it is not carried over
    // to another model the list says nothing about.
    const sameModel =
      values.model === profile.modelId &&
      values.provider === profile.providerType &&
      values.baseUrl === profile.baseUrl;
    const recorded = sameModel ? profile : undefined;

    // The store normalizes failures to TErrorData, but keep a hard
    // guarantee here regardless: whatever happens inside the await, the
    // spinner must never be left running.
    let result: Awaited<ReturnType<typeof editProfile>>;
    try {
      result = await editProfile({
        ...profile,
        name: values.profileName,
        providerType: values.provider as ProviderType,
        baseUrl: values.baseUrl,
        key: values.apiKey || undefined,
        modelId: values.model,
        capabilities: selectedModel?.capabilities ?? profile.capabilities,
        reasoning: selectedModel?.reasoning ?? recorded?.reasoning,
        reasoningSupport:
          selectedModel?.reasoningSupport ?? recorded?.reasoningSupport,
        contextWindow: selectedModel?.contextWindow ?? recorded?.contextWindow,
        isCloudProvider: values.isCloudProvider,
      });
    } catch (e) {
      setErrors({ name: e instanceof Error ? e.message : String(e) });
      return;
    } finally {
      setIsLoading(false);
      setIsSubmitting(false);
    }

    if (result === true) {
      onClose();
    } else if (result && typeof result === "object") {
      setErrors({ [result.field]: result.message });
    }
  };

  return (
    <ModelCardShell data-testid="edit-model-card">
      <h3 className="select-none font-bold text-[var(--text-normal)] mb-[var(--edit-model-card-title-margin-bottom,12px)]">
        {t("EditAIModel")}
      </h3>

      <div className="flex flex-row items-center gap-[var(--edit-model-card-provider-gap,12px)] mb-[var(--edit-model-card-provider-margin-bottom,8px)]">
        <ProviderLogo providerType={values.provider as ProviderType} />
        <p className="text-[var(--text-normal)] truncate">
          {values.profileName}
        </p>
      </div>

      <ModelConfigForm
        values={values}
        onChange={handleChange}
        models={models}
        errors={errors}
        isHorizontal={isHorizontal}
        isOnlyofficeAISetupIncomplete={isOnlyofficeAISetupIncomplete}
      />

      <div className="flex flex-row justify-between items-center mt-[var(--edit-model-card-footer-margin-top,0px)]">
        <Button
          variant="default"
          data-testid="edit-model-delete-button"
          onClick={onDelete}
        >
          {t("Delete")}
        </Button>
        <div className="flex flex-row gap-[var(--edit-model-card-footer-gap,12px)]">
          <Button
            variant="default"
            data-testid="edit-model-cancel-button"
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            disabled={!isFormValid}
            isLoading={isSubmitting}
            data-testid="edit-model-save-button"
            onClick={handleSave}
          >
            {t("SaveChanges")}
          </Button>
        </div>
      </div>
    </ModelCardShell>
  );
};
