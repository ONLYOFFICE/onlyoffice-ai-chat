import { Icon } from "../../../components/icon";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useWidgetConfig } from "../../../../widget-config";
import logger from "../../../../shared/logger";

/**
 * The host's state notice above the composer (an empty wallet, a spending
 * limit reached): a warning bar with a title, a description and an optional
 * button that fixes the state. It describes what is going on now, so it is
 * never stored with the history — the host clears it when the state ends.
 * See `WidgetConfig.composerNotice`.
 */
const ComposerNotice = () => {
  const { composerNotice } = useWidgetConfig();
  const { Button } = useComponents();

  if (!composerNotice) return null;

  const { title, description, action } = composerNotice;

  return (
    <div className="mx-auto w-full max-w-[var(--thread-max-width)] px-[var(--chat-composer-wrapper-padding-x,12px)] mb-[8px]">
      <div
        role="status"
        data-testid="composer-notice"
        data-blocks-sending={composerNotice.blocksSending || undefined}
        className="flex items-center gap-[12px] rounded-[6px] border border-[var(--chat-composer-notice-border-color)] bg-[var(--chat-composer-notice-background-color)] px-[12px] py-[8px]"
      >
        <Icon name="attention" size={20} noColor className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p
            data-testid="composer-notice-title"
            className="font-semibold text-[var(--chat-composer-notice-title-color)] text-[length:var(--fs-13,13px)] leading-[var(--lh-20,20px)]"
          >
            {title}
          </p>
          {description ? (
            <p
              data-testid="composer-notice-description"
              className="text-[var(--chat-composer-notice-description-color)] text-[length:var(--fs-12,12px)] leading-[var(--lh-16,16px)]"
            >
              {description}
            </p>
          ) : null}
        </div>
        {action ? (
          <Button
            variant="default"
            className="shrink-0"
            data-testid="composer-notice-action"
            onClick={() => {
              try {
                action.onClick();
              } catch (err) {
                logger.error("ComposerNotice.action.onClick failed:", err);
              }
            }}
          >
            {action.text}
          </Button>
        ) : null}
      </div>
    </div>
  );
};

export { ComposerNotice };
