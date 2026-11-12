import { useI18n } from "../../../providers/LocalesProvider";
import { useComponents } from "../../../providers/ComponentsProvider";
import type { Profile } from "../../../../types";
import { Dialog } from "../../dialog";
import { AddModelCard } from "./AddModelCard";

type AddModelDialogProps = {
  onClose: VoidFunction;
  /** Receives the created profile when the store can resolve it. */
  onSuccess?: (profile?: Profile) => void;
};

/** The "Connect AI Model" form in a modal, opened outside the settings page. */
const AddModelDialog = ({ onClose, onSuccess }: AddModelDialogProps) => {
  const { DialogContent } = useComponents();
  const { t } = useI18n();

  return (
    <Dialog open={true}>
      <DialogContent
        header={t("ConnectAIModel")}
        onClose={onClose}
        isHuge
        data-testid="add-model-dialog"
      >
        <AddModelCard
          variant="dialog"
          onClose={onClose}
          onSuccess={onSuccess}
        />
      </DialogContent>
    </Dialog>
  );
};

export { AddModelDialog };
