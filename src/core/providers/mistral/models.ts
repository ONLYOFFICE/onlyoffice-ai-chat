import type {
  BaseModelCard,
  FTModelCard,
} from "@mistralai/mistralai/models/components";
import { CapabilitiesUI } from "../../../shared/capabilities-ui";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { createMistralClient } from "./client";
import { mistralInfo } from "./info";

/**
 * Infer capabilities from a Mistral model entry.
 *
 * Mistral exposes a per-model `capabilities.vision` flag, but specific
 * id substrings give a more accurate classification:
 *
 * | id contains                               | capabilities     |
 * |-------------------------------------------|------------------|
 * | `mistral-embed`                           | Embeddings       |
 * | `pixtral`                                 | Chat + Vision    |
 * | `mistral-small`, `mistral-medium`,        | Chat             |
 * | `codestral`                               |                  |
 * | everything else (+ `capabilities.vision`) | Chat (+ Vision)  |
 *
 * @param model - Partial model record from Mistral's API.
 * @returns A bitmask from {@link CapabilitiesUI}.
 */
export const inferCapabilities = (model: {
  id?: string;
  capabilities?: { vision?: boolean };
}): number => {
  const id = model.id ?? "";

  if (id.includes("mistral-embed")) return CapabilitiesUI.Embeddings;
  if (id.includes("pixtral")) {
    return CapabilitiesUI.Chat | CapabilitiesUI.Vision;
  }
  if (id.includes("mistral-small")) return CapabilitiesUI.Chat;
  if (id.includes("mistral-medium")) return CapabilitiesUI.Chat;
  if (id.includes("codestral")) return CapabilitiesUI.Chat;

  let caps = CapabilitiesUI.Chat;
  if (model.capabilities?.vision) caps |= CapabilitiesUI.Vision;
  return caps;
};

/**
 * Resolve a reasoning model alias.
 *
 * Mistral's reasoning variants live under separate model ids rather than
 * a flag — {@link mistralInfo.reasoningModels} maps "level substring" →
 * "reasoning model id". When `withReasoning` is set, we swap to the
 * matching reasoning model; otherwise the original id is used.
 *
 * @param model - The requested model id (possibly carrying a level hint).
 * @returns The model id that should actually be sent to the API.
 */
export const resolveReasoningModel = (model: string): string => {
  const reasoningModel = mistralInfo.reasoningModels.find(([level]) =>
    model.includes(level)
  );
  return reasoningModel ? reasoningModel[1] : model;
};

/** The fields `listModels` reads off a model card. */
type CardFields = Pick<BaseModelCard | FTModelCard, "id" | "created"> & {
  capabilities?: { vision?: boolean };
};

/**
 * A model card the SDK could not type, read from its raw JSON: as a list of
 * one when it carries an id, else none.
 */
const fromUnknownCard = (raw: unknown): CardFields[] => {
  if (!raw || typeof raw !== "object") return [];
  const card = raw as Record<string, unknown>;
  if (typeof card.id !== "string" || !card.id) return [];
  const capabilities =
    card.capabilities && typeof card.capabilities === "object"
      ? (card.capabilities as { vision?: boolean })
      : undefined;
  return [
    {
      id: card.id,
      ...(typeof card.created === "number" ? { created: card.created } : {}),
      ...(capabilities ? { capabilities } : {}),
    },
  ];
};

/**
 * Fetch all models from Mistral and decorate each with inferred
 * capabilities.
 *
 * @param creds - Credentials used to create a throw-away SDK client.
 * @returns Array of {@link Model}.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = createMistralClient(creds);
  const response = await client.models.list();
  // SDK 3 tells the cards apart by `type` ("base" / "fine-tuned") and keeps
  // one without it, or of a type it doesn't know, as an opaque
  // `{ isUnknown: true, raw }` entry. SDK 1 listed those as models, and a
  // Mistral-compatible gateway may send no `type` at all, so such a card is
  // read from its raw JSON (the fields used here keep their wire names)
  // rather than dropped; only one without an id is left out.
  const models = (response.data ?? []).flatMap((m) =>
    "isUnknown" in m ? fromUnknownCard(m.raw) : [m]
  );

  return models.map((m) => ({
    id: m.id ?? "",
    name: m.id ?? "Unknown",
    provider: "mistral" as const,
    capabilities: inferCapabilities(m),
    ...(typeof m.created === "number" ? { created: m.created } : {}),
  }));
};
