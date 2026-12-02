import OpenAI from "openai";
import { OPENAI_NO_ENV_OPTIONS } from "../openai/client";
import { CapabilitiesUI } from "../../../shared/capabilities-ui";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import {
  reasoningSupportFromCatalog,
  type OpenRouterReasoningMeta,
} from "../openrouter/reasoning";

/** The part of OpenRouter's `architecture` object that names the inputs. */
type Architecture = {
  /** Legacy form: `"text+image->text"`. */
  modality?: string;
  input_modalities?: string[];
};

/**
 * Whether an entry says the model has no image input. Only a stated list
 * of inputs counts (`input_modalities`, or the left half of the legacy
 * `modality` string): an entry without one keeps the Vision bit, as
 * before. Video counts as image input, as it does for OpenRouter.
 */
const lacksImageInput = (architecture?: Architecture): boolean => {
  const inputs =
    architecture?.input_modalities ??
    (architecture?.modality
      ? architecture.modality.split("->")[0].split("+")
      : undefined);
  if (!inputs) return false;
  return !inputs.includes("image") && !inputs.includes("video");
};

/**
 * Fetch the model list from the ONLYOFFICE OpenAI-compatible endpoint.
 *
 * No filtering — every model returned by the endpoint is included and
 * tagged with the broad default capability mask (Chat + Vision + Tools).
 * The route proxies OpenRouter's catalogue, so an entry's `reasoning`
 * object (OpenRouter's shape) is read the same way, and so is its
 * `architecture`: a model whose entry lists no image input loses the
 * Vision bit, which is what keeps images out of its requests (the route
 * answers them with a 404) — see `takesImages`.
 *
 * @param creds - Credentials pointing at the target endpoint.
 * @returns Array of {@link Model} exactly as reported by the endpoint.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = new OpenAI({
    ...OPENAI_NO_ENV_OPTIONS,
    apiKey: creds.apiKey ?? "",
    baseURL: creds.baseUrl,
    dangerouslyAllowBrowser: true,
  });
  const response = await client.models.list();

  const defaultCaps =
    CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools;

  return response.data.map((m) => {
    // The SDK types only OpenAI's fields; the route adds OpenRouter's
    // `reasoning` and `architecture` objects next to them.
    const extra = m as {
      reasoning?: OpenRouterReasoningMeta | null;
      context_length?: number;
      architecture?: Architecture;
    };
    const meta = extra.reasoning;
    return {
      id: m.id,
      name: m.id,
      provider: "onlyoffice" as const,
      ...(meta !== undefined ? { reasoning: meta !== null } : {}),
      reasoningSupport: reasoningSupportFromCatalog(meta, m.id),
      capabilities: lacksImageInput(extra.architecture)
        ? defaultCaps & ~CapabilitiesUI.Vision
        : defaultCaps,
      ...(typeof m.created === "number" ? { created: m.created } : {}),
      ...(typeof extra.context_length === "number" && extra.context_length > 0
        ? { contextWindow: extra.context_length }
        : {}),
    };
  });
};
