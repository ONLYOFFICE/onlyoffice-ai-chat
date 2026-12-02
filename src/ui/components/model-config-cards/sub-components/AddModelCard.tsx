import type { MouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../providers/LocalesProvider";
import { useStores } from "../../../store/context";
import type { Profile, ProviderType } from "../../../../types";
import { cn } from "../../../../shared/utils";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useWidgetConfig } from "../../../../widget-config";
import { useModelForm } from "../hooks/useModelForm";
import { ModelCardShell } from "./ModelCardShell";
import { ModelConfigForm, type ModelFormValues } from "./ModelConfigForm";

const INITIAL_VALUES: ModelFormValues = {
  provider: "",
  apiKey: "",
  baseUrl: "",
  model: "",
  profileName: "",
};

interface AddModelCardProps {
  /**
   * `dialog` renders just the form and its footer — the surrounding dialog
   * owns the title and the frame.
   */
  variant?: "card" | "standalone" | "dialog";
  onClose?: () => void;
  /** Receives the created profile when the store can resolve it. */
  onSuccess?: (profile?: Profile) => void;
  isHorizontal?: boolean;
}

export const AddModelCard = ({
  variant = "card",
  onClose,
  onSuccess,
  isHorizontal,
}: AddModelCardProps) => {
  const { Button, HelpButton, Link } = useComponents();
  const { t } = useI18n();
  const { useProfilesStore } = useStores();
  const addProfile = useProfilesStore((s) => s.addProfile);
  const {
    onProfileImportClick,
    onDownloadTemplate,
    aboutButtonSize = 20,
  } = useWidgetConfig();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Set once the form is left (Cancel, or the dialog closed some other way)
  // while a save is out. The save itself cannot be taken back, so the new
  // profile still lands in the list, but `onSuccess` — which makes it the
  // chat's model and stores that choice — is not run for a form the user
  // walked away from.
  const isLeftRef = useRef(false);
  useEffect(() => {
    isLeftRef.current = false;
    return () => {
      isLeftRef.current = true;
    };
  }, []);
  const handleCancel = () => {
    isLeftRef.current = true;
    onClose?.();
  };

  const {
    values,
    setValues,
    models,
    setModels,
    setIsLoading,
    errors,
    setErrors,
    isFormValid,
    fetchModels,
    handleChange,
    isOnlyofficeAISetupIncomplete,
  } = useModelForm(INITIAL_VALUES);

  const handleImportClick = async (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (!onProfileImportClick) return;
    const result = await onProfileImportClick();
    if (!result) return;
    const merged = { ...values, ...result };
    setValues(merged);
    setErrors({});
    if (merged.provider && merged.baseUrl) {
      fetchModels(
        merged.provider as ProviderType,
        merged.apiKey,
        merged.baseUrl,
        {
          keepModelIfExists: true,
          isCloudProvider: merged.isCloudProvider,
        }
      );
    }
  };

  const handleAdd = async () => {
    setIsLoading(true);
    setIsSubmitting(true);
    setErrors({});

    const selectedModel = models.find((m) => m.id === values.model);
    // The store reports success without the profile itself, so the new one
    // is whichever id was not in the list before the call.
    const knownIds = new Set(
      useProfilesStore.getState().profiles.map((p) => p.id)
    );

    // The store normalizes failures to TErrorData, but keep a hard
    // guarantee here regardless: whatever happens inside the await, the
    // spinner must never be left running.
    let result: Awaited<ReturnType<typeof addProfile>>;
    try {
      result = await addProfile({
        name: values.profileName,
        providerType: values.provider as ProviderType,
        baseUrl: values.baseUrl,
        key: values.apiKey || undefined,
        modelId: values.model,
        capabilities: selectedModel?.capabilities,
        reasoning: selectedModel?.reasoning,
        reasoningSupport: selectedModel?.reasoningSupport,
        contextWindow: selectedModel?.contextWindow,
        isCloudProvider: values.isCloudProvider,
      });
    } catch (e) {
      setErrors({ name: e instanceof Error ? e.message : String(e) });
      return;
    } finally {
      setIsLoading(false);
      setIsSubmitting(false);
    }

    if (isLeftRef.current) return;
    if (result === true) {
      setValues(INITIAL_VALUES);
      setModels([]);
      onSuccess?.(
        useProfilesStore.getState().profiles.find((p) => !knownIds.has(p.id))
      );
      onClose?.();
    } else if (result && typeof result === "object") {
      setErrors({ [result.field]: result.message });
    }
  };

  // The import link + hint tooltip used to sit in the footer; they now live
  // in the Provider field's action slot (mirroring "Get API key"), threaded
  // into ModelConfigForm. Rendered only when the host supplies an import
  // handler; inside the form the ONLYOFFICE AI Settings link takes
  // precedence over it. Behaviour is unchanged.
  const importAction = onProfileImportClick ? (
    <div className="flex flex-row items-center min-w-0 max-w-full gap-[var(--add-model-card-import-gap,4px)]">
      {/* The label is long in several locales (e.g. the Russian translation
          of "Import custom provider"); in a narrow chat it truncates instead
          of wrapping into the field below - the full text stays available as
          a title. */}
      <Link
        href="#"
        title={t("Import")}
        data-testid="add-model-import-link"
        onClick={handleImportClick}
        className="!text-[var(--link-secondary-color)] truncate min-w-0"
      >
        {t("Import")}
      </Link>
      <HelpButton
        className="shrink-0 p-[var(--add-model-card-tooltip-padding,12px)]"
        size={aboutButtonSize}
        side="bottom"
        align="start"
        data-testid="add-model-import-help-button"
        content={
          <div className="flex flex-col gap-[var(--add-model-card-tooltip-gap,6px)] max-w-[var(--add-model-card-tooltip-max-width,221px)]">
            <p className="leading-[var(--lh-16)] select-none">
              {t("EnterModelConfigTooltip")}
            </p>
            <Link
              variant="primary"
              href="#"
              className="leading-[var(--lh-16)]"
              data-testid="add-model-download-template-link"
              onClick={
                onDownloadTemplate
                  ? (e) => {
                      e.preventDefault();
                      onDownloadTemplate();
                    }
                  : undefined
              }
            >
              {t("DownloadTemplate")}
            </Link>
          </div>
        }
      />
    </div>
  ) : undefined;

  const footer = (
    <div className="flex flex-row justify-end items-center gap-[var(--add-model-card-footer-gap,12px)] mt-[var(--add-model-card-footer-margin-top,0px)]">
      {variant !== "standalone" && (
        <Button
          variant="default"
          data-testid="add-model-cancel-button"
          onClick={handleCancel}
        >
          {t("Cancel")}
        </Button>
      )}
      <Button
        disabled={!isFormValid}
        isLoading={isSubmitting}
        data-testid="add-model-submit-button"
        onClick={handleAdd}
      >
        {t("AddModel")}
      </Button>
    </div>
  );

  const form = (
    <ModelConfigForm
      values={values}
      onChange={handleChange}
      models={models}
      errors={errors}
      isHorizontal={isHorizontal}
      isOnlyofficeAISetupIncomplete={isOnlyofficeAISetupIncomplete}
      importAction={importAction}
    />
  );

  if (variant === "card") {
    return (
      <ModelCardShell data-testid="add-model-card">
        <h3 className="select-none font-bold text-[length:var(--add-model-card-title-font-size-card,var(--fs-12,12px))] text-[var(--text-normal)] mb-[var(--add-model-card-title-margin-bottom,8px)] [text-align:var(--add-model-card-title-align-card,start)]">
          {t("ConnectAIModel")}
        </h3>

        {form}

        {footer}
      </ModelCardShell>
    );
  }

  // `standalone` and `dialog` share the unframed layout; the dialog's own
  // header carries the title, so only `standalone` draws one.
  return (
    <div
      data-testid="add-model-card"
      className={cn(
        "flex flex-col gap-[var(--add-model-card-gap,8px)]",
        variant === "dialog" &&
          "pb-[var(--add-model-dialog-padding-bottom,24px)]"
      )}
    >
      {variant === "standalone" && (
        <h3 className="select-none text-[length:var(--add-model-card-title-font-size-standalone,var(--fs-13,13px))] font-bold leading-[var(--lh-16)] text-[var(--text-normal)] [text-align:var(--add-model-card-title-align-standalone,start)]">
          {t("ConnectAIModelToEnableChat")}
        </h3>
      )}

      {form}

      {footer}
    </div>
  );
};
